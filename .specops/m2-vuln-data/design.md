# Design: M2 — Vulnerability data

Revision 3 (iteration 2 passed; its moderate findings folded in). Criterion ids are `M2-ACn.m`; plain `ACn.m` below means `M2-ACn.m`.

## Architecture Overview

A pure core (schemas, grouping, CVSS, version ordering, fix selection) wrapped by a thin I/O shell (HTTP client, cache stores). Only `src/sources/transport.ts` touches the network, and only `src/sources/http.ts` calls it. Nothing in M2 touches the file system. Everything else is a pure function over validated data, so tests feed recorded fixtures directly.

```text
main.ts
  └─ lockfiles/index.ts collectChanges(...)                → LockfileDiffResult        (M1)
  └─ sources/lookup.ts  lookupVulnerabilities(diff.changes, deps)
        ├─ osv.ts   queryBatch(triples)      ── http.postJson(api.osv.dev/v1/querybatch)   ≤1000/chunk, pagination
        │           fetchRecords(ids)        ── http.getJson(api.osv.dev/v1/vulns/{id})    once per id, 8 at a time
        ├─ join.ts  groupAdvisories(change, records) → AdvisoryGroup[]   (id ∪ aliases closure, CVEs, primary id)
        ├─ cvss.ts  scoreVector(type, vector) → { version, score, vector } | error
        ├─ versions/{semver,pep440,range}.ts  compare + perAdvisoryFix + fixAll
        ├─ kev.ts   loadKev()                ── http.getJson(www.cisa.gov/…/known_exploited_vulnerabilities.json)
        ├─ epss.ts  loadEpss(cves)           ── http.getJson(api.first.org/data/v1/epss?cve=…)  ≤100 & ≤2000 chars
        └─ cache.ts Cache(MemoryStore) — every source reads/writes through it; validated on read
        → VulnerabilityReport { changes: ChangeVulnerabilities[], diagnostics, kevCatalogVersion, epssDate }
  └─ log via sanitizeForLog (no advisory text)
```

Data flows one way. Sources return `Result<T, SourceFailure>`; `lookup.ts` turns failures into diagnostics. No function in `src/sources/` throws to its caller for an expected failure; `lookupVulnerabilities` has a last-resort catch (AC6.5).

## Verified endpoints (2026-12-12)

Recorded in DECISIONS.md by Task 1, with these sources. Live calls: GETs via web fetch, POSTs via the maintainer-run probe (output in the conversation that produced this spec; Task 2 turns the probe into `scripts/record-fixtures.mjs`).

| Endpoint | Verified facts | Source |
| --- | --- | --- |
| `POST https://api.osv.dev/v1/querybatch` | Body `{queries:[{package:{ecosystem,name},version,page_token?}]}`. Response `{results:[{vulns?:[{id,modified}],next_page_token?}]}` in input order; empty result is `{}`. 1 000 queries OK, 1 001 → 400 `{"code":3,"message":"too many queries"}`. Bad ecosystem → 400 `{"code":3,…}`. Pagination when a query > 1 000 or batch > 3 000 vulns. `content-type: application/json`, no gzip observed. | <https://google.github.io/osv.dev/post-v1-querybatch/>, live probe |
| `GET https://api.osv.dev/v1/vulns/{id}` | One OSV record (`schema_version` 1.9.0 on GHSA, 1.7.3 on MAL). Unknown → 404 `{"code":5,"message":"Vulnerability not found"}`. Case-sensitive ids. No rate limit. 32 MiB cap on HTTP/1.1. | <https://google.github.io/osv.dev/get-v1-vulns/>, <https://google.github.io/osv.dev/api/>, live GET |
| OSV schema | 1.9.3 (2026-11-30). Required `id`, `modified`. `severity[]` `{type: CVSS_V2\|CVSS_V3\|CVSS_V4\|Ubuntu, score}`. `affected[]` `{package{ecosystem,name,purl?}, severity?, ranges?[{type: SEMVER\|ECOSYSTEM\|GIT, repo?, events[{introduced\|fixed\|last_affected\|limit}]}], versions?, database_specific?}`. One key per event; `fixed` and `last_affected` not both in one range; `"0"` sorts first; events need not be sorted. `MAL` prefix = OpenSSF Malicious Packages. | <https://ossf.github.io/osv-schema/> |
| EPSS `GET https://api.first.org/data/v1/epss?cve=…` | `cve` comma-separated, ≤ 2 000 chars. Envelope `{status, status-code, version, access, total, offset, limit, data:[{cve, epss, percentile, date}]}`; `epss`/`percentile` decimal strings; default `limit` 100 (truncates silently: probe of 101 CVEs returned `total` 65 because 36 have no score). Unknown CVE → `total: 0, data: []`. 1 000 req/min unauthenticated. gzip, `content-type: application/json; charset=utf-8`, `cache-control: max-age=86400`. Published daily. | <https://api.first.org/epss>, <https://api.first.org/>, live probe |
| KEV `GET https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` | ~1.94 MB decoded, 212 KB gzip, `content-type: application/json`, `etag`, `last-modified`. Schema (draft-07): required `catalogVersion`, `dateReleased`, `count`, `vulnerabilities`; per item required `cveID` (`^CVE-[0-9]{4}-[0-9]{4,19}$`), `vendorProject`, `product`, `vulnerabilityName`, `dateAdded` (date), `shortDescription`, `requiredAction`, `dueDate`; optional `knownRansomwareCampaignUse`, `forensicTriage`, `notes`, `cwes`. `catalogVersion` 2026.12.11, `count` 1826. | <https://www.cisa.gov/known-exploited-vulnerabilities-catalog>, <https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities_schema.json>, live GET |

