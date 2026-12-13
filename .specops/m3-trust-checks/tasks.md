# Implementation Tasks: M3 — Trust checks

Revision 3 (addresses spec evaluation iterations 1 and 2).

Task 2 (maintainer-run recordings) runs in parallel with Tasks 3–9, which start on synthetic fixtures built from the documented shapes. The PR is not ready until Task 2's recordings and the D5 not-found signatures are in and every test passes on them.

Tests come first for the HTTP client change, registry schemas, distance and every rule: write the failing test from fixtures, then implement until it passes. Each test title starts with the `M3-AC` id it covers (`it('M3-AC1.4 …')`); `test/spec-coverage.test.ts` enforces this. One branch (`feat/m3-trust-checks`), one PR titled `feat(trust): …`, signed local commits; the maintainer pushes.

## Spec-Level Dependencies

| Dependent Spec | Reason | Required | Status |
| --- | --- | --- | --- |
| m1-lockfile-diff | `DependencyChange` (origin, registry, previousVersion), `normalisePypiName`, sanitiser | Yes | completed |
| m2-vuln-data | HTTP client, cache, diagnostics, `VulnerabilityReport` (`MAL-` groups), PEP 440 ordering, fetch fake, recorder | Yes | completed |

## Dependency Resolution Log

| Blocker | Resolution Type | Resolution Detail | Date |
| ------- | --------------- | ----------------- | ---- |
| Task 2: no sandbox route to npm/PyPI | external action | Recorder `--m3` written; maintainer to run `node scripts/record-fixtures.mjs --m3` | pending |

## Task Breakdown

### Task 1: Foundation — SPEC edits, DECISIONS, types, catalogue

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** None
**Priority:** High
**IssueID:** #37
**Blocker:** None

**Description:** SPEC.md wins, so its edits land first. Then add the M3 types and diagnostic catalogue rows.

**Implementation Steps:**

1. SPEC.md: the five edits listed at the top of requirements.md (§4 npm row, §4 PyPI row, §5 `typosquat` and `provenance-regression` rows, §11 layout, §4 note on maintainer-time list hosts). `.specops/steering/structure.md`: `trust/` and `sources/registry/` no longer "planned".
2. DECISIONS.md: new "M3 trust checks" section with the verified-endpoints table (design), D1, D3, D4, D5, D7, D8, D10, and "no new dependency".
3. `src/types.ts`: design → Types; `src/sources/registry/facts.ts`: the internal facts contract (design → Types) shared by Tasks 4–10. `src/sources/diagnostics.ts`: the ten catalogue rows and new causes; `src/sources/cache.ts`: six cache sources, 24 h TTL.
4. Tests first: `test/sources/diagnostics.test.ts` extended so every new code accepts only its allowed causes.

**Acceptance Criteria:**

- [x] SPEC.md and DECISIONS.md updated before any `src/trust` or `src/sources/registry` code
- [x] Catalogue rows enforced by tests
- [x] `npm run typecheck` passes with the new types

**Files to Modify:** `SPEC.md`, `DECISIONS.md`, `.specops/steering/structure.md`, `src/types.ts`, `src/sources/registry/facts.ts`, `src/sources/diagnostics.ts`, `src/sources/cache.ts`, `test/sources/diagnostics.test.ts`

**Tests Required:** catalogue cause enforcement for each new code.

### Task 2: Live verification probe and recorded fixtures (maintainer run)

**Status:** Blocked
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #38
**Blocker:** The agent sandbox has no route to the registries; the maintainer runs the recorder.

**Description:** Verify the facts marked **probe** in design.md and record real responses.

**Implementation Steps:**

1. Extend `scripts/record-fixtures.mjs` (opt-in `--m3`) to record, byte-for-byte with status and content type in a sidecar `.meta.json`:
   - npm packument: `left-pad` (deprecated, no attestations), `sigstore` (attestations on recent versions), a package with `preinstall`/`install`/`postinstall` (e.g. `esbuild`, if under 20 MiB; else its version manifest), a scoped package via `@scope%2fname`, a known unpublished package;
   - npm per-version: `sigstore/5.0.2`, `left-pad/1.3.0`, a missing version (404);
   - npm 404: `this-package-does-not-exist-zz9q`; abbreviated packument for `left-pad` (to confirm the field list);
   - downloads: `left-pad`, `@sigstore/core`, the 404 name;
   - PyPI: `requests` project and `requests/<latest>/json`, `Requests` (redirect status recorded, not followed), the 404 name, a missing version;
   - integrity: one file with provenance (a PyPI project published with attestations, e.g. `sigstore`) and one without (404);
   - popular sources: first page of ecosyste.ms (paging headers, `downloads` field, page size limit) and the hugovk JSON head.
