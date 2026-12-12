# Feature: M2 — Vulnerability data

Source: SPEC.md §4, §9 (cache integrity, egress allowlist, no secrets, no telemetry), §11 (`src/sources` layout, recorded fixtures, opt-in `npm run test:live`), §14 (M2), and the **data side** of two §15 criteria. If this file and SPEC.md disagree, SPEC.md wins. This spec proposes four SPEC.md edits, all applied in **Task 1** before any code. Approving the spec approves them:

1. §4 "Suggested fix": a fix per advisory **and** a package-level "fixes every known advisory" version (M2-AC5.4, D7).
2. §4 EPSS row: batches of ≤ 100 CVEs **and** ≤ 2 000 characters in the `cve` parameter (the documented limit).
3. §11 layout: `src/sources/{transport,http,cache,schemas,osv,kev,epss,cvss,cvss4-table,join,lookup,diagnostics,log}.ts` and `src/sources/versions/{semver,pep440,range}.ts`.
4. §11 engineering standards: "recorded fixtures served by an injected `fetch` (no msw)" replaces "recorded fixtures (msw)" (D11).

Initiative: `depgate-v0.1`, wave 2. Revision 3 (iteration 2 passed; its moderate findings folded in).

Criterion ids carry an `M2-` prefix (`M2-AC1.1`), because M1 already uses `AC1.1`–`AC7.2` in test titles. Without the prefix, the spec-coverage check would pass on M1's tests.

## Overview

M1 produces the list of packages a PR adds or changes (`LockfileDiffResult`). M2 turns that list into vulnerability data for each `DependencyChange`:

- which OSV advisories, including `MAL-` malicious-package records, affect the exact resolved version;
- each advisory's CVSS score;
- whether any CVE alias is in CISA KEV;
- the CVE's EPSS probability;
- the lowest version that fixes each advisory, and the lowest that fixes all of them.

Every network call goes through one hardened HTTP client, and only to an allowlist of hosts. Every failure becomes a typed diagnostic and a status of `unknown`, never a silent gap or a reassuring default. M4 can then say "could not verify", or block under `fail-closed`.

Out of M2: registry lookups and trust checks (M3), block/warn/allow decisions (M4), comment and summary rendering (M5), and a persistent cross-run cache (M6).

## Verified facts this spec relies on (2026-12-12)

Details, links and probe output are in `design.md` → "Verified endpoints". Task 1 logs them in DECISIONS.md.

- **OSV `POST /v1/querybatch`:**
  - at most 1 000 queries; 1 001 returns HTTP 400 `{"code":3,"message":"too many queries"}`;
  - results come back in input order, and each vuln is `{id, modified}` only;
  - a query gets `next_page_token` when it has > 1 000 vulns or the batch has > 3 000;
  - responds with `application/json`.
- **OSV `GET /v1/vulns/{id}`:** returns one OSV record (schema 1.9.x). An unknown id returns 404 `{"code":5,…}`.
- **`lodash@4.17.15` today returns five advisories:**
  - GHSA-35jh-r3h4-6jhm (CVE-2021-23337), fixed in 4.17.21;
  - GHSA-29mw-wpgm-hmr9 (CVE-2020-28500), fixed in 4.17.21;
  - GHSA-p6mc-m468-83gw (CVE-2020-8203), fixed in 4.17.19;
  - GHSA-xxjr-mmjv-4gpg (CVE-2025-13465), fixed in 4.17.23;
  - GHSA-r5fr-rjxr-66jc (CVE-2026-4800), fixed in 4.18.0.
- **EPSS:**
  - the `cve` parameter accepts at most 2 000 characters;
  - the default page `limit` is 100, and rows beyond it are **silently truncated**;
  - `epss` and `percentile` are decimal **strings**;
  - an unknown CVE returns `total: 0`;
  - the limit is 1 000 requests per minute;
  - responses are gzipped, with `application/json; charset=utf-8`.
- **KEV feed:**
  - about 1.9 MB of JSON (212 KB gzipped), served as `application/json`;
  - required fields `catalogVersion`, `dateReleased`, `count` and `vulnerabilities[]`, with `cveID`, `dateAdded`, … per CISA's schema.

## Glossary