## Types (additive, `src/types.ts`)

```ts
export type SourceId = 'osv' | 'kev' | 'epss' | 'cache';
export type SourceDiagnosticCode =
  | 'osv-unavailable' | 'osv-incomplete' | 'osv-record-unavailable' | 'osv-record-mismatch'
  | 'too-many-packages' | 'too-many-advisories' | 'kev-unavailable' | 'epss-unavailable'
  | 'epss-incomplete' | 'cvss-unparseable' | 'version-unorderable' | 'cache-rejected';
export type SourceCause =
  | 'network' | 'timeout' | `http-${number}` | 'too-large' | 'invalid-json' | 'schema'
  | 'content-type' | 'redirect-refused' | 'not-https' | 'host-refused' | 'circuit-open'
  | 'deadline' | 'limit' | 'invalid-id' | 'unorderable' | 'unparseable' | 'stale'
  | 'key-mismatch' | 'internal';

export interface SourceDiagnostic {
  code: SourceDiagnosticCode;
  impact: 'unverified' | 'degraded' | 'info';
  source: SourceId;
  cause: SourceCause;         // must be in the code's row of the catalogue (unit-tested)
  subjects: string[];         // change keys, advisory ids or CVEs; first 50
  subjectCount: number;
  message: string;            // plain text ≤ 200 chars; never response text
}

export interface CvssScore { version: '2.0' | '3.0' | '3.1' | '4.0'; score: number; vector: string }
export type KevStatus =
  | { status: 'listed'; cve: string; dateAdded: string; knownRansomwareCampaignUse: string | null }
  | { status: 'not-listed' } | { status: 'unknown' };
export type EpssStatus =
  | { status: 'scored'; cve: string; score: number; percentile: number; date: string }
  | { status: 'not-scored' } | { status: 'unknown' };

export interface AdvisoryGroup {
  primaryId: string;
  ids: string[];               // sorted; ids + aliases (all match the id pattern, except an
                               // invalid querybatch id kept verbatim in an ids-only group)
  cves: string[];
  malicious: boolean;
  summary: string | null;      // raw, ≤ 1000 chars, untrusted
  published: string | null;
  modified: string | null;
  details: boolean;            // false: ids only (fetch failed, mismatch, invalid id, cap, deadline)
  cvss: CvssScore | null;
  severityLabel: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | null;
  kev: KevStatus;              // 'unknown' whenever details is false
  epss: EpssStatus;            // 'unknown' whenever details is false
  fixed: string | null;        // per-advisory fix; null when details is false
}

export interface ChangeVulnerabilities {
  change: DependencyChange;
  /** 'checked' only when the change is complete (M2-AC2.11); advisories on 'unknown' are a lower bound. */
  status: 'checked' | 'unknown';
  /** 'claimed-version' for git/url origins: OSV saw the lockfile's version string, not the source. */
  basis: 'registry-version' | 'claimed-version';
  advisories: AdvisoryGroup[]; // sorted by primaryId
  fixAll: string | null;
}

export interface VulnerabilityReport {
  changes: ChangeVulnerabilities[];
  diagnostics: SourceDiagnostic[];
  kevCatalogVersion: string | null;
  epssDate: string | null;
}
```

