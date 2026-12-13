# Design: M3 — Trust checks

Revision 3 (addresses spec evaluation iterations 1 and 2). Criterion ids are `M3-ACn.m`; plain `ACn.m` below means `M3-ACn.m`.

## Architecture Overview

Same shape as M2: a thin I/O shell (registry sources through the M2 HTTP client and cache) and a pure core (projections, distance, the nine rule functions). Registry sources return projected facts or typed failures; `trust/index.ts` turns failures into diagnostics and `unknown` checks.

```text
main.ts
  ├─ collectChanges(...)                                   → LockfileDiffResult        (M1)
  ├─ Promise.all([
  │    lookupVulnerabilities(changes)                       → VulnerabilityReport       (M2, unchanged)
  │    fetchRegistryFacts(changes, opts)                    → RegistryFacts             (M3 I/O)
  │      ├─ partition: public-registry vs not-looked-up (D7); dedupe by (ecosystem, normalised name); cap 2 000
  │      ├─ sources/registry/npm.ts
  │      │    packument   GET registry.npmjs.org/{name}            → NpmFacts | notFound | failure
  │      │    version     GET registry.npmjs.org/{name}/{version}  (too-large fallback; missing-version confirm)
  │      │    downloads   GET api.npmjs.org/downloads/point/last-week/{name}  (added, not allow-scoped)
  │      └─ sources/registry/pypi.ts
  │           project     GET pypi.org/pypi/{name}/json            → PypiFacts | notFound | failure
  │           release     GET pypi.org/pypi/{name}/{version}/json  (no `releases`; missing-version confirm)
  │           provenance  GET pypi.org/integrity/{name}/{version}/{file}/provenance  (changed only)
  │    ])
  └─ evaluateTrust(changes, vulnReport, facts, popular, opts, now) → TrustReport        (M3 pure)
        ├─ trust/notFound.ts, malicious.ts, typosquat.ts (+ distance.ts, popular.ts), age.ts,
        │  freshVersion.ts, provenance.ts, installScripts.ts, adoption.ts, deprecated.ts
        └─ trust/log.ts  logTrust(report)  (sanitised; no script commands or deprecation text)
```

`fetchRegistryFacts` and `evaluateTrust` are separate so rule tests feed facts directly, without HTTP, and so `main.ts` can run `fetchRegistryFacts` alongside the M2 lookup. Each catches internally and never rejects (AC7.5): a throw in `fetchRegistryFacts` yields facts with every lookup `unknown (internal)`; a throw in `evaluateTrust` yields every applicable check `unknown (internal)`. Neither path can produce `not-found`.

## Verified endpoints (2026-12-12)

Web fetch of the docs and live GETs on 2026-12-12. Rows marked **probe** are confirmed by the maintainer-run probe in Task 2 before code depends on them. Task 1 logs this table in DECISIONS.md.