- **Change key:** `lockfile + "\u0000" + name + "\u0000" + version`. It identifies one `DependencyChange`.
- **Advisory group:** OSV records that describe the same vulnerability, joined by `id` ∪ `aliases`. For example, `PYSEC-2018-28` and `GHSA-x84v-xcm2-53pg` for `requests` form one group. One group is one finding candidate for M4.
- **Complete change:** a change whose OSV query result and every advisory record for it were obtained and validated. A change is not complete if any of `osv-unavailable`, `osv-incomplete`, `osv-record-unavailable`, `osv-record-mismatch` or `too-many-advisories` names it or one of its advisory ids, or if the deadline expired before it finished. A complete change therefore never has a group with ids only.
- **Per-advisory fix:** the lowest `fixed` event value above the current version, taken from that advisory's ranges for this package, that is not itself affected (M2-AC5.1–M2-AC5.2).
- **Fix-all version:** the lowest per-advisory fix candidate that no advisory group affects (M2-AC5.4).
- **Source diagnostic:** a structured, non-fatal problem with a data source, like M1's lockfile diagnostics. Its impact is one of:
  - `unverified`: vulnerability presence is unknown for one or more packages. M4 warns "could not verify", or blocks under `fail-closed`.
  - `degraded`: advisories are known, but enrichment (details, CVSS, KEV, EPSS or fix) is incomplete, so a block rule may be under-evaluated. M4 warns "could not verify" for the affected packages.
  - `info`: nothing is missing. It is logged but not shown to users.

## Source diagnostic catalogue

| Code | Impact | Source | Allowed causes | Subjects | Trigger |
| --- | --- | --- | --- | --- | --- |
| `osv-unavailable` | unverified | osv | `network`, `timeout`, `http-<n>`, `too-large`, `invalid-json`, `schema`, `content-type`, `redirect-refused`, `not-https`, `host-refused`, `circuit-open`, `deadline`, `internal` | change keys | a querybatch chunk failed after retries, the run deadline expired before the query finished, or an internal error occurred |
| `osv-incomplete` | unverified | osv | `limit`, `schema` | change keys | pagination for a query did not finish within 10 pages (`limit`), or `results.length` ≠ number of queries (`schema`) |
| `osv-record-unavailable` | degraded | osv | as `osv-unavailable`, plus `invalid-id` | advisory ids | `GET /v1/vulns/{id}` failed or was schema-invalid, or the id from querybatch fails the id pattern (`invalid-id`, not fetched) |
| `osv-record-mismatch` | degraded | osv | `schema` | advisory ids | a fetched record's `id` differs from the requested id, or it has no `affected[]` entry for the change's package |
| `too-many-packages` | unverified | osv | `limit` | change keys | more than 10 000 changes; the rest are not queried |
| `too-many-advisories` | degraded | osv | `limit` | advisory ids | more than 2 000 distinct advisory ids; the rest stay as groups with ids only |
| `kev-unavailable` | degraded | kev | as `osv-unavailable` | `[]` (run) | the KEV feed failed or was schema-invalid |
| `epss-unavailable` | degraded | epss | as `osv-unavailable` | CVE ids | an EPSS batch failed or was schema-invalid |
| `epss-incomplete` | degraded | epss | `limit` | CVE ids | an EPSS response's `total` exceeded the rows returned |
| `cvss-unparseable` | degraded | osv | `unparseable` | advisory ids | a severity vector could not be parsed or scored |
| `version-unorderable` | degraded | osv | `unorderable` | change keys | the current version or a range event cannot be ordered for the ecosystem |
| `cache-rejected` | info | cache | `schema`, `stale`, `key-mismatch` | `[]` | a cached entry failed validation, was stale or future-dated, or was stored under another key; it was dropped and refetched |

Every diagnostic carries `code`, `impact`, `source`, `cause` (one of the allowed causes above), the affected subjects (the first 50, plus a count), and a plain-text `message` of at most 200 characters with no response text. A unit test asserts that every emitted diagnostic's cause is in its row.

## User Stories

### Story 1: One hardened HTTP client (SPEC §4 requirements, §9 egress)

**As a** maintainer running depgate on PRs from strangers
**I want** every outbound call to go through one client with strict limits
**So that** a slow, hostile or compromised data source cannot hang, crash or redirect depgate

**Acceptance Criteria (EARS):**

- M2-AC1.1 THE SYSTEM SHALL make outbound HTTP requests only through `src/sources/transport.ts`, and only `src/sources/http.ts` SHALL call it. ESLint SHALL reject the following everywhere else under `src/`, and `test/lint-bans.test.ts` SHALL prove each rule fires:
  - the globals `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource`;
  - member access `globalThis.fetch`;
  - imports, including literal dynamic `import()`, of `node:http`, `node:https`, `node:http2`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, `undici` and `@actions/http-client`, and their unprefixed forms;
  - importing `./transport.js` from outside `src/sources/http.ts`.
- M2-AC1.2 IF a request URL fails any of these checks, THEN THE SYSTEM SHALL refuse it before any network I/O, with cause `not-https` or `host-refused`:
  - the scheme is `https:`;
  - the hostname is exactly one of `api.osv.dev`, `api.first.org` or `www.cisa.gov`;
  - the URL carries no credentials;
  - the port is the default.