## Technical Decisions

### D1: Transport + client on platform `fetch`, manual redirects, streamed cap, breaker

**Options:** (1) platform `fetch` with `redirect: 'manual'`, an `AbortController` and a body reader; (2) `@actions/http-client`, already transitive via `@actions/core`, but it follows redirects itself and has no decoded-size cap; (3) `undici` directly.
**Decision:** (1). SPEC §10 prefers the platform. The code is split so that the single network call site is tiny and testable over loopback:

- **`transport.ts`:** exports `platformFetch` (the only reference to the global `fetch` in `src/`) and `send(fetchImpl, url, init, { signal, maxBytes })`, which calls `fetchImpl` with `redirect: 'manual'`. It returns `{status, headers, location, bytes}` or a typed failure (`network`, `too-large`). The body is read with a reader that sums chunk lengths. Undici's `fetch` decodes `Content-Encoding` (gzip, deflate, br) before the body stream, so the cap applies to decoded bytes. `test/sources/transport.loopback.test.ts` proves this against a real `node:http` server on 127.0.0.1 that sends a gzip bomb. Transport has no allowlist; that is why only `http.ts` may import it (D9).
- **`http.ts`:** `createHttpClient({ fetch, timers, clock, random, deadline })`, created once per run. For each request:
  1. Validate the URL (AC1.2) and check the per-host circuit (AC1.11).
  2. Acquire the shared semaphore (8 slots). Start one `AbortController` per attempt, with a 10 s timer from the injected `timers` (`setTimeout`/`clearTimeout`) that covers all hops and the body. The run deadline controller is linked, so passing the deadline aborts everything.
  3. Call `transport.send`. For 301, 302, 303, 307 and 308: resolve `Location`, re-validate it, and follow up to 3 hops. 301/302/303 switch to GET without a body; 307/308 keep the method and body. A missing or unparseable `Location` gives `redirect-refused` (AC1.3).
  4. Status: 2xx continues; 408, 429 and 5xx are retryable (`http-<n>`); anything else is a final `http-<n>`.
  5. Check `Content-Type` (AC1.8); decode with `TextDecoder('utf-8', { fatal: true })`; `JSON.parse`; `schema.safeParse`; return `Ok(value)` or `Err({cause})`.
  6. The retry loop wraps steps 2–5 (AC1.6). `Retry-After` accepts delta-seconds or an HTTP-date. Each failed attempt counts toward the host's breaker; a success resets it.

`fetchImpl` defaults to `platformFetch`; production passes nothing, plus real timers and `Date.now`. Tests pass the fake fetch (D11) and fake timers. The injected function is a parameter, not the global, so the lint ban holds.

### D2: zod schemas mirror only what M2 uses; unknown keys stripped

Schemas validate every field M2 reads, with types and bounds: strings ≤ 1 MiB, arrays ≤ 100 000 items, and ids and aliases matched against `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`. Unknown keys are stripped (the zod default), not rejected, so new OSV fields don't break depgate. A known field with the wrong type rejects the whole response (SPEC §4: "reject rather than guess"). Notable rules:

- **OSV record:** `id` and `modified` are required. `aliases`, `severity` and `affected` are optional arrays. Each event object must have **exactly one** of `introduced`, `fixed`, `last_affected` or `limit` (a refinement).
- **querybatch:** a `results` array; each item has an optional `vulns` array of `{id: string ≤ 256, modified}` (ids are pattern-checked later, so an invalid id is kept rather than failing the whole batch, per AC2.5) and an optional `next_page_token` string ≤ 4 096.
- **EPSS:**
  - `status` must be `'OK'`;
  - `total`, `offset` and `limit` are non-negative integers;
  - `data[].epss` and `percentile` must match `^(0(\.\d+)?|1(\.0+)?)$` and are transformed to numbers;
  - `date` is `YYYY-MM-DD`; `cve` must match the CVE regex.
