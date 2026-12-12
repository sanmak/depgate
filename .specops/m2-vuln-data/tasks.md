# Implementation Tasks: M2 — Vulnerability data

Revision 3 (iteration 2 passed; its moderate findings folded in).

Tests come first for the HTTP client, schemas, alias join, fix selection and cache: write the failing test from fixtures, then implement until it passes. Each test title starts with the `M2-AC` id it covers (`it('M2-AC1.3 …')`), and `test/spec-coverage.test.ts` enforces this. Work happens on one branch (`feat/m2-vuln-data`) and lands as one PR.

## Spec-Level Dependencies

| Dependent Spec | Reason | Required | Status |
| --- | --- | --- | --- |
| m1-lockfile-diff | `LockfileDiffResult` input, sanitiser, log conventions | Yes | completed |

## Dependency Resolution Log

| Blocker | Resolution Type | Resolution Detail | Date |
| ------- | --------------- | ----------------- | ---- |
| —       | —               | —                 | —    |

## Task Breakdown

### Task 1: Foundation — SPEC edits, dependency, types, egress lint bans, no-network guard

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** None
**Priority:** High
**IssueID:** #21
**Blocker:** None

**Description:** SPEC.md wins, so its edits land first. Then install `zod`, add the M2 types, enforce the egress boundary in ESLint, block real network in unit tests, and record the verified endpoints.

**Implementation Steps:**

1. SPEC.md: §4 fix sentence (D7), §4 EPSS row (≤ 100 CVEs and ≤ 2 000 characters), §11 layout, and §11 "recorded fixtures served by an injected `fetch`". Also update `.specops/steering/structure.md`. DECISIONS.md gets an "M2 vulnerability data" section covering:
   - the verified endpoints table (design → Verified endpoints), with the date and links;
   - the lodash fix numbers;
   - the decisions: memory-only cache; `@actions/cache` rejected; msw rejected (or kept, if the maintainer says so at approval); CVSS v3-first.
2. `npm install --ignore-scripts zod@^4.6.7`. Run `npm audit`, then re-check the cooldown date.
3. Tests first in `test/lint-bans.test.ts`. Each of these must fail lint in `src/x.ts`:
   - the globals `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource`;
   - `globalThis.fetch(…)`;
   - static and literal dynamic imports of `node:http`, `node:https`, `node:http2`, `node:net`, `node:tls`, `node:dgram`, `node:dns`, `undici` and `@actions/http-client`, with and without the `node:` prefix;
   - importing `./transport.js` from `src/sources/osv.ts`.

   Controls: `fetch` passes in `src/sources/transport.ts`, the transport import passes in `src/sources/http.ts`, and `node:https` still fails in both.
4. `eslint.config.mjs`: extend the shared `RESTRICTED_PATHS` and the dynamic-import selector; add `no-restricted-globals` with an override for `transport.ts`; add the `globalThis.fetch` selector; add the transport import pattern. Override for `test/**`: `node:http` and `node:zlib` are allowed in the loopback test.
5. `src/types.ts`: the additive M2 types (design → Types). `src/sources/diagnostics.ts`: constructors that enforce the catalogue's allowed causes and cap subjects at 50 and messages at 200 characters.
6. `test/support/no-network.ts` registered in `vitest.config.ts` `setupFiles`; it replaces the global `fetch` with a function that throws.

**Acceptance Criteria:**

- [x] M2-AC1.1 egress bans fire everywhere except their allowed files (lint-bans test)
- [x] M2-AC7.1 (unit half) global `fetch` throws in tests
- [x] Catalogue causes enforced (`test/sources/diagnostics.test.ts`)
- [x] SPEC.md edits and DECISIONS.md entries in place before any `src/sources` code

**Files to Modify:** `SPEC.md`, `.specops/steering/structure.md`, `DECISIONS.md`, `package.json`, `package-lock.json`, `eslint.config.mjs`, `vitest.config.ts`, `src/types.ts`, `src/sources/diagnostics.ts`, `test/support/no-network.ts`, `test/lint-bans.test.ts`, `test/sources/diagnostics.test.ts`

**Tests Required:**

- [x] `test/lint-bans.test.ts` additions, `test/sources/diagnostics.test.ts`

---

### Task 2: Recorded real-world fixtures