2. Maintainer runs `node scripts/record-fixtures.mjs --m3`; fixtures and `SOURCES.md` rows (SHA-256) committed; `test/fixtures-integrity.test.ts` covers them.
3. Update design.md "Verified endpoints" and DECISIONS.md with the probe results; set the D5 not-found signatures from the recorded 404 bodies (an endpoint whose 404 is not a single-key JSON object gets `null`: it can never produce not-found, and the maintainer is asked). Replace the synthetic fixtures' 404 bodies with the recorded ones in the Task 3–6 tests. If a probe contradicts the design (e.g. abbreviated has `time`, ecosyste.ms cannot page to 5 000), stop and revise the spec with the maintainer.

**Acceptance Criteria:**

- [ ] M3-AC8.2 recorded fixtures present, hashed, integrity-tested
- [ ] Every **probe** row confirmed or the spec revised
- [ ] Only public package names, versions and file names sent

**Files to Modify:** `scripts/record-fixtures.mjs`, `test/fixtures/sources/<date>/…`, `test/fixtures/SOURCES.md`, `.specops/m3-trust-checks/design.md`, `DECISIONS.md`

**Tests Required:** fixture integrity (existing test, new rows).

### Task 3: HTTP client — registry hosts and clean 404

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #39
**Blocker:** None

**Implementation Steps:**

1. Tests first (`test/sources/http.test.ts`): `getJsonOrNotFound` returns `notFound` only for a hop-0 404 with `application/json` and a body that is exactly the signature object (D5); `http-404` for an extra key, another value, a non-JSON type, HTML, empty body, body > 4 KiB, a `null` signature; returns `http-404` for a 404 after an allowlisted redirect, a 404 with a non-matching or oversized body; returns the usual causes for 5xx, 429 (after retries), 403, timeout, network, refused redirect, size cap, content type, JSON, schema, circuit, deadline. Requests carry only the fixed headers and no query.
2. `ALLOWED_HOSTS` += `registry.npmjs.org`, `api.npmjs.org`, `pypi.org`; `NotFoundSignature` and `getJsonOrNotFound` in `http.ts` (attempt result gains `hop` and the ≤ 4 KiB 404 body). Tests use a test-local signature; the real constants come in Task 4.

**Acceptance Criteria:**

- [x] M3-AC1.1, M3-AC1.2, M3-AC1.3, M3-AC1.4 (client half)
- [x] M2 HTTP tests still pass unchanged

**Files to Modify:** `src/sources/http.ts`, `test/sources/http.test.ts`

**Tests Required:** one test per AC1.4 failure mode asserting no `notFound`.

### Task 4: Registry schemas, projections and cache

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #40
**Blocker:** None

**Implementation Steps:**

1. Tests first (`test/sources/registry/schemas.test.ts`): recorded fixtures validate; hostile bodies (wrong types, prototype keys, overlong strings, name mismatch) are rejected or bounded per D12 and AC2.6; projections are deterministic and hold only `name`, `created` and the needed versions (a 3 000-version packument projects to the 2 requested); projection schema accepts every projection and rejects tampered ones; synthetic fixtures in `test/fixtures/registry-synthetic/` until Task 2's recordings land.
2. `src/sources/registry/schemas.ts`: packument top level, version object, downloads, PyPI project/release/file, integrity 200, the D5 not-found signatures, projection schemas.
3. Cache: projection written and revalidated (D10); poisoned-cache tests (AC1.5, AC1.6).

**Acceptance Criteria:**

- [x] M3-AC1.5, M3-AC1.6, M3-AC2.6
- [x] Every cache hit revalidated; no cached form can express not-found

**Files to Modify:** `src/sources/registry/schemas.ts`, `src/sources/cache.ts`, `test/sources/registry/schemas.test.ts`, `test/sources/cache.test.ts`