- **KEV:** `catalogVersion`, `dateReleased`, `count` and `vulnerabilities` per CISA's schema, with a refinement that `count === vulnerabilities.length`.

The per-item schemas (`osvQueryResultSchema`, `osvRecordSchema`, `epssRowSchema`, `kevFeedSchema`) are exported so that the cache validates entries with the same definitions (AC4.3). `JSON.parse` accepts a 100 000-deep array; the schema rejects it with `schema` (top-level type) without recursing, and a test asserts that it does not throw.

### D3: Cache layer with a memory store, revalidated on every read

`Cache` wraps one `CacheStore` (`get(key): Promise<string | null>`, `set(key, text)`, `delete(key)`). Entry text is `{"v":1,"key":…,"storedAt":<ms>,"payload":…}`. The key is `${source}-${YYYY-MM-DD}-${sha256hex(canonicalIdentity)}`. Example canonical identities: `npm\0lodash\04.17.15` for an OSV query, `GHSA-35jh-r3h4-6jhm` for a record, `CVE-2021-23337` for an EPSS row, `kev` for the feed.

On read (AC4.3), the cache:
1. parses the envelope;
2. checks `v`, checks that `key` equals the requested key, and checks `storedAt ∈ [now − TTL, now]`;
3. validates `payload` with the source's item schema;
4. returns the payload, or deletes the entry, emits `cache-rejected` and reports a miss.

M2 ships only `MemoryStore`, which gives in-run de-duplication (AC4.6). Tests use a `CacheStore` that returns attacker-chosen text, so the validation path is fully exercised now and the M6 persistent store inherits it.

**Why no file store (revision 2):** other steps in the user's PR workflow (tests, builds) run PR code. They could write a schema-valid, correctly keyed entry with an empty vuln list into any cache directory, and `actions/cache` would save it under the PR's ref for the next push. Validation cannot detect a well-formed lie. A persistent store needs a trust boundary instead, for example saving only from trusted base-branch runs and restoring read-only in PR runs. That is M6's design. `@actions/cache` was rejected separately (Dependency Decisions).

### D4: OSV flow

1. De-duplicate changes to triples; PyPI names are already PEP 503-normalised by M1. Cap at 10 000 (AC2.9). Each change gets `basis` from its origin (AC2.1).
2. For each triple, look up the cached query result. Send misses to querybatch in chunks of 1 000. Cache results per triple only when they are complete (no pending page), and paginate per AC2.3.
3. Take the union of advisory ids, sorted. Ids that fail the pattern become ids-only groups (AC2.5). Cap at 2 000. For each id, use the cached record unless this run's `modified` differs (AC4.4); fetch misses 8 at a time.
4. For each change: match records' `affected` entries to the package (AC2.10), build groups (D5), score CVSS (D6) and select fixes (D7). Status is `checked` only when the change is complete (AC2.11).

Querybatch chunks, record fetches, KEV and EPSS all share the client's semaphore, breaker and run deadline (120 s from the start of `lookupVulnerabilities`, AC6.3).

### D5: Alias join (union-find) and fail-safe enrichment

Within one change, the nodes are the querybatch ids plus every `aliases` entry of the fetched, matched records. Each `record.id` is unioned with each of its aliases. Each connected component that contains at least one querybatch id is a group.

**Groups with ids only:**
- A group is ids-only when every record in it is missing: the fetch failed, the record mismatched, the id is invalid, the id was over the cap, or the deadline passed.
- It keeps its querybatch ids with `details: false`.
- Because its aliases are unknown, it has no CVEs. Its `kev` and `epss` are forced to `unknown`, and `fixed` to `null`.
- Its change's `fixAll` is `null` (AC2.8, AC3.4, AC3.5, AC5.2, AC5.4).

**Primary id:** the lowest `MAL-` id, else the lowest `GHSA-` id, else the lowest id. **CVEs:** the ids in the component that match the CVE regex.

The join is per change, so the same advisory can appear in groups for several changes. KEV and EPSS join on the group's CVEs: any CVE listed makes the group `listed`, and the highest EPSS score wins.

### D6: CVSS scoring is built, not installed