**Status:** Blocked
**Estimated Effort:** S
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #22
**Blocker:** Needs network access to the three M2 hosts. The agent's sandbox classifier blocks direct calls, so the maintainer runs the script (or grants a permission rule). Tasks 3–8 do not wait for it; Tasks 9–11 do.

**Description:** `scripts/record-fixtures.mjs` writes responses under `test/fixtures/sources/`, with dated names such as `osv/querybatch-lodash-4.17.15.2026-12-12.json`, and prints SHA-256 lines.

**Implementation Steps:**

1. Tests first: add the expected `SOURCES.md` rows' file names to `test/fixtures-integrity.test.ts`, so it fails until the files exist and match.
2. The script sends only public triples, ids and CVEs, with the fixed headers. It writes the decoded body bytes and never overwrites a file without `--force`.
3. Record:
   - the querybatch for `lodash@4.17.15` (npm) and its five records;
   - the querybatch for `requests@2.19.0` (PyPI) and its records, for the PYSEC+GHSA join;
   - one `MAL-` npm record (chosen from OSV and named in SOURCES.md);
   - the KEV feed;
   - EPSS for the lodash CVEs;
   - the querybatch and records for `lodash@4.17.23` (dist smoke path).
4. Add a "Recorded API responses" table to `test/fixtures/SOURCES.md`, with file, URL, method and body summary, date and SHA-256.

**Acceptance Criteria:**

- [ ] M2-AC7.3 fixtures recorded and listed with hashes; integrity test green

**Files to Modify:** `scripts/record-fixtures.mjs`, `test/fixtures/sources/**`, `test/fixtures/SOURCES.md`, `test/fixtures-integrity.test.ts`, `eslint.config.mjs` (script globals)

**Tests Required:**

- [ ] Integrity test rows for every recorded file

---

### Task 3: Schemas

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1 (synthetic and hostile cases); real-fixture cases are added when Task 2 lands
**Priority:** High
**IssueID:** #23
**Blocker:** None

**Description:** `src/sources/schemas.ts` per design D2, tests first.

**Implementation Steps:**

1. Tests first, using hostile JSON in `test/hostile/sources/` and synthetic valid samples written from the documented shapes (design → Verified endpoints): wrong types, a two-key event, missing `id`, a hostile alias (bidi, `::`), EPSS `"1.5"`, a KEV count mismatch, `__proto__` keys, and a 100 000-deep array that returns `schema` without throwing. Once Task 2 lands: every recorded fixture validates.
2. Implement the schemas and export the per-item schemas.

**Acceptance Criteria:**

- [x] M2-AC1.8 schema failures are typed and never partial
- [x] M2-AC4.3 per-item schemas exported for cache validation
- [x] M2-AC7.4 schema rows of the hostile table

**Files to Modify:** `src/sources/schemas.ts`, `test/sources/schemas.test.ts`, `test/hostile/sources/*.json`

**Tests Required:**

- [x] `test/sources/schemas.test.ts`

---

### Task 4: Transport and HTTP client

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 3
**Priority:** High
**IssueID:** #24
**Blocker:** The loopback test needs local port binding. CI has it; locally it needs `sandbox.network.allowLocalBinding: true` or a run outside the sandbox. The test is never skipped.

**Description:** `src/sources/transport.ts` and `src/sources/http.ts` per design D1, tests first with the fake fetch and generated hostile bodies.

**Implementation Steps:**

1. `test/support/fake-fetch.ts`: router, request recorder, an error for unrouted requests, and the `afterEach` egress assertions (D9).
2. Tests first: M2-AC1.2–M2-AC1.11 (cases in design → Testing Strategy), plus `transport.loopback.test.ts` (gzip bomb, gzip JSON).
3. Implement `send`, `createHttpClient`, `ALLOWED_HOSTS`, the semaphore, manual redirects, the streamed cap, retries, the breaker, deadline linkage and debug logging.

**Acceptance Criteria:**

- [x] M2-AC1.2 – M2-AC1.11
- [x] M2-AC7.4 HTTP and loopback rows of the hostile table

**Files to Modify:** `src/sources/transport.ts`, `src/sources/http.ts`, `test/support/fake-fetch.ts`, `test/sources/http.test.ts`, `test/sources/transport.loopback.test.ts`