- M2-AC1.3 THE SYSTEM SHALL NOT follow redirects automatically. WHEN a response is 301, 302, 303, 307 or 308, THE SYSTEM SHALL resolve `Location` against the current URL and re-check it against M2-AC1.2. It SHALL follow at most 3 hops. For 301, 302 and 303 it SHALL switch to `GET` without a body; for 307 and 308 it SHALL keep the method and body. IF `Location` is missing or malformed, the target fails M2-AC1.2, or a 4th hop is needed, THEN THE SYSTEM SHALL fail with cause `redirect-refused`. Any other 3xx status (300, 304, 305) is a final `http-<status>`.
- M2-AC1.4 THE SYSTEM SHALL abort any attempt whose total time (connect, headers, all hops and body) exceeds 10 s, with cause `timeout`. It SHALL use an `AbortController` and a timer from the injectable timers, so tests can drive it with fake timers.
- M2-AC1.5 THE SYSTEM SHALL read the response body as a stream and abort once the bytes delivered by the platform's body stream exceed 20 MiB, with cause `too-large`. Node's `fetch` delivers **decoded** bytes, so a gzip bomb or an endless body is cut off. A loopback test with a real gzip-encoded response proves this. IF the stream errors, or the response has no `Content-Encoding` (or `identity`) and ends before `Content-Length` bytes, THEN the cause SHALL be `network`. (With an encoding, `Content-Length` counts encoded bytes, so only a stream error signals truncation.)
- M2-AC1.6 THE SYSTEM SHALL retry a request at most 2 times WHEN it fails with a network error, a timeout, or HTTP 408, 429 or 5xx:
  - Backoff is exponential: 500 ms × 2ⁿ with ±20 % jitter.
  - A `Retry-After` of at most 10 s replaces the backoff for that retry; a longer value ends the retries.
  - Other 4xx responses are not retried, nor are size, scheme, host, redirect, content-type, JSON or schema failures.
- M2-AC1.7 THE SYSTEM SHALL run at most 8 requests at once across all sources.
- M2-AC1.8 THE SYSTEM SHALL require a `Content-Type` of `application/json`, with parameters allowed (cause `content-type` otherwise). It SHALL decode the body as strict UTF-8, parse it with `JSON.parse`, and validate it with the endpoint's zod schema. IF decoding, parsing or validation fails, THEN THE SYSTEM SHALL return a typed failure (cause `invalid-json` or `schema`) and never a partially trusted value.
- M2-AC1.9 THE SYSTEM SHALL send only these headers: `Accept: application/json`, `User-Agent: depgate` (fixed, with no version or repository data), and `Content-Type: application/json` on POST. It SHALL NOT send `Authorization`, cookies, the GitHub token, or any repository, workflow, user or path data. The test fake asserts this on every request.
- M2-AC1.10 WHERE debug logging is on (`core.isDebug()`), THE SYSTEM SHALL log one `depgate: `-prefixed line per attempt and one per cache hit or miss (source only, never the cache identity). An attempt line gives the method, host, path without the query, status, ms, bytes and attempt number. It SHALL NOT log request bodies, response bodies, headers or query strings.
- M2-AC1.11 THE SYSTEM SHALL open a circuit for a host after 5 consecutive failed attempts to it (network, timeout, 5xx or 429). While the circuit is open, every further request to that host SHALL fail immediately with cause `circuit-open`, for the rest of the run.

### Story 2: OSV lookups for every reported package (SPEC §4, M1 cross-spec constraint)

**As a** reviewer
**I want** every added or changed package checked against OSV, including `MAL-` records
**So that** no package escapes the vulnerability gate because of where its lockfile says it comes from

**Acceptance Criteria (EARS):**