OSV gives vectors, not numbers. The scoring methods:

- **v3.x** (`CVSS:3.0/` or `CVSS:3.1/`) and **v2** base scores use the specification formulas (FIRST CVSS v3.1 §7.1 and v2 §3.2.1), including v3.1 `Roundup`.
- **v4.0** (`CVSS:4.0/`) uses FIRST's reference macrovector algorithm and lookup table, from `FIRSTdotorg/cvss-v4-calculator`. Task 8 verifies its licence and records attribution in DECISIONS.md and `dist/licenses.txt`. If the licence doesn't fit, Task 8 implements from the CVSS v4.0 specification document instead.

**Selection (AC3.2):**
- **Severity list:** a matched affected entry's `severity` list is used if it contains a parseable vector; otherwise the record's own list is used.
- **Within a list:** the first parseable vector in v3 → v4 → v2 order.
- **Per group:** the maximum v3 score if any record has v3, else the maximum v4, else the maximum v2.

v3 is preferred both per record and across the group because SPEC §6's thresholds were set on v3 scores and GHSA still publishes v3 alongside v4. Mixing a v4 score into a max with v3 scores would change the threshold semantics. This is recorded in DECISIONS.md.

**Test vectors:** FIRST's published examples, plus the lodash vectors (`AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H` → 7.2).

**Rejected:** `ae-cvss-calculator`, a dependency with 1 maintainer (SPEC §10: few runtime dependencies).

### D7: Fix selection — per advisory and fix-all (SPEC §4 edit)

**Context:** SPEC §4 says "suggested fix = lowest fixed version greater than the current one". For `lodash@4.17.15` today, the per-advisory fixes are 4.17.19, 4.17.21, 4.17.21, 4.17.23 and 4.18.0:
- "Lowest fixed > current" across all advisories gives 4.17.19, which still leaves four advisories open.
- SPEC §15 expects 4.17.21. That is the fix for CVE-2021-23337, the advisory that meets a block rule (CVSS 7.2, EPSS 0.136).

**Decision:** compute both, and leave the choice to M4/M5.

**Per advisory (`AdvisoryGroup.fixed`):**
1. For each matched affected entry and each SEMVER or ECOSYSTEM range, sort the events: `"0"` first, and for equal versions `introduced` before `fixed`.
2. Walk the events into intervals: `[introduced, fixed)`, `[introduced, last_affected]`, `[introduced, limit)` or `[introduced, ∞)`.
3. If the current version is in an interval closed by `fixed`, that `fixed` value is a candidate.
4. Return the lowest candidate above the current version that is not inside any interval of the same advisory and not in `versions[]` (AC5.2).
5. Across the records of a group, take the lowest result. `null` if `details` is false.

**Fix-all (`ChangeVulnerabilities.fixAll`):**
1. Candidates are every group's per-advisory fix candidates, sorted ascending.
2. Return the first candidate that is above the current version and not affected by any group (intervals or `versions[]`).
3. `null` if the change is not complete, any group has ids only, or any version is unorderable (AC5.4).

**SPEC §4 edit (Task 1):** "Suggested fix = the lowest version greater than the current one that is fixed for that advisory (from OSV `affected[].ranges`), plus the lowest version that fixes every known advisory for the package. M4/M5 choose which to show." DECISIONS.md records the lodash numbers and the date.

### D8: Version ordering is built, not installed

- **`versions/semver.ts`:** a strict SemVer 2.0.0 regex (a leading `v` is rejected), with precedence per §11.
- **`versions/pep440.ts`:** the PEP 440 appendix regex (case-insensitive, with implicit forms), parsed to `{epoch, release[], pre?, post?, dev?, local?}`.
  - The **public** version is compared first, per PEP 440's ordering: a dev-release sorts before a pre-release, which sorts before the final release, which sorts before a post-release; `1.0.dev` sorts before `1.0a`.
  - The local label is compared only when the public versions are equal: segment by segment, numeric segments numerically and after alphanumeric ones, and a shorter label sorts before a longer one with the same prefix.
- **`versions/range.ts`:** ecosystem dispatch, the interval walk, `isAffected`, `perAdvisoryFix` and `fixAll`.