**Tests Required:**

- [x] `test/sources/http.test.ts`, `test/sources/transport.loopback.test.ts`

---

### Task 5: Cache layer

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 3
**Priority:** High
**IssueID:** #25
**Blocker:** None

**Description:** `src/sources/cache.ts` per design D3 (memory store only), tests first.

**Implementation Steps:**

1. Tests first, through a hostile `CacheStore`: M2-AC4.1–M2-AC4.3, M2-AC4.5 and M2-AC4.6. Cases: poisoned entries (schema-invalid, wrong key, future, stale); key format; TTL per source; failures and partial results never written; memory de-duplication; a static check that `src/sources/**` never imports `node:fs`.
2. Implement `Cache`, `MemoryStore` and key derivation.

**Acceptance Criteria:**

- [x] M2-AC4.1 – M2-AC4.3, M2-AC4.5, M2-AC4.6 (M2-AC4.4 lands with Task 9)
- [x] M2-AC7.4 cache row of the hostile table

**Files to Modify:** `src/sources/cache.ts`, `test/sources/cache.test.ts`

**Tests Required:**

- [x] `test/sources/cache.test.ts`

---

### Task 6: Version ordering (SemVer, PEP 440)

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #26
**Blocker:** None

**Description:** `src/sources/versions/{semver,pep440}.ts` per design D8, tests first.

**Implementation Steps:**

1. Tests first:
   - the M2-AC5.3 orderings, including local < post;
   - the normalisation forms;
   - invalid versions: `1.0.0.0-x` and `v1.0.0` for npm, `1.0-foo` for PyPI, the empty string, and 1 025 characters.
2. Implement the parsers and comparators.

**Acceptance Criteria:**

- [x] M2-AC5.3

**Files to Modify:** `src/sources/versions/semver.ts`, `src/sources/versions/pep440.ts`, `test/sources/versions.test.ts`

**Tests Required:**

- [x] `test/sources/versions.test.ts`

---

### Task 7: Fix selection

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 6
**Priority:** High
**IssueID:** #27
**Blocker:** None

**Description:** `src/sources/versions/range.ts` per design D7, tests first.

**Implementation Steps:**

1. Tests first:
   - unsorted events, multiple ranges, and re-introduced ranges;
   - an interval closed by `last_affected` or `limit`, or open-ended, gives null;
   - a version affected only through `versions[]` gives null;
   - a candidate that is itself affected moves on to the next candidate;
   - GIT ranges are ignored;
   - pre-release current and fixed values, for npm and PyPI;
   - an unorderable version gives null plus a diagnostic;
   - `fixAll` across groups, and null with an ids-only group.
2. Implement `isAffected`, `perAdvisoryFix` and `fixAll`.

**Acceptance Criteria:**

- [x] M2-AC5.1, M2-AC5.2, M2-AC5.4

**Files to Modify:** `src/sources/versions/range.ts`, `test/sources/fix.test.ts`

**Tests Required:**

- [x] `test/sources/fix.test.ts`

---

### Task 8: CVSS scoring

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #28
**Blocker:** None

**Description:** `src/sources/cvss.ts` and `cvss4-table.ts` per design D6, tests first.

**Implementation Steps:**

1. Verify the `FIRSTdotorg/cvss-v4-calculator` licence. Record the source, commit and licence in DECISIONS.md, and add the attribution so it appears in `dist/licenses.txt`.
2. Tests first:
   - FIRST example vectors for v2, v3.0, v3.1 and v4.0, plus the lodash vectors;
   - malformed vectors: unknown metric, duplicate metric, missing base metric, wrong prefix, lowercase;
   - the per-list preference v3 → v4 → v2, with fall-through when a vector is unparseable.
3. Implement.

**Acceptance Criteria:**

- [x] M2-AC3.2 (vector scoring and per-list preference), M2-AC3.3 (unparseable vectors)

**Files to Modify:** `src/sources/cvss.ts`, `src/sources/cvss4-table.ts`, `test/sources/cvss.test.ts`, `DECISIONS.md`

**Tests Required:**

- [x] `test/sources/cvss.test.ts`

---

### Task 9: OSV source

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 2, Task 4, Task 5
**Priority:** High
**IssueID:** #29
**Blocker:** None