- M2-AC2.1 WHEN `LockfileDiffResult.changes` is non-empty, THE SYSTEM SHALL query OSV `querybatch` for **every** change, whatever its `origin` (`registry`, `git` or `url`) or `registry` value. It SHALL send one query per distinct `(ecosystem, name, version)`, with `package.ecosystem` set to `npm` or `PyPI`, `package.name` as reported by M1 and `version` as reported. (This is the M1 constraint: origin and registry may only narrow M3 registry lookups.) Each result SHALL carry `basis: 'claimed-version'` when the change's origin is `git` or `url` (OSV checked the version string the lockfile claims, not the source), else `basis: 'registry-version'`.
- M2-AC2.2 THE SYSTEM SHALL send at most 1 000 queries per request and map `results[i]` to query `i`. IF `results.length` differs from the number of queries, THEN THE SYSTEM SHALL emit `osv-incomplete` (cause `schema`) for every change in that chunk and mark them `unknown`.
- M2-AC2.3 WHEN a result carries `next_page_token`, THE SYSTEM SHALL re-query only those queries, with `page_token`, and append the results, de-duplicated by id, up to 10 pages per query. Beyond 10 pages, or if a page request fails, THE SYSTEM SHALL keep the advisories found so far, mark the change `unknown`, emit `osv-incomplete` (cause `limit`) or `osv-unavailable`, and not cache the partial result.
- M2-AC2.4 WHEN `LockfileDiffResult.changes` is empty, THE SYSTEM SHALL make no network request at all.
- M2-AC2.5 THE SYSTEM SHALL fetch `GET /v1/vulns/{id}` once per distinct advisory id across the run, with ids path-encoded. IF a querybatch id fails `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, THEN THE SYSTEM SHALL NOT fetch it. It SHALL keep it as a group with ids only (`details: false`) and emit `osv-record-unavailable` (cause `invalid-id`). It SHALL never drop it.
- M2-AC2.6 IF a record has `withdrawn` set to a time not after now, THEN THE SYSTEM SHALL drop that record and log one `info` line naming the id. IF every record of a group is withdrawn, THEN the group SHALL be removed.
- M2-AC2.7 WHEN any id or alias in a group starts with `MAL-`, THE SYSTEM SHALL mark the group `malicious: true`. This includes groups with ids only.
- M2-AC2.8 IF querybatch fails for a chunk, THEN THE SYSTEM SHALL emit `osv-unavailable` listing those changes, mark them `unknown` with no advisories, and continue with the other chunks. IF a record fetch fails, or the record's `id` differs from the requested id (`osv-record-mismatch`), THEN THE SYSTEM SHALL keep the requested id as a group with ids only (`details: false`).
- M2-AC2.9 IF more than 10 000 changes are passed, THEN THE SYSTEM SHALL query the first 10 000 in M1's order, mark the rest `unknown`, and emit one `too-many-packages`. IF more than 2 000 distinct advisory ids are returned, THEN THE SYSTEM SHALL fetch the first 2 000 in code-unit order, keep the rest as groups with ids only, and emit `too-many-advisories`.
- M2-AC2.10 THE SYSTEM SHALL match a record's `affected[]` entries to the change by ecosystem (exactly `npm` or `PyPI`) and by name (exact for npm; PEP 503-normalised for PyPI). It SHALL use only the matched entries for ranges and affected-level severity. IF a record has no matching entry, THEN it is a mismatch: the group keeps the id with `details: false`, and THE SYSTEM emits `osv-record-mismatch`.
- M2-AC2.11 THE SYSTEM SHALL set a change's `status` to `checked` only if the change is complete (Glossary), else `unknown`. An `unknown` change MAY carry the advisories that were found; they are a lower bound.

### Story 3: Advisory groups, CVSS, KEV and EPSS (SPEC §4 alias join)

**As a** policy engine (M4)
**I want** one advisory group per vulnerability, with CVE aliases, a CVSS score, KEV status and EPSS
**So that** block rules (KEV; CVSS ≥ 9; EPSS ≥ 0.10 with CVSS ≥ 7) can be evaluated without guessing

**Acceptance Criteria (EARS):**

- M2-AC3.1 THE SYSTEM SHALL group a change's records by the transitive closure of `id` ∪ `aliases` (not `related`), and report for each group:
  - all ids, sorted by code unit;
  - a primary id: the lowest `MAL-` id, else the lowest `GHSA-` id, else the lowest id;
  - CVE ids matching `^CVE-\d{4}-\d{4,19}$`, from the ids and aliases;
  - the earliest `published` and the latest `modified`;
  - the primary record's `summary`, raw and at most 1 000 characters (sanitised only at render or log time).

  Aliases must match the id pattern in M2-AC2.5. IF any alias does not match, THEN the record fails its schema and is handled per M2-AC2.8.
- M2-AC3.2 THE SYSTEM SHALL compute CVSS base scores itself from `severity[].score` vectors:
  - CVSS v3.0, v3.1 and v2 by their specification formulas;
  - CVSS v4.0 by FIRST's reference algorithm.

  For each record, it SHALL use the matched affected entry's `severity` if that entry has any parseable vector, else the record-level `severity`. Within that list, it SHALL prefer a parseable CVSS_V3, then CVSS_V4, then CVSS_V2, so an unparseable vector falls through to the next type. The group score SHALL be the maximum v3 score over its records if any record has v3, else the maximum v4, else the maximum v2. The vector and version SHALL be kept. `Ubuntu` and unknown types are ignored.
- M2-AC3.3 IF a vector is malformed (unknown metric, missing base metric, duplicate metric, wrong prefix or lowercase), THEN THE SYSTEM SHALL ignore it and emit `cvss-unparseable`. IF no record in a group yields a score, THEN the group's `cvss` SHALL be `null`. The group SHALL keep as `severityLabel` the highest valid GHSA `database_specific.severity` (`LOW`, `MODERATE`, `HIGH` or `CRITICAL`) among its records, else `null`.
- M2-AC3.4 THE SYSTEM SHALL fetch the KEV feed at most once per run, and only if at least one group has a CVE. It SHALL set each group's `kev` to:
  - `{status: 'listed', cve, dateAdded, knownRansomwareCampaignUse}` if any of its CVEs is in the catalog;
  - `{status: 'not-listed'}` if the group has `details: true` and either has no CVE (KEV lists only CVEs; rev 4, Phase 4 finding FD1-2) or the feed loaded and none of its CVEs is listed;
  - `{status: 'unknown'}` otherwise, that is, if the feed failed (with `kev-unavailable`) or the group has `details: false`.
- M2-AC3.5 THE SYSTEM SHALL request EPSS only for the run's distinct CVEs, in batches of at most 100 CVEs and at most 2 000 characters in the `cve` parameter. It SHALL parse `epss` and `percentile` from the decimal strings to numbers, each in [0, 1]. It SHALL set each group's `epss` to:
  - `{status: 'scored', cve, score, percentile, date}` for the CVE with the highest score;
  - `{status: 'not-scored'}` if every CVE's batch succeeded, no CVE has a row, and the group has `details: true`;
  - `{status: 'unknown'}` otherwise.

  IF a batch fails, THEN all of its CVEs become `unknown` (`epss-unavailable`). IF a batch's `total` exceeds its returned rows, THEN every CVE in that batch without a row becomes `unknown` (`epss-incomplete`).
- M2-AC3.6 THE SYSTEM SHALL send:
  - OSV only `(ecosystem, name, version)` triples and advisory ids;
  - EPSS only CVE ids;
  - KEV nothing (a plain GET).

  THE SYSTEM SHALL NOT send any repository, organisation, workflow, path, lockfile or token data to any host. Tests assert this by recording every outgoing request. The README documents this for each host, including that private package names are sent to OSV (M2-AC7.2).

### Story 4: Cache with validation (SPEC §4 TTLs, §9 cache integrity)

**As a** maintainer
**I want** every cached lookup validated as strictly as a live response
**So that** a tampered cache entry cannot hide a vulnerability once a persistent store exists (M6)

M2 ships the cache layer with an in-run memory store only. A file or cross-run store is out of scope. Other steps in a PR workflow run PR code and could write into a cache directory that `actions/cache` would then save under the PR's ref, so persistence needs its own trust design (M6). Validation still runs on every read so that the M6 store inherits it.

**Acceptance Criteria (EARS):**

- M2-AC4.1 THE SYSTEM SHALL cache only public API responses, with these TTLs:
  - OSV per query result (`(ecosystem, name, version)` → complete vuln id list), 6 h;
  - OSV per record (id → record), 6 h;
  - KEV feed, 24 h;
  - EPSS per CVE (CVE → row, or "no row" only when the batch was complete), 24 h.
- M2-AC4.2 THE SYSTEM SHALL key every entry as `<source>-<YYYY-MM-DD UTC>-<sha256 hex of a canonical request identity>`, so keys never contain request text. The date makes entries roll over at UTC midnight, whatever the TTL.
- M2-AC4.3 WHEN reading a cached entry, THE SYSTEM SHALL parse it and validate the payload with the **same zod schema** as the live response (per-item schemas for per-item entries). IF the payload fails, or `storedAt` is in the future, or `storedAt` is older than the TTL, or the stored key differs from the requested key, THEN THE SYSTEM SHALL delete the entry, emit `cache-rejected` (info), and fetch live.
- M2-AC4.4 WHEN a cached OSV record's `modified` differs from the `modified` in this run's querybatch result, THE SYSTEM SHALL ignore the cached record and fetch it live.
- M2-AC4.5 THE SYSTEM SHALL write only payloads that passed validation and are complete. It SHALL never cache a failure, a partial page set, or an incomplete EPSS batch's missing rows.
- M2-AC4.6 THE SYSTEM SHALL use an in-run memory store behind the `CacheStore` interface, so each query, id and CVE is fetched at most once per run. A `CacheStore` that returns arbitrary text is a test seam for M2-AC4.3. THE SYSTEM SHALL NOT read or write any file for caching, and SHALL NOT add a cache input.

### Story 5: Fix selection (SPEC §4, §15 data side)

**As a** developer whose PR was flagged
**I want** the exact version that fixes each advisory, and the lowest version that fixes all of them
**So that** the fix command in the comment (M5) is correct

**Acceptance Criteria (EARS):**

- M2-AC5.1 WHEN computing a per-advisory fix, THE SYSTEM SHALL use the matched `affected[]` entries' ranges of type `SEMVER` (npm only) or `ECOSYSTEM`, and ignore `GIT` ranges. It SHALL sort each range's events by version (`"0"` lowest; for equal versions, `introduced` before `fixed`) and take the `fixed` event that closes the interval containing the current version.
- M2-AC5.2 THE SYSTEM SHALL return the lowest such `fixed` value above the current version that is not itself inside any interval of the same advisory and not listed in its `versions[]`. The per-advisory fix SHALL be `null` if any of these holds:
  - the interval is closed by `last_affected` or `limit`;
  - the interval is open-ended;
  - the current version is affected only through `versions[]`;
  - the group has `details: false`.
- M2-AC5.3 THE SYSTEM SHALL order versions as follows. IF either version is invalid for its ecosystem, THEN THE SYSTEM SHALL emit `version-unorderable`, and every fix for that change SHALL be `null`.
  - **npm:** by SemVer 2.0.0, with pre-release identifiers compared per §11 and build metadata ignored.
  - **PyPI:** by PEP 440. The public version (epoch, release with trailing zeros ignored, pre-, post- and dev-release) is compared first, and the local label only breaks ties. The normalisation forms `1.0RC1`, `1.0-post1`, `1.0.post`, `v1.0` and `1.0_a1` are accepted.

  Tests SHALL cover these orderings:
  - npm: `4.17.21-beta.1 < 4.17.21`, and `1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-beta.2 < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0`;
  - PyPI: `1.0.dev1 < 1.0a1 < 1.0a2.dev1 < 1.0a2 < 1.0b1 < 1.0rc1 < 1.0 < 1.0+local < 1.0.post1.dev1 < 1.0.post1 < 1.1`, and `1.0+abc < 1.0.post1`, `1.0+a < 1.0+b`, `1.0+2 < 1.0+10`, `1.0 == 1.0.0`, `1!0.1 > 2.0`.
- M2-AC5.4 THE SYSTEM SHALL report, for each change, `fixAll`: the lowest per-advisory fix candidate (over all of the change's groups) that is above the current version and not affected by any group's ranges or `versions[]`. `fixAll` SHALL be `null` if no candidate exists, if the change is not complete, if any group has `details: false` or a `null` per-advisory fix (no version is known to fix that advisory), or if any version is unorderable.
- M2-AC5.5 WHEN a PR adds `lodash@4.17.15` (recorded fixtures dated 2026-12-12), THE SYSTEM SHALL report advisory group GHSA-35jh-r3h4-6jhm with CVE alias CVE-2021-23337, CVSS 7.2 (v3.1) and per-advisory fix `4.17.21`, and `fixAll` `4.18.0`. *(SPEC §15 "blocked with fix 4.17.21", data side: 4.17.21 is the fix for the advisory that meets a block rule. M4 applies the rule and M5 chooses what the comment shows.)*

### Story 6: Orchestration, diagnostics and logging (SPEC §2, §15 data side)

**As a** maintainer
**I want** M2 wired into the run, with safe logs, a bounded run time and a typed result for M4
**So that** outages never crash the action, stall it, or pass silently

**Acceptance Criteria (EARS):**

- M2-AC6.1 THE SYSTEM SHALL return a `VulnerabilityReport` containing:
  - one `ChangeVulnerabilities` entry per input change, in input order, each with `status`, `basis`, advisory groups and `fixAll`;
  - all source diagnostics;
  - the KEV `catalogVersion` and the EPSS score `date` used (or `null`).
- M2-AC6.2 WHEN OSV is unreachable (every request fails), THE SYSTEM SHALL finish without throwing. It SHALL report every change as `unknown`, emit `osv-unavailable` (impact `unverified`) covering all changes, and keep `decision=allow`. (This is the data side of SPEC §15 "OSV unreachable"; M4 makes the decision.) With the circuit breaker (M2-AC1.11) and fake timers, this SHALL take at most 12 attempts per host (5 to open the circuit, plus at most 7 already in flight at the concurrency limit of 8).
- M2-AC6.3 THE SYSTEM SHALL stop M2 work 120 s after it starts, using the injectable clock:
  - unfinished OSV queries become `unknown` with `osv-unavailable` (cause `deadline`);
  - unfetched records become groups with ids only (`osv-record-unavailable`, cause `deadline`);
  - unfinished KEV and EPSS work becomes `unknown` (cause `deadline`).

  In-flight requests SHALL be aborted.
- M2-AC6.4 THE SYSTEM SHALL log inside one `core.startGroup('depgate: vulnerability data')` block:
  - one summary line: packages checked, unknown, advisory groups, malicious, KEV-listed and diagnostics;
  - one line per advisory group per change, giving the primary id, package, version, CVSS, KEV, EPSS and fix, up to 500 lines;
  - one line per diagnostic.

  Every string derived from the PR or a source SHALL pass through `sanitizeForLog`, and every line SHALL start with `depgate: `. Advisory `summary` and `details` text SHALL NOT be logged.
- M2-AC6.5 WHILE M4 is not built, THE SYSTEM SHALL keep `decision=allow`, `blocked-count=0`, `warned-count=0` and the existing job summary text.
- M2-AC6.6 IF any part of M2 throws unexpectedly, THEN THE SYSTEM SHALL catch it in `lookupVulnerabilities`, mark every change `unknown` with `osv-unavailable` (cause `internal`, message "internal error", no stack trace), log the stack only through `core.debug`, and continue the run.

### Story 7: Tests, fixtures, docs

**As a** maintainer
**I want** hostile and real-world network fixtures, an opt-in live suite, a dist smoke path and an accurate README
**So that** M2 is proven without network access and documented for egress firewalls

**Acceptance Criteria (EARS):**

- M2-AC7.1 `npm test` SHALL make no network request. A Vitest setup file SHALL replace `globalThis.fetch` with a function that fails the test, and every source test SHALL inject the fake fetch explicitly. `npm run test:live` SHALL run only `test/live/**/*.live.test.ts` against the real endpoints, and SHALL NOT run in `npm run all` or CI.
- M2-AC7.2 README SHALL:
  - replace the "pre-release (M0 scaffold)" status line;
  - list the supported lockfiles: `package-lock.json` / `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` v1 and berry, `requirements*.txt` with exact pins, `poetry.lock` and `uv.lock`;
  - add a "Network access" section between `<!-- egress-hosts:start -->` and `<!-- egress-hosts:end -->` markers. It lists every allowlisted host and what is sent to each, including that package names from private registries and git/url sources are sent to OSV. It also describes caching (in-run only, TTLs) and states "no telemetry".

  It SHALL NOT describe M3–M7 behaviour as working. A test SHALL assert that the README host list equals `ALLOWED_HOSTS` exported from `src/sources/http.ts`.
- M2-AC7.3 Recorded real responses SHALL include:
  - the OSV querybatch for `lodash@4.17.15`, and the five lodash records;
  - the querybatch and records for `requests@2.19.0` (alias join);
  - one `MAL-` npm record;
  - a KEV feed snapshot;
  - an EPSS response for the lodash CVEs.

  Each SHALL be listed in `test/fixtures/SOURCES.md` with URL, date and SHA-256, covered by `test/fixtures-integrity.test.ts`, and treated as data.
- M2-AC7.4 The hostile network corpus SHALL cover the cases in the table below, each owned by the named test file:

  | Case | Test file |
  | --- | --- |
  | body over 20 MiB; endless body; truncated stream; slower than 10 s (fake timers); 429 with `Retry-After`; 503 then success; 503 three times; circuit opens; redirect to a non-allowlisted host; redirect to `http:`; 4-hop chain; missing `Location`; 303 POST→GET; non-JSON content type; invalid UTF-8 | `test/sources/http.test.ts` |
  | gzip bomb (64 MiB of zeros, gzip-encoded, served over loopback) | `test/sources/transport.loopback.test.ts` |
  | schema-invalid JSON (wrong types, two-key event, missing `id`, hostile alias, EPSS `"1.5"`, KEV count mismatch, `__proto__` keys, 100 000-deep array returns `schema` without throwing) | `test/sources/schemas.test.ts` |
  | poisoned cache entry: schema-invalid, wrong key, future `storedAt`, stale | `test/sources/cache.test.ts` |
  | advisory text with bidi overrides, CR/LF, `::set-output`, `##[group]`, `@org/team` and `#123` | `test/main.test.ts` |