M1's display-only comparator stays untouched. We considered `semver` (npm) and found no PEP 440 package worth trusting. Building both matches M1 (DECISIONS.md "Built, not installed").

### D9: Egress enforcement is mechanical

- **`ALLOWED_HOSTS`:** a frozen `Set` exported from `http.ts`. `test/readme-egress.test.ts` compares the README marker block to it (AC7.2).
- **ESLint (AC1.1):**
  - `no-restricted-globals` for `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource`, with an override for `src/sources/transport.ts` only;
  - a `no-restricted-syntax` selector for `MemberExpression[object.name='globalThis'][property.name='fetch']`;
  - the shared `RESTRICTED_PATHS` gains `node:http`, `node:https`, `node:http2`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, `undici` and `@actions/http-client`, plus their unprefixed forms;
  - the dynamic-import selector's module regex is extended to the same list;
  - `no-restricted-imports` `patterns` bans `**/sources/transport.js` outside `src/sources/http.ts`.

  `test/lint-bans.test.ts` proves each rule fires, and that `transport.ts` may use `fetch` and `http.ts` may import transport.
- **Test fake:** the fake fetch (D11) records every request. A shared `afterEach` asserts that:
  - hosts are a subset of `ALLOWED_HOSTS`;
  - headers are a subset of the fixed set, with no `authorization` or `cookie` header;
  - POST bodies contain only `{queries:[{package:{ecosystem,name},version,page_token?}]}`;
  - GET paths and queries contain only ids and CVEs (AC1.9, AC3.6).

### D10: Wiring and logging

`main.ts` calls `lookupVulnerabilities(diff.changes, { http, cache, clock })` after `collectChanges`, inside the existing `try`, and logs per AC6.4 through `src/sources/log.ts`. The decision stays `allow` (AC6.5). There are no new action inputs.

### D11: Tests without network: injected fake fetch, loopback transport test, opt-in live, dist stub

- **Interface between `osv.ts` and `join.ts`:** `osv.ts` returns `OsvResult { queries: Map<tripleKey, { ids: string[]; complete: boolean; failure?: SourceDiagnostic }>; records: Map<id, OsvRecord | { failed: SourceCause }> }` plus diagnostics. `join.ts`/`lookup.ts` turn it into groups, ids-only groups, `status` and `fixAll`. Task 9 tests the source side; Task 11 tests the group side.
- **Unit tests:** `test/support/fake-fetch.ts` provides a router that returns native `Response` objects built from recorded fixtures, streams or generated bodies, plus a request recorder and an error for unrouted requests. Every source test injects it. `test/support/no-network.ts` (Vitest `setupFiles`) keeps the original as `realFetch` (exported for the loopback test only) and replaces `globalThis.fetch` with a throwing function, so a missed injection fails loudly (AC7.1).
- **Why not msw (revision 2):** the client takes `fetch` by injection, so a native-`Response` fake exercises the same streaming, redirect (`Location`) and header paths. msw's one extra power, transparently patching the global `fetch`, is unnecessary with injection. And it cannot exercise content decoding, the one thing a mock would need to prove. Dropping it removes 49 dev packages. SPEC §11's "(msw)" becomes "recorded fixtures served by an injected `fetch`" (Task 1, proposed edit 4). The maintainer may keep msw instead; that changes only the test harness.
- **Decoding proof:** `transport.loopback.test.ts` starts a `node:http` server on 127.0.0.1 that sends a gzip bomb (64 MiB of zeros, `gzipSync`, about 64 KiB on the wire) with `Content-Encoding: gzip`. It passes `realFetch` explicitly and asserts that `transport.send(realFetch, ..., { maxBytes: 20 MiB })` returns `too-large` after reading just over 20 MiB. It also proves that a small gzip JSON body arrives decoded. The test needs local port binding; CI provides it. In the local Claude Code sandbox it needs `sandbox.network.allowLocalBinding: true` or a run outside the sandbox. It is never silently skipped. `test/` may import `node:http` (ESLint override for `test/**`).
- **Live tests:** `vitest.live.config.ts` includes only `test/live/**/*.live.test.ts`, run by `npm run test:live`. `vitest.config.ts` excludes `test/live/**`. Live tests assert shapes: the schemas pass, and lodash's GHSA-35jh fix 4.17.21 is present.
- **Dist smoke:** `scripts/smoke-fetch-stub.mjs`, preloaded with `node --import`, replaces `globalThis.fetch` with a router over recorded fixtures for allowlisted hosts, and throws for anything else. There is no production override hook, so the bundle under test is the shipped bundle. The smoke repo's existing lodash 4.17.21 → 4.17.23 bump gives a real M2 path.
- **Fixture recording:** `scripts/record-fixtures.mjs` is run by the maintainer, because the agent's sandbox classifier blocks direct calls. It writes dated files, prints SHA-256 lines for `SOURCES.md`, uses the fixed headers, and sends only public triples, ids and CVEs.