**Description:** `src/sources/osv.ts` per design D4, tests first with the fake fetch.

**Implementation Steps:**

1. Tests first (source side, against `OsvResult`, design D11): M2-AC2.1–M2-AC2.4, M2-AC2.5 (fetch once, invalid id not fetched), M2-AC2.6, M2-AC2.9, M2-AC2.10 (matching) and M2-AC4.4.
2. Implement `queryBatch` (chunks and pagination), `fetchRecords`, affected-entry matching and per-query completeness.

**Acceptance Criteria:**

- [x] M2-AC2.1 – M2-AC2.6, M2-AC2.9, M2-AC2.10 (source side), M2-AC4.4

**Files to Modify:** `src/sources/osv.ts`, `test/sources/osv.test.ts`

**Tests Required:**

- [x] `test/sources/osv.test.ts`

---

### Task 10: KEV and EPSS sources

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 2, Task 4, Task 5
**Priority:** High
**IssueID:** #30
**Blocker:** None

**Description:** `src/sources/kev.ts` and `src/sources/epss.ts`, tests first.

**Implementation Steps:**

1. Tests first:
   - 101 CVEs are sent in 2 batches;
   - long CVE ids are split at 2 000 characters;
   - when `total` exceeds the rows, only the missing CVEs become `unknown`;
   - a failed batch makes all of its CVEs `unknown`;
   - KEV is fetched once, and only when a CVE exists.
2. Implement.

**Acceptance Criteria:**

- [x] M2-AC3.4, M2-AC3.5 (source side)

**Files to Modify:** `src/sources/kev.ts`, `src/sources/epss.ts`, `test/sources/kev.test.ts`, `test/sources/epss.test.ts`

**Tests Required:**

- [x] `test/sources/kev.test.ts`, `test/sources/epss.test.ts`

---

### Task 11: Alias join and lookup orchestration

**Status:** Blocked
**Estimated Effort:** M
**Dependencies:** Task 7, Task 8, Task 9, Task 10
**Priority:** High
**IssueID:** #31
**Blocker:** Join and lookup implemented with synthetic tests; the recorded-fixture checks (M2-AC5.5 lodash, M2-AC3.1 requests join) wait for Task 2.

**Description:** `src/sources/join.ts` and `src/sources/lookup.ts` per design D5 and D4, tests first.

**Implementation Steps:**

1. Tests first:
   - M2-AC2.5, M2-AC2.7, M2-AC2.8, M2-AC2.10, M2-AC2.11 group side: ids-only groups, MAL on ids-only groups, `status` and completeness;
   - M2-AC3.1: PYSEC+GHSA from the recorded `requests` fixtures;
   - group-level CVSS (v3-first) and `severityLabel` (M2-AC3.2, M2-AC3.3);
   - ids-only groups force KEV/EPSS to `unknown` (M2-AC3.4, M2-AC3.5);
   - M2-AC3.6 via the egress recorder;
   - M2-AC5.5: lodash from the recorded fixtures;
   - M2-AC6.1;
   - M2-AC6.2: all requests fail, the breaker bounds the attempts;
   - M2-AC6.3: the deadline, with fake timers;
   - M2-AC6.6: an injected throw.
2. Implement `groupAdvisories` and `lookupVulnerabilities`.

**Acceptance Criteria:**

- [ ] M2-AC2.7, M2-AC2.8, M2-AC2.11 and the group side of M2-AC2.5, M2-AC2.10
- [ ] M2-AC3.1, M2-AC3.2 (group level), M2-AC3.3 (label), M2-AC3.4, M2-AC3.5 (join side), M2-AC3.6, M2-AC5.5, M2-AC6.1, M2-AC6.2, M2-AC6.3, M2-AC6.6

**Files to Modify:** `src/sources/join.ts`, `src/sources/lookup.ts`, `test/sources/join.test.ts`, `test/sources/lookup.test.ts`, `test/sources/egress.test.ts`

**Tests Required:**

- [ ] Listed test files

---

### Task 12: Wiring and logging

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 11
**Priority:** High
**IssueID:** #32
**Blocker:** None

**Description:** Call M2 from `main.ts` and log per M2-AC6.4.

**Implementation Steps:**