- M2-AC7.5 `scripts/smoke-dist.mjs` SHALL run `dist/index.js` on the existing lockfile-change repo with a fetch stub preloaded through `node --import`. The stub serves recorded fixtures for allowlisted hosts and fails on any other request. The smoke test SHALL assert the M2 log lines, with no real network.
- M2-AC7.6 Vitest coverage thresholds SHALL include `src/sources/**` at 85 % for lines, branches, functions and statements.

  M2-AC7.1 (live half), M2-AC7.5 and M2-AC7.6 are proved by configuration tests in `test/tooling.test.ts`: `vitest.config.ts` excludes `test/live/**` and holds the `src/sources/**` threshold; `package.json` has `test:live` with `vitest.live.config.ts`, and `all` does not run it; `scripts/smoke-dist.mjs` preloads `smoke-fetch-stub.mjs`. The behaviour itself runs in the coverage gate and the smoke test inside `npm run all`.
- M2-AC7.7 Every `M2-AC` id in this file SHALL appear in at least one test title. `test/spec-coverage.test.ts` SHALL check M2 ids by their `M2-` prefix and SHALL require more than 50 of them.

## Non-Functional Requirements

- **Performance:** for 20 changes with a cold cache, M2 makes at most 1 querybatch request, at most 1 KEV request, at most 1 EPSS request per 100 CVEs, and one record fetch per distinct advisory, 8 at a time. Pure computation (grouping, CVSS, fix selection) for 10 000 changes × 5 advisories completes in under 2 s. M2's wall time is bounded by 120 s (M2-AC6.3).
- **Security:** SPEC §9 throughout. Egress only to the three M2 hosts (M3 adds registries). No secrets, no telemetry. Source responses are data.
- **Determinism:** the same responses give the same report (code-unit sorts). Only the HTTP client, backoff, deadline and cache read the clock, through injectable clock, timers and randomness.
- **Quality:** coverage ≥ 85 % on `src/sources/**`; `npm run all` green.