## Data Model Changes

None are persisted. The new types in `src/types.ts` are listed above.

## Security Considerations

- **Egress:**
  - three hosts, exact match, HTTPS only, no credentials, default port;
  - manual redirects, re-checked and method-correct (AC1.2–1.3);
  - enforced mechanically, with a single network call site (D9).
- **Hostile responses:**
  - 10 s per attempt, 120 s per run, and a per-host breaker;
  - a 20 MiB cap on decoded bytes, proven over loopback;
  - strict UTF-8, a content-type check, schema validation, and no partial trust (AC1.4–1.8, AC1.11, AC6.3).
  - `JSON.parse` creates `__proto__` as an own key, but zod outputs are fresh objects, and grouping uses `Map`/`Set`, never objects as maps.
- **Poisoned cache:** entries are revalidated with the live schemas, bound to their key and time-bounded, and record `modified` values are cross-checked (AC4.3–4.4). M2 has no persistent store, because validation cannot detect a well-formed lie (D3). M6 owns the trust boundary.
- **Data minimisation:** only triples, ids and CVEs leave the runner (AC3.6). The `User-Agent` is the fixed string `depgate`. The README states that private package names reach OSV.
- **Untrusted text:** advisory `summary` is kept raw and never logged. Ids and versions are logged only through `sanitizeForLog`, with the `depgate: ` prefix. Aliases are pattern-checked.
- **Fail-safe semantics:** a source failure never turns into "no vulnerabilities", `not-listed`, `not-scored` or a confident `fixAll`. It becomes `unknown` plus a diagnostic that M4 must surface (AC2.11, D5).

## Dependency Decisions

Maintainer instruction: approving this spec approves these decisions. The 7-day cooldown is measured against 2026-12-12.

### `zod` ^4.6.7 — runtime — Approved on spec approval

- **Need:** SPEC §4 and §9 name zod for response and cache validation. M4 reuses it for `.github/depgate.yml` (§7).
- **Build vs install:** a hand-written validator for OSV, KEV, EPSS and the config would be large and error-prone, and zod is the spec's stated choice.
- **Maintenance:** MIT, maintained by Colin McDonnell, with frequent releases (4.6.3–4.6.7, Sept–Oct 2026). Widely used.
- **Transitive dependencies:** none (the lockfile adds 1 package).
- **Cooldown:** 4.6.7 was published 2026-10-12, 61 days ago. Passes.
- **Usage limits:** imported only from `src/sources/schemas.ts` (M2) and later `src/policy/config.ts` (M4).

### `msw` — Rejected, proposed (revision 2; maintainer may overrule)

Expected by SPEC §11 and the maintainer's brief. Evaluated:
- **Package:** 3.0.9 (3.0.10 fails the cooldown), MIT, actively maintained.
- **Transitive dependencies:** 49 dev packages.
- **Value:** it adds nothing over the injected native-`Response` fake (D11), and cannot test content decoding.

If the maintainer prefers msw, pin exact `3.0.9`, check each transitive package's publish date for the cooldown, and verify msw's `redirect: 'manual'` behaviour in Task 1 before relying on it.

### `@actions/cache` — Rejected (maintainer decision 2026-12-12)

It brings 43 runtime transitive packages (Azure storage SDK, XML parser, protobuf) and egress to GitHub's cache service and `*.blob.core.windows.net`, which are outside the SPEC §4/§9 host list. M2 is memory-only (D3).

## Files