1. Tests first in `test/main.test.ts`:
   - the M2 log group appears;
   - a hostile advisory summary (bidi, CR/LF, `::set-output`, `##[group]`, `@org/team`, `#123`) never appears in the logs;
   - ids and versions are sanitised;
   - outputs are still `allow`/0/0;
   - no request is made when nothing changed.
2. `src/sources/log.ts`, `src/main.ts`.

**Acceptance Criteria:**

- [x] M2-AC2.4 (end to end), M2-AC6.4, M2-AC6.5
- [x] M2-AC7.4 advisory-text row of the hostile table

**Files to Modify:** `src/main.ts`, `src/sources/log.ts`, `test/main.test.ts`

**Tests Required:**

- [x] `test/main.test.ts` additions

---

### Task 13: Live tests and dist smoke path

**Status:** Blocked
**Estimated Effort:** S
**Dependencies:** Task 12
**Priority:** Medium
**IssueID:** #33
**Blocker:** Stub, smoke assertions, live suite and tooling test are written; the smoke M2 checks need the Task 2 recordings, and `npm run test:live` needs the maintainer. Running `npm run test:live` needs network access (maintainer, as in Task 2).

**Description:** The opt-in live suite, and the bundled M2 path against a fetch stub.

**Implementation Steps:**

1. Tests first: `test/tooling.test.ts` configuration checks for M2-AC7.1 (live half), M2-AC7.5 and M2-AC7.6; add the M2 assertions to `scripts/smoke-dist.mjs` (the expected log lines, and that the stub saw only allowlisted hosts) and watch them fail against the current bundle.
2. `scripts/smoke-fetch-stub.mjs`. `smoke-dist.mjs` runs `node --import ./scripts/smoke-fetch-stub.mjs dist/index.js`.
3. `vitest.live.config.ts`, `test/live/sources.live.test.ts` and `npm run test:live`; exclude `test/live/**` from `vitest.config.ts`.
4. Run `npm run bundle`, then check that `dist/licenses.txt` includes zod and the CVSS v4 attribution.

**Acceptance Criteria:**

- [ ] M2-AC7.1 (live half), M2-AC7.5

**Files to Modify:** `test/tooling.test.ts`, `vitest.live.config.ts`, `vitest.config.ts`, `package.json`, `test/live/sources.live.test.ts`, `scripts/smoke-fetch-stub.mjs`, `scripts/smoke-dist.mjs`, `eslint.config.mjs`, `dist/*`

**Tests Required:**

- [ ] Smoke assertions; live suite (opt-in)

---

### Task 14: README, coverage gate, spec coverage

**Status:** In Progress
**Estimated Effort:** S
**Dependencies:** Task 12
**Priority:** Medium
**IssueID:** #34
**Blocker:** None

**Description:** Bring the README up to date with M1 and M2 as shipped, and close the quality gates.

**Implementation Steps:**

1. Tests first:
   - `test/readme-egress.test.ts`: the hosts in the marker block equal `ALLOWED_HOSTS`, the status line no longer says M0, the lockfile list is present, and the "private package names" sentence is present;
   - `test/spec-coverage.test.ts`: read the M2 requirements and check `M2-AC` ids, requiring more than 50.
2. README:
   - status line: M1 and M2 shipped (lockfile diff and vulnerability data), no blocking yet;
   - the supported lockfiles;
   - a "Network access" section: hosts, the data sent to each, in-run caching with TTLs, and no telemetry.

   Nothing from M3–M7 is described as working.
3. `vitest.config.ts`: a `src/sources/**` threshold of 85 %.
4. Walk the M2-AC7.4 table and confirm each row has its test. Then run `npm run all` and paste the summary.

**Acceptance Criteria:**

- [ ] M2-AC7.2, M2-AC7.4 (all rows confirmed), M2-AC7.6, M2-AC7.7

**Files to Modify:** `README.md`, `test/readme-egress.test.ts`, `vitest.config.ts`, `test/spec-coverage.test.ts`

**Tests Required:**

- [ ] `test/readme-egress.test.ts`, the spec-coverage extension

## Execution order

1 → {2, 3, 6, 8} (2 runs in parallel and is maintainer-gated) → 3 → {4, 5}; 6 → 7 → {9, 10} (each also needs 2) → 11 → 12 → {13, 14} → Phase 4 evaluation.