**Tests Required:** schema, projection and poisoned-cache tests.

### Task 5: npm source

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 3, Task 4
**Priority:** High
**IssueID:** #41
**Blocker:** None

**Implementation Steps:**

1. Tests first (`test/sources/registry/npm.test.ts`) on the fake fetch with recorded and hostile bodies: scoped encoding; found/notFound/failure; too-large fallback to version manifests (AC2.2); missing-version confirmation (AC2.3) including unpublished; time extraction (AC2.4); downloads only for added, non-allow-scoped (AC2.5); dedupe (AC1.7).
2. `src/sources/registry/npm.ts`: `fetchNpm(key, needs, http, cache)` → facts or typed failure.

**Acceptance Criteria:**

- [x] M3-AC2.1 – M3-AC2.5, M3-AC2.7, M3-AC1.7 (npm)

**Files to Modify:** `src/sources/registry/npm.ts`, `test/sources/registry/npm.test.ts`, `test/fixtures/registry-synthetic/npm/*`

**Tests Required:** as listed.

### Task 6: PyPI source

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 3, Task 4
**Priority:** High
**IssueID:** #42
**Blocker:** None

**Implementation Steps:**

1. Tests first (`test/sources/registry/pypi.test.ts`): normalised name in the URL; `info.name` check; first-publish and version times from `releases` (empty releases ignored); `releases` absent → release fallback (AC3.3); missing-version confirmation with PEP 440 matching (AC3.4); provenance: previous stops at first 200, new needs all clean 404s, > 20 files → `limit`, 403/5xx → unknown (AC3.5).
2. `src/sources/registry/pypi.ts`.

**Acceptance Criteria:**

- [x] M3-AC3.1 – M3-AC3.5, M3-AC1.7 (PyPI)

**Files to Modify:** `src/sources/registry/pypi.ts`, `test/sources/registry/pypi.test.ts`, `test/fixtures/registry-synthetic/pypi/*`

**Tests Required:** as listed.

### Task 7: Popular lists and `update-popular`

**Status:** Blocked
**Estimated Effort:** M
**Dependencies:** Task 1, Task 2
**Priority:** Medium
**IssueID:** #43
**Blocker:** Step (b): the maintainer runs `npm run update-popular`; steps (a) script and offline tests done

**Implementation Steps:**

1. Tests first (`test/trust/popular.test.ts`, `test/popular-data.test.ts`): schema accepts the committed files and rejects duplicates, non-normalised names, unsorted lists, < 1 000 or > 5 000 entries; invalid list → `popular-list-invalid` and `typosquat` unknown (AC6.2); data-file SHA-256 equals DECISIONS.md (AC6.7); `buildPopular` offline on small recorded samples with a fake fetch (`test/trust/update-popular.test.ts`, AC6.6). Typosquat unit tests use `test/fixtures/popular/` lists, not the real data.
2. Order matters so the build never imports a missing file: (a) `scripts/update-popular.ts` (AC6.6) with its offline test, `fetch` allowed for it in `eslint.config.mjs`, `package.json` script; (b) the maintainer runs it and the two data files, SHA-256, sources, retrieval dates and licences land in DECISIONS.md; (c) only then `src/trust/popular.ts` (schema, memoised load via static JSON import) and `rollup.config.mjs`/`tsconfig.json` changes. No placeholder data is committed.

**Acceptance Criteria:**

- [ ] M3-AC6.1, M3-AC6.2, M3-AC6.6, M3-AC6.7, M3-AC6.8

**Files to Modify:** `src/trust/popular.ts`, `data/popular-npm.json`, `data/popular-pypi.json`, `scripts/update-popular.ts`, `eslint.config.mjs`, `rollup.config.mjs`, `tsconfig.json`, `package.json`, `DECISIONS.md`, `test/trust/popular.test.ts`, `test/popular-data.test.ts`, `test/trust/update-popular.test.ts`, `test/fixtures/popular/*`

**Tests Required:** as listed.

### Task 8: Distance, typosquat and did-you-mean

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 7
**Priority:** High
**IssueID:** #44
**Blocker:** None

**Implementation Steps:**