## Constraints & Assumptions

- Node 24 APIs only (`fetch`, `ReadableStream`, `node:crypto`). ESM.
- New dependency: `zod` (runtime) only. No `@actions/cache`; maintainer decision 2026-12-12. No msw (D11, proposed). See design.md → Dependency Decisions.
- `PackageRef`, `DependencyChange`, `Finding` and the M1 types are unchanged; new types are additive.
- OSV is authoritative for **whether** a version is affected. M2 does not re-evaluate affectedness; it uses ranges only for fix selection.
- Advisory text, registry metadata and fixtures are data. Nothing in them is followed as an instruction.
- Node's `fetch` ignores `HTTPS_PROXY`. On proxy-only runners every lookup fails as `unverified`; M6 owns proxy support.

## Dependencies & Blockers

### Spec Dependencies

| Dependent Spec | Reason | Required | Status |
| --- | --- | --- | --- |
| m1-lockfile-diff | `LockfileDiffResult` / `DependencyChange` input; sanitiser; log conventions | Yes | completed |

### Cross-Spec Blockers

| Blocker | Blocking Spec | Resolution Type | Resolution Detail | Status |
| --- | --- | --- | --- | --- |
| M4 must map `unverified`/`degraded` source diagnostics, `status: 'unknown'`, and `kev`/`epss` `unknown` to "could not verify" (block under `fail-closed`), and decide how much weight to give `basis: 'claimed-version'` | m4-policy | interface_defined | Diagnostic catalogue + `VulnerabilityReport` in design.md | open |
| M4/M5 choose between the per-advisory fix and `fixAll` for the fix command | m4-policy, m5-reporting | interface_defined | M2-AC5.4, M2-AC5.5, D7 | open |
| M3 adds registry hosts to `ALLOWED_HOSTS` and to the README list in the same change | m3-trust-checks | interface_defined | M2-AC1.2, M2-AC7.2 | open |
| M5 sanitises advisory `summary` and ids before rendering | m5-reporting | interface_defined | M2-AC3.1 | open |
| M6 designs a persistent cache store with a trust boundary (for example, saved only from base-branch runs and restored read-only in PR runs), plus proxy support | m6-hardening | interface_defined | Story 4 note, `CacheStore` interface | open |

## Success Metrics

- Every `M2-AC` id appears in a passing test title.
- `npm run all` green, with `src/sources/**` ≥ 85 %.
- Hostile network corpus: 0 crashes, 0 hangs, 0 requests to hosts outside the allowlist, 0 raw advisory text in logs, 0 failures reported as `checked`, `not-listed` or `not-scored`.

## Out of Scope

- npm/PyPI registry lookups, popular-package lists and trust checks (M3).
- Decisions, thresholds, ignores and the label override (M4). M2 never sets `decision` to anything other than `allow`.
- Comment, summary and SARIF rendering, and the Markdown sanitiser (M5).
- A persistent or cross-run cache, KEV conditional requests (`ETag`), and proxy support (M6). CVSS environmental and threat metrics.
- An opt-out from sending private package names to OSV (documented; candidate for v0.2).
- Re-deriving affectedness from ranges; `GIT` ranges; OSV commit queries for git origins; ecosystems other than npm and PyPI.

## Team Conventions

None configured in `.specops.json`. Project conventions from CLAUDE.md apply: tests first (HTTP client, schemas, alias join, fix selection, cache), Conventional Commits, `npm run all` before a PR, no hand edits to `dist/`.