| Endpoint | Facts M3 relies on | Sources |
| --- | --- | --- |
| `GET https://registry.npmjs.org/{name}` | `time` = `{created, modified, <version>: ISO}`; `versions[v]` has `scripts` (object), `deprecated` (string), `dist.attestations` = `{url, provenance:{predicateType}}` when attested. `left-pad@1.3.0`: `deprecated: "use String.prototype.padStart()"`, no attestations. Unknown name → 404 (**probe**: body, content type). Unpublished representation (`time.unpublished`) (**probe** with a known unpublished name). Scoped `@scope%2fname` (**probe**). | [package-metadata.md](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md), live GET |
| abbreviated (`application/vnd.npm.install-v1+json`) | Docs: top level `name, modified, dist-tags, versions`; per version `deprecated, hasInstallScript, dist, …`; no `time`, no `scripts`; `dist.attestations` undocumented. Not used. (**probe**: confirm absence of `time`/`scripts` in practice, presence of `dist.attestations`.) | same |
| `GET https://registry.npmjs.org/{name}/{version}` | One version object: `scripts`, `deprecated`, `dist.attestations` (`sigstore@5.0.2`); no `time`. Missing version → 404 (**probe**: body). | live GET |
| `GET https://api.npmjs.org/downloads/point/last-week/{name}` | `{downloads, start, end, package}`; scoped unencoded works (`@sigstore/core` 200); bulk ≤ 128, no scoped; unknown → 404 (**probe**: body). No documented rate limit. | [download-counts.md](https://github.com/npm/registry/blob/main/docs/download-counts.md), live GET |
| `GET https://pypi.org/pypi/{name}/json` | `info.name`, `releases` (deprecated, still served), `urls`; files have `filename`, `upload_time_iso_8601`, `yanked`. Unknown → 404 (**probe**: body, content type). Non-normalised name: served (redirect status unknown; M3 always sends the normalised name). | [JSON API](https://docs.pypi.org/api/json/), live GET |
| `GET https://pypi.org/pypi/{name}/{version}/json` | That release's `urls` only. Missing version → 404 (**probe**). | same |
| `GET https://pypi.org/integrity/{project}/{version}/{filename}/provenance` | 200 `{version:1, attestation_bundles:[…]}`; 404 "file has no provenance"; 403 temporarily disabled; 406 bad Accept. Default Accept works (JSON only). (**probe**: one 200, one 404 body.) | [Integrity API](https://docs.pypi.org/api/integrity/) |
| `hugovk.dev/top-pypi-packages/top-pypi-packages.min.json` | `{last_update, source, meta, rows:[{download_count, project}]}`, 15 000 rows, monthly. Licence not stated (**probe**/maintainer check). Maintainer-time only. | [page](https://hugovk.dev/top-pypi-packages/) |
| `packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc` | JSON array ordered by downloads; `downloads`, `downloads_period` fields reported but unverified; paging, rate limit, licence unknown (**probe**). Maintainer-time only. | live GET |

## Decisions

### D1 — npm: full packument, per-version manifest as fallback

The abbreviated packument has neither `time` nor `scripts`, and both are needed (`new-package`, `fresh-version`, `install-scripts` with command text). So M3 fetches the full packument. Big packages (years of versions) can exceed the 20 MiB cap: then M3 fetches the per-version manifest for the needed versions (small, carries `scripts`, `deprecated`, `dist.attestations`) and reports the two age checks `unknown` (`too-large`). Rejected: raising the cap (memory, and SPEC §4 sets it); abbreviated + version manifests always (loses `time` for every package).

### D2 — npm downloads: point query per package

One `GET /downloads/point/last-week/{name}` per added, non-allow-scoped npm public-registry change. Bulk queries (≤ 128 unscoped) would save requests but need a second code path for scoped names and a partial-result schema; added packages per PR are few. Revisit in M6 if profiling says so.

### D3 — PyPI: project JSON with `releases`, release JSON as fallback

SPEC §4 names `/pypi/{name}/json`. Its `releases` key is deprecated but served, and is the only single call that gives every version's upload time (first publish). The Index API (Simple JSON) has `upload-time` per file but no file→version mapping without parsing file names. M3 reads `releases` as optional: if PyPI drops it, `fresh-version` falls back to `/pypi/{name}/{version}/json` and `new-package` becomes `unknown` (`schema`) until a follow-up switches to the Index API. Logged in DECISIONS.md.

### D4 — PyPI PEP 740 via the integrity endpoint, bounded

The JSON and Simple APIs expose no provenance; only `/integrity/{project}/{version}/{filename}/provenance` does, per file. M3 checks it only for `changed` PyPI changes with a new version: previous version until the first 200, new version every file, at most 20 files per version and 200 integrity requests per run. File names come from PyPI's own response and must match `^[A-Za-z0-9][A-Za-z0-9._+!-]{0,254}$` before they are path-encoded into the URL. A clean 404 means "no provenance for that file". Anything else is `unknown`, so a 5xx or 403 can never manufacture a regression.

### D5 — Clean 404, decided in the HTTP client

`HttpClient` gains:

```ts
getJsonOrNotFound<S extends z.ZodType>(
  url: string, schema: S, notFound: NotFoundSignature,
): Promise<{ ok: true; value: z.output<S> } | { ok: false; cause: SourceCause } | { ok: false; notFound: true }>;

/** One JSON object with exactly one key and one fixed string value, e.g. { key: 'error', value: 'Not found' }. */
interface NotFoundSignature { key: string; value: string }
```

`NotFoundSignature` is defined in `http.ts` (Task 3 tests use a test-local signature). **Revision 3a (2026-12-13, maintainer-approved after the Task 2 recordings):** `NotFoundSignature` also has a `{string}` form (the body is exactly that JSON string), used only for npm's missing-version answer `"version not found: <version>"`; the npm version and PyPI integrity signatures are built per request (`version not found: ${version}`, `No provenance available for ${filename}`). The signature constants are in `src/sources/registry/schemas.ts` (Task 4), one per endpoint that may answer "not found": npm packument, npm version manifest, PyPI project, PyPI release, PyPI integrity. They are set from the Task 2 recordings. Provisional values (from npm's long-standing behaviour, to be confirmed): npm `{error: "Not found"}`. PyPI has none until recorded. **An endpoint whose recorded 404 is not a single-key JSON object gets `null`, and `null` never matches**, so that endpoint can only produce `unknown`; the spec is then revised with the maintainer (for example to accept a documented non-JSON body).

Inside the client, `attemptOnce` already tracks the hop. Its failure result gains `hop: number` and, only for status 404, the body bytes when they are at most 4 KiB (larger 404 bodies are cancelled and marked oversized). `request` returns `{notFound: true}` only when **all** hold:

1. the final attempt ended at hop 0 (no redirect followed in that attempt);
2. status is exactly 404 (an earlier attempt may have failed with a retryable 5xx; the registry's final answer counts);
3. `Content-Type` is `application/json` (parameters allowed);
4. the body is at most 4 KiB, decodes as strict UTF-8 and `JSON.parse`s to a plain object whose own keys are exactly `[signature.key]` and whose value is the string `signature.value`;
5. `notFound` was passed (`getJson` never returns `notFound`).

Otherwise the result is the usual failure, with `http-404` when the status was 404. A 404 is a non-retryable 4xx and does not count toward the circuit breaker (unchanged M2 behaviour). `not-found` results are never written to the cache, and no projection schema has a not-found variant, so a poisoned store cannot produce one (AC1.5).

### D6 — Missing version: confirm with a second clean 404

A packument without the resolved version can be a CDN-stale packument right after a publish, an unpublished package, or a hallucinated version. A 404 on `/{name}/{version}` (npm) or `/pypi/{name}/{version}/json` (PyPI) confirms it; then the registry status is `not-found` with level `version`. Otherwise `unknown`. M4 decides whether a version-level not-found blocks like a package-level one (SPEC §6 says `not-found` blocks; the level is evidence). On the D1 too-large path the package exists (a 20 MiB body is an answer, not an absence), so package-level not-found is impossible there by design; the version manifest's clean 404 still gives a version-level not-found.

### D7 — Not looked up: custom registry, git, URL

Names from private registries must not reach the public registries (they would leak internal names and could be squatted). So changes with `origin !== 'registry'` or `registry !== null` get no registry request; their registry checks are `unknown` (`private-source`) and one `not-looked-up` diagnostic lists them. **This is a PR-controlled field** (lesson L-m1-lockfile-diff-2): a PR can point a hallucinated or malicious name at a custom registry to dodge `not-found`. Mitigations: the checks are `unknown`, never `passed`, so M4 warns "could not verify"; M1 already reports a public→private source swap of an existing package as `changed` with `previousSource`; `malicious` (OSV, every origin) and name-only `typosquat` still run (AC4.3). The README states the rule. M4 will decide whether `unknown (private-source)` warns by default. M3 passes through the signals M4 needs to tell a long-standing private source from one this PR introduced: the change's `kind`, `registry`, `origin` and M1's `previousSource` (a public→private swap of an existing name). Detecting "a private registry that did not exist on base" needs base-lockfile data that `DependencyChange` does not carry; that is an M4 question and is noted for its spec.

### D8 — Typosquat rule details

- Distance: optimal string alignment (adjacent swap counted once, no substring re-editing), the common reading of "Damerau–Levenshtein" in typosquat tools. Banded DP with early exit at the limit; length-difference prefilter; ~5 000 comparisons per candidate.
- Limit 2, or 1 when the shorter name is ≤ 4 characters: at distance 2, almost any 3–4 character name is near some popular short name (`ms`, `qs`, `ws`, `six`, `idna`), which would flood warnings. SPEC §5 edit 3.
- A candidate on the popular list is never a typosquat (two popular names close to each other, e.g. `react-dom`/`react-dnd`, are both legitimate).
- npm: "< 1 % of its weekly downloads" is applied **per target**: a popular name within the limit is a target only if the candidate's live weekly downloads are below 1 % of that name's recorded downloads. **Revision 3b:** the recorded figure is a weekly estimate from ecosyste.ms monthly counts (`round(monthly × 7 / 30)`), so the two numbers no longer come from the same source; ecosyste.ms counts can lag npm's. That is acceptable for a coarse 1 % rule. A per-package refetch from `api.npmjs.org` was dropped: it needs one rate-limited request per scoped name (bulk queries reject scoped names), and the maintainer run did not finish. Unknown candidate downloads → every name within the limit is a target (it is a warn; missing data must not hide a typosquat).
- A package-level `not-found` change gets `typosquat: skipped (not-found)`; its suggestions carry the same near-miss information, so one name never carries both findings (AC5.12). Downloads are not requested for it (the downloads call is made only after the packument says `found`).
- PyPI: §4 has no download source, so the rule is distance plus list only. The list's PyPI counts are monthly and are used only to order targets.
- Scoped npm names: compared as full names (`@types/node` vs `@typse/node`). Allow-listed scopes skip the check (AC5.14).
- Private-source changes still run the name-only check (dependency confusion).

### D9 — Popular lists as bundled JSON

`import npmList from '../../data/popular-npm.json' with { type: 'json' }` — a static import that `@rollup/plugin-json` (already a dev dependency) inlines into `dist/index.js`. Validated once per run by `popularListSchema`; result memoised. Size: ~5 000 × ~25 bytes ≈ 125 KB per list in the bundle. Sources: PyPI from hugovk.dev (top 5 000 of 15 000); npm from ecosyste.ms (confirmed by the Task 2 probe: `per_page=1000`, `downloads_period: last-month`), monthly counts converted to a weekly estimate (D8). If ecosyste.ms cannot deliver 5 000 names or its terms forbid it, Task 2 stops and asks the maintainer. A SHA-256 test pins each file (AC6.7). As built: the transforms `buildPypi`/`buildNpm` live in `src/trust/popular.ts` (injected fetch; that file imports only zod so Node 24 type stripping can run `scripts/update-popular.ts`, which only fetches and writes); `test/trust/popular.test.ts` runs them offline on small samples. Unit tests of typosquat use small lists built in `test/trust/helpers.ts`, so they do not depend on the real data files.

### D10 — Cache stores projections

M2 caches raw live items. A packument can be 20 MiB, so M3 caches a **projection** instead: `name`, `created`, and for each version this run needs (the union across changes sharing the lookup, known before the request) its publish time, the three install scripts, attestation presence and deprecation message. A needed version that is absent is simply not in the projection; every absence triggers the live confirmation request (D6), so the cache never expresses not-found. It is validated by a projection schema on write and on every read. Identity = ecosystem + lookup name + sorted needed versions (`npm`, `pypi`), + version (`npmv`, `pypiv`), + version and file (`pypiprov`). Size is bounded by the needed versions and the 1 000-character string cap. The projection's `name` must equal the requested name on read, else `cache-rejected` (`key-mismatch`). Downloads and integrity results are small and cached as live payloads (integrity: `{hasProvenance: true}` only after a 200 validated by schema; a clean 404 is *not* cached, per D5). TTL 24 h for all six sources (SPEC §4).

### D11 — Concurrency and limits

M3 creates its own HTTP client (own 120 s deadline, own breaker state; concurrency 8 per client) and runs concurrently with M2, so a slow OSV does not starve registry calls and neither deadline aborts the other. At most 2 000 distinct registry lookups (AC1.8). Within a lookup, requests run in order (packument → downloads/versions), across lookups in parallel through the client's semaphore.

### D12 — Schema strategy for hostile packuments

Top level validated loosely (`name`, `time: record<string, unknown>`, `versions: record<string, unknown>`), so one odd historic version cannot reject a whole packument. Only the needed version objects are validated strictly (`scripts?: record<string, string>`, `deprecated?: string`, `dist?: {attestations?: {provenance?: {predicateType: string}}}`); a failure there is `npm-version-unavailable` (`schema`) for that change only. Records are read with own-property checks on null-prototype copies, so `__proto__`/`constructor` version or script keys are plain data. Time values are checked against the M2 ISO timestamp pattern when read.

### D13 — Time

`now: () => number` injected (default `Date.now`). Age uses milliseconds: flagged iff `now - published < days × 86 400 000`; a timestamp more than 5 minutes after `now` is `clock-skew`. Ages reported in whole days (`new-package`) and whole hours (`fresh-version`), floored.

## Types (additive, `src/types.ts`)

```ts
export type TrustRule =
  | 'not-found' | 'malicious' | 'typosquat' | 'new-package' | 'fresh-version'
  | 'provenance-regression' | 'install-scripts' | 'low-adoption' | 'deprecated';
export const TRUST_RULES: readonly TrustRule[]; // §5 order

export type RegistryStatus =
  | { status: 'found' }
  | { status: 'not-found'; level: 'package' | 'version' }
  | { status: 'unknown'; cause: SourceCause }
  | { status: 'not-looked-up'; cause: 'private-source' };

export type TrustEvidence =
  | { rule: 'not-found'; level: 'package' | 'version'; suggestions: PopularMatch[] }
  | { rule: 'malicious'; advisoryIds: string[] }
  | { rule: 'typosquat'; targets: PopularMatch[]; candidateDownloads: number | null }
  | { rule: 'new-package'; firstPublished: string; ageDays: number }
  | { rule: 'fresh-version'; published: string; ageHours: number }
  | { rule: 'provenance-regression'; previousVersion: string }
  | { rule: 'install-scripts'; scripts: Partial<Record<'preinstall' | 'install' | 'postinstall', string>>; introduced: boolean | null }
  | { rule: 'low-adoption'; weeklyDownloads: number }
  | { rule: 'deprecated'; message: string };

export interface PopularMatch { name: string; distance: number; downloads: number }

export type TrustCheck =
  | { rule: TrustRule; status: 'flagged'; evidence: TrustEvidence }
  | { rule: TrustRule; status: 'passed' }
  | { rule: TrustRule; status: 'unknown'; cause: SourceCause }
  | { rule: TrustRule; status: 'skipped'; reason: 'allow-scope' | 'not-found' }
  | { rule: TrustRule; status: 'not-applicable' };

export interface ChangeTrust { change: DependencyChange; registry: RegistryStatus; checks: TrustCheck[] /* 9, §5 order */ }

export interface TrustReport {
  changes: ChangeTrust[];          // input order
  diagnostics: SourceDiagnostic[];
  popular: { npm: string | null; pypi: string | null }; // `retrieved` dates; null if invalid
}

export interface TrustOptions {
  newPackageDays: number;      // 30
  freshVersionDays: number;    // 3
  lowAdoptionWeekly: number;   // 100
  allowScopes: readonly string[]; // []
}
```

Internal facts (`src/sources/registry/facts.ts`, created in Task 1 so Tasks 4–9 share one contract):

```ts
export interface VersionFacts {
  published: string | null;            // ISO; null if missing/invalid (rule → unknown)
  installScripts: Partial<Record<'preinstall' | 'install' | 'postinstall', string>> | null; // npm; null = unavailable
  hasProvenance: boolean | null;       // npm dist.attestations.provenance / PyPI PEP 740; null = unknown
  deprecated: string | null | undefined; // npm; undefined = not deprecated, null = unavailable
}
export type VersionLookup =
  | { status: 'found'; facts: VersionFacts }
  | { status: 'not-found' }                    // confirmed by a clean 404 (D6)
  | { status: 'unknown'; cause: SourceCause };
export type PackageLookup =
  | { status: 'found'; firstPublished: string | null; timesCause?: SourceCause; versions: Map<string, VersionLookup>; weeklyDownloads: number | null; downloadsCause?: SourceCause }
  | { status: 'not-found' }
  | { status: 'unknown'; cause: SourceCause };
export interface RegistryFacts {
  /** Keyed by `${ecosystem}\0${lookupName}`. */
  lookups: Map<string, PackageLookup>;
  /** Changes not looked up (D7) or over the cap, by object identity. */
  skipped: Map<DependencyChange, 'private-source' | 'limit'>;
  diagnostics: SourceDiagnostic[];
}
```

`SourceId` += `npm | pypi | registry | popular`; `SourceDiagnosticCode` += the ten catalogue codes; `SourceCause` += `private-source | clock-skew | osv-unknown`. `CacheSource` += `npm | npmv | npmdl | pypi | pypiv | pypiprov`.

## Data flow per change

1. Partition: not looked up (D7) → registry `not-looked-up`; registry checks `unknown (private-source)`.
2. Lookup key `(ecosystem, normalised name)`; first 2 000 keys in change order; the rest `unknown (limit)`.
3. npm: packument → `found` / `notFound` / failure. On `found`, for each needed version: present → project; absent → version request (D6). On `too-large` → version requests (D1). Downloads only if the change is `added` and not allow-scoped.
4. PyPI: project → same; `releases` absent → release request; provenance only for changed-with-new-version (D4).
5. Evaluate the nine rules from facts + M2 entry + popular list + options + `now`.

## Files

New: `src/sources/registry/{facts,npm,pypi,schemas}.ts`, `test/fixtures/registry-synthetic/*`, `test/fixtures/popular/*`, `src/trust/{index,notFound,malicious,typosquat,distance,popular,age,freshVersion,provenance,installScripts,adoption,deprecated,log}.ts`, `data/popular-npm.json`, `data/popular-pypi.json`, `scripts/update-popular.ts`, `test/trust/*.test.ts`, `test/sources/registry/*.test.ts`, `test/hostile/registry/*`, `test/fixtures/sources/<date>/{npm,npmdl,pypi,integrity}/…`, `test/live/registry.live.test.ts`, `test/popular-data.test.ts`.

Changed: `src/types.ts`, `src/sources/http.ts` (hosts, `getJsonOrNotFound`), `src/sources/cache.ts` (sources, TTLs), `src/sources/diagnostics.ts` (catalogue rows), `src/main.ts` (wiring, `RunDeps.trust`), `scripts/record-fixtures.mjs`, `scripts/smoke-fetch-stub.mjs`, `scripts/smoke-dist.mjs`, `eslint.config.mjs` (`scripts/update-popular.ts` may use `fetch`), `vitest.config.ts`, `tsconfig.json` (`resolveJsonModule` if needed), `rollup.config.mjs` (json plugin includes `data/`), `package.json` (`update-popular` script), `test/readme-egress.test.ts`, `test/spec-coverage.test.ts`, `test/fixtures/SOURCES.md`, `SPEC.md`, `DECISIONS.md`, `README.md`, `.specops/steering/structure.md`.

## Testing strategy

- **Pure rules** (`test/trust/*.test.ts`): table tests per rule over hand-built facts, fixed clock, boundary values; every status of every rule.
- **Distance** (`test/trust/distance.test.ts`): known pairs (swap = 1, `reqeusts`→`requests` = 1, `lodahs`, `expres`), limit/early-exit, length guard, perf bound.
- **Sources** (`test/sources/registry/*.test.ts`): fake fetch with native `Response` (M2 helper) for every D5 condition and AC1.4 failure, each asserting `not-found` is absent; recorded fixtures through the real schemas; request URL/header assertions (AC1.2, AC4.1).
- **Cache**: poisoned entries (well-formed lie, wrong key, stale, future-dated, schema-invalid) → refetch, `cache-rejected`, never `not-found`.
- **Orchestration** (`test/trust/index.test.ts`, `test/main.test.ts`): ordering, dedupe, cap, private partition, concurrency with M2, last-resort catch, unchanged `allow` outputs.
- **Hostile** (`test/hostile/registry/`): AC8.1 list; log lines sanitised. The over-20 MiB packument is generated inside the test as a stream (never committed).
- **Provisional fixtures:** until Task 2's recordings land, Tasks 3–6 use hand-written fixtures built from the documented shapes in `test/fixtures/registry-synthetic/`; Task 2 adds the real recordings and the D5 signatures, and the PR is not ready until both pass.
- **Smoke** and **live**: AC8.4, AC8.5.

## Dependency Decisions

No new runtime or dev dependency. Built in-house: distance (≈ 40 lines), popular-list loader, registry schemas (zod, already a dependency), projections. `@rollup/plugin-json` is already a dev dependency. `update-popular.ts` runs on Node 24 type stripping (`node scripts/update-popular.ts`), so no `tsx`.

## Risks

| Risk | Mitigation |
| --- | --- |
| A transient registry state produces a false `not-found` (block in M4) | D5 clean-404 rule, D6 confirmation, never cached; one test per failure mode |
| PR routes a package to a custom registry to skip checks | D7: `unknown`, not `passed`; malicious + typosquat still run; README; M4 decides warn |
| Typosquat noise | D8 length guard, popular-list exclusion, npm download ratio |
| Huge packuments (memory/time) | 20 MiB cap, D1 fallback, projection cached |
| PyPI drops `releases` | D3 fallback; `new-package` `unknown` until Index API follow-up |
| Popular-list source unavailable or unlicensed | Task 2 probe; maintainer picks another source before merge |