1. Tests first (`test/trust/distance.test.ts`, `test/trust/typosquat.test.ts`): distance pairs and limits (AC6.3); typosquat flag/pass/skip, ordering, popular-list exclusion, npm 1 % rule with known and unknown downloads, PyPI no download rule, scoped names, private-source still checked (AC4.3, AC6.4); suggestions incl. `reqeusts` → `requests` (AC6.5); perf (AC6.9).
2. `src/trust/distance.ts`, `src/trust/typosquat.ts` (also exports `suggest`).

**Acceptance Criteria:**

- [x] M3-AC5.3, M3-AC6.3, M3-AC6.4, M3-AC6.5, M3-AC6.9, M3-AC4.3 (typosquat half)

**Files to Modify:** `src/trust/distance.ts`, `src/trust/typosquat.ts`, `test/trust/distance.test.ts`, `test/trust/typosquat.test.ts`

**Tests Required:** as listed.

### Task 9: The other eight rules

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 1, Task 8 (`notFound` uses `suggest`)
**Priority:** High
**IssueID:** #45
**Blocker:** None

**Implementation Steps:**

1. Tests first, one file per rule under `test/trust/`, fixed clock, every status: `notFound` (AC5.1, AC5.12), `malicious` (AC5.2, identity matching), `age` (AC5.4, AC5.6), `freshVersion` (AC5.5, AC5.6), `provenance` (AC5.7, AC5.8), `installScripts` (AC5.9), `adoption` (AC5.10, AC5.14), `deprecated` (AC5.11); options validation (AC5.13, AC5.14).
2. One pure function per rule in `src/trust/`.

**Acceptance Criteria:**

- [x] M3-AC5.1, M3-AC5.2, M3-AC5.4 – M3-AC5.14, M3-AC3.6

**Files to Modify:** `src/trust/{notFound,malicious,age,freshVersion,provenance,installScripts,adoption,deprecated}.ts`, `test/trust/*.test.ts`

**Tests Required:** as listed.

### Task 10: Orchestration, logging and `main.ts`

**Status:** Blocked
**Estimated Effort:** M
**Dependencies:** Task 5, Task 6, Task 8, Task 9
**Priority:** High
**IssueID:** #46
**Blocker:** `main.ts` wiring needs the bundled data files (Task 7 step b); `fetchRegistryFacts`, `evaluateTrust`, `logTrust` and their tests done

**Implementation Steps:**

1. Tests first (`test/trust/index.test.ts`, `test/trust/log.test.ts`, `test/main.test.ts`): private partition and no requests for those names (AC4.1, AC4.2, AC4.4); cap (AC1.8); deadline (AC1.9); no requests when nothing needs them (AC1.10); report shape and order (AC7.1, AC7.2); M2 and M3 run concurrently and outputs stay `allow` (AC7.3); log format, cap, sanitising, no script text (AC7.4); internal catches in both functions (AC7.5); `change` identity kept (AC7.6).
2. `src/trust/index.ts` (`fetchRegistryFacts`, `evaluateTrust`, each catching internally), `src/trust/log.ts`, `src/main.ts` (`RunDeps.trust`).

**Acceptance Criteria:**

- [ ] M3-AC1.8 – M3-AC1.10, M3-AC4.1, M3-AC4.2, M3-AC4.4, M3-AC7.1 – M3-AC7.6

**Files to Modify:** `src/trust/index.ts`, `src/trust/log.ts`, `src/main.ts`, `test/trust/index.test.ts`, `test/trust/log.test.ts`, `test/main.test.ts`

**Tests Required:** as listed.

### Task 11: Hostile registry fixtures

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 10
**Priority:** High
**IssueID:** #47
**Blocker:** None

**Implementation Steps:**

1. `test/hostile/registry/` bodies (the over-20 MiB packument generated in the test as a stream, not committed) and `test/hostile.test.ts` (or `test/trust/hostile.test.ts`) cases for the full AC8.1 list, end to end through `fetchRegistryFacts` + `evaluateTrust`, asserting typed `unknown`, no `not-found` on failures, and sanitised log lines.

**Acceptance Criteria:**

- [x] M3-AC8.1

**Files to Modify:** `test/hostile/registry/*`, `test/trust/hostile.test.ts`

**Tests Required:** as listed.

### Task 12: Dist smoke and live tests