New:
- `src/sources/transport.ts`, `http.ts`, `cache.ts`, `schemas.ts`, `osv.ts`, `kev.ts`, `epss.ts`, `cvss.ts`, `cvss4-table.ts`, `join.ts`, `lookup.ts`, `diagnostics.ts`, `log.ts`
- `src/sources/versions/semver.ts`, `pep440.ts`, `range.ts`
- `test/sources/*.test.ts`, `test/sources/transport.loopback.test.ts`, `test/support/fake-fetch.ts`, `test/support/no-network.ts`, `test/live/sources.live.test.ts`, `test/readme-egress.test.ts`
- `test/fixtures/sources/**` (recorded), `test/hostile/sources/**` (static hostile JSON)
- `scripts/record-fixtures.mjs`, `scripts/smoke-fetch-stub.mjs`, `vitest.live.config.ts`

Modified:
- `src/types.ts`, `src/main.ts`
- `eslint.config.mjs`, `vitest.config.ts`, `package.json`, `package-lock.json`
- `scripts/smoke-dist.mjs`, `test/lint-bans.test.ts`, `test/spec-coverage.test.ts`, `test/main.test.ts`, `test/fixtures-integrity.test.ts`, `test/fixtures/SOURCES.md`
- `README.md`, `SPEC.md` (four edits, Task 1), `DECISIONS.md`, `.specops/steering/structure.md`, `dist/*` (via `npm run bundle`)

## Testing Strategy

Tests come first for the HTTP client, schemas, alias join, fix selection and cache (CLAUDE.md). Each test title starts with the `M2-AC` id it covers.

| Area | File | Key cases |
| --- | --- | --- |
| Transport | `test/sources/transport.loopback.test.ts` | AC1.5: gzip bomb capped on decoded bytes; gzip JSON decoded |
| HTTP client | `test/sources/http.test.ts` | AC1.2–1.11: allowlist, schemes, credentials, ports; redirects (allowed, refused, `http:`, 4 hops, missing `Location`, 303 POST→GET, 307 keeps body); timeout (fake timers); 20 MiB; endless body; truncated; content type; invalid UTF-8; retries, backoff and `Retry-After`; breaker; concurrency 8 (max in-flight counter); headers; debug lines |
| Schemas | `test/sources/schemas.test.ts` | Real fixtures pass; each hostile JSON fails with `schema`; event one-key rule; alias pattern; EPSS string → number; KEV count refinement; 100 000-deep array does not throw |
| OSV | `test/sources/osv.test.ts` | AC2.1–2.11: every origin queried with `basis`; chunking at 1 000 (1 001 changes → 2 requests); length mismatch; pagination (partial kept, `unknown`, not cached); empty → no request; invalid id; mismatch; withdrawn; MAL; failure per chunk |
| Join + CVSS | `test/sources/join.test.ts`, `test/sources/cvss.test.ts` | AC3.1–3.3: PYSEC+GHSA merge; primary id; CVEs; ids-only groups force `unknown`; v2/v3.0/v3.1/v4 vectors; malformed vectors; affected-level vs record-level; v3-first group rule; `severityLabel` |
| KEV / EPSS | `test/sources/kev.test.ts`, `test/sources/epss.test.ts` | AC3.4–3.5: listed / not-listed / unknown; batch split by count and by length; truncation → `unknown` only for missing rows |
| Data sent | `test/sources/egress.test.ts` | AC3.6, AC1.9 via the request recorder |
| Cache | `test/sources/cache.test.ts` | AC4.1–4.6: TTLs; keys; poisoned, stale, future and wrong-key entries; `modified` mismatch; failures and partials not cached; memory de-duplication; no fs import (static check) |
| Versions + fix | `test/sources/versions.test.ts`, `test/sources/fix.test.ts` | AC5.1–5.5: ladders (local < post); unorderable versions; lodash 4.17.21 / 4.18.0 from recorded fixtures; `fixAll` null on incomplete data |
| Lookup + main | `test/sources/lookup.test.ts`, `test/main.test.ts` | AC6.1–6.6: OSV down; deadline; internal throw; log lines sanitised (hostile summary never logged); a diagnostic's cause is always in its catalogue row |
| Docs, tooling | `test/readme-egress.test.ts`, `test/lint-bans.test.ts`, `test/spec-coverage.test.ts`, smoke | AC1.1, AC7.1–7.7 |