**Status:** Blocked
**Estimated Effort:** S
**Dependencies:** Task 10, Task 2
**Priority:** Medium
**IssueID:** #48
**Blocker:** Needs Task 2 recordings and `main.ts` wiring

**Implementation Steps:**

1. `scripts/smoke-fetch-stub.mjs`: route the three registry hosts to the recorded fixtures; allowlist matches `ALLOWED_HOSTS`. `scripts/smoke-dist.mjs`: an M3 scenario (existing npm package, not-found npm package, PyPI package) asserting the trust group in the log and only allowlisted hosts (AC8.4).
2. `test/live/registry.live.test.ts`: one call per new host plus a clean 404 per registry (AC8.5).

**Acceptance Criteria:**

- [ ] M3-AC8.4, M3-AC8.5

**Files to Modify:** `scripts/smoke-fetch-stub.mjs`, `scripts/smoke-dist.mjs`, `test/live/registry.live.test.ts`

**Tests Required:** as listed.

### Task 13: Coverage gate and spec coverage

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 10
**Priority:** Medium
**IssueID:** #49
**Blocker:** None

**Implementation Steps:**

1. `vitest.config.ts`: `'src/trust/**': GATE` (AC8.3).
2. `test/spec-coverage.test.ts`: M3 block, > 50 criteria, every id in a test title (AC8.6).

**Acceptance Criteria:**

- [x] M3-AC8.3, M3-AC8.6

**Files to Modify:** `vitest.config.ts`, `test/spec-coverage.test.ts`

**Tests Required:** as listed.

### Task 14: README and documentation

**Status:** In Progress
**Estimated Effort:** S
**Dependencies:** Task 10
**Priority:** Medium
**IssueID:** #50
**Blocker:** None

**Implementation Steps:**

1. README.md:
   - status line: M1, M2 and M3 built; what the action does today (lockfile diff, vulnerability data, trust checks, logged only; no blocking or comment until M4/M5);
   - "designed to catch" list without "_(Planned for M3.)_";
   - egress table: `registry.npmjs.org` (package names, versions), `api.npmjs.org` (package names), `pypi.org` (package names, versions, file names from PyPI's own response);
   - the private-package rule (never sent to npm/PyPI; still sent to OSV) and that those packages are reported as "could not verify";
   - popular-list hosts contacted only by a maintainer;
   - the provenance caveat (where it was built, not that it is safe).
2. `test/readme-egress.test.ts`: host list, private-package sentence, provenance caveat (AC8.7).
3. `implementation.md` → `## Documentation Review` (AC8.8): README.md, CLAUDE.md, SPEC.md, DECISIONS.md, docs/ (flagged: `docs/threat-model.md` arrives in M6; note D7 for it).

**Acceptance Criteria:**

- [ ] M3-AC8.7, M3-AC8.8
- [ ] `test/spec-docs.test.ts` passes once the spec is completed

**Files to Modify:** `README.md`, `test/readme-egress.test.ts`, `.specops/m3-trust-checks/implementation.md`

**Tests Required:** README tests.

## Criteria → task map

| Criteria | Task |
| --- | --- |
| M3-AC1.1 – AC1.4 | 3 |
| M3-AC1.5, AC1.6 | 4 |
| M3-AC1.7 | 5, 6 |
| M3-AC1.8 – AC1.10 | 10 |
| M3-AC2.1 – AC2.5, AC2.7 | 5 |
| M3-AC2.6 | 4 |
| M3-AC3.1 – AC3.5 | 6 |
| M3-AC3.6 | 9 |
| M3-AC4.1, AC4.2, AC4.4 | 10 |
| M3-AC4.3 | 8, 10 |
| M3-AC5.1, AC5.2, AC5.4 – AC5.14 | 9 |
| M3-AC5.3, AC6.3 – AC6.5, AC6.9 | 8 |
| M3-AC6.1, AC6.2, AC6.6 – AC6.8 | 7 |
| M3-AC7.1 – AC7.6 | 10 |
| M3-AC8.1 | 11 |
| M3-AC8.2 | 2 |
| M3-AC8.3, AC8.6 | 13 |
| M3-AC8.4, AC8.5 | 12 |
| M3-AC8.7, AC8.8 | 14 |
