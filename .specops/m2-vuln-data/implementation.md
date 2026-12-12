# Implementation Journal: M2 — Vulnerability data

Spec: `m2-vuln-data` (feature) · Initiative: `depgate-v0.1` wave 2 · Branch: `feat/m2-vuln-data`

## Summary

Not started (spec in review).

## Phase 1 Context Summary

- Config: `.specops.json` loaded (`specsDir: .specops`, `reviewRequired: true`, `specReview.enabled: true`, `minApprovals: 1`, `allowSelfApproval: true`, `taskTracking: github`; evaluation defaults: enabled, minScore 7, maxIterations 2).
- Context recovery: none in progress. `m0-scaffold` and `m1-lockfile-diff` completed.
- Steering files: loaded 3 (`product.md`, `structure.md`, `tech.md`).
- Repo map: not available (not generated; code base read directly: `src/types.ts`, `src/main.ts`, `src/inputs.ts`, `src/report/sanitize.ts`, `src/lockfiles/names.ts`, `eslint.config.mjs`, `vitest.config.ts`, `scripts/smoke-dist.mjs`, `test/spec-coverage.test.ts`, `action.yml`, `README.md`).
- Memory: 14 decisions from 2 specs; 5 learnings (relevant: L-m1-lockfile-diff-1 "never assume a size cap bounds time" → 10 s total timeout covers body; L-m1-lockfile-diff-2 "ask how a PR-controlled field could hide a package" → AC2.1 queries every origin; L-m1-lockfile-diff-3 "byte-exact data dirs" → recorded fixtures under `test/fixtures/`, hash-checked); patterns: "verify tooling claims with a test" → lint-ban and README egress tests.
- Vertical: `backend` (GitHub Action, TypeScript).
- Affected files: see design.md → Files.
- Project state: brownfield.
- Depth: deep [computed: 14 tasks > 8; new dependencies; spans src, tests, scripts, docs].
- Scope assessment: 2 of 5 decomposition signals (estimated tasks > 8; independent criteria clusters: network/data vs scoring/fix). Decomposition suggested by the gate; maintainer default is one spec with ordered tasks. Possible split shown at approval: **M2a** (OSV path: Tasks 1–7, 9, 11 without KEV/EPSS/CVSS, 12–14) and **M2b** (enrichment: Tasks 8, 10 and their join). Not applied unless the maintainer asks.
- Endpoint verification: OSV docs, OSV schema, EPSS docs (`api.first.org/epss`), KEV catalog and schema read on 2026-12-12; live GETs (OSV records incl. `MAL-2022-1`, EPSS, KEV) via web fetch; live POSTs (querybatch, batch limit, error shapes, EPSS 100/101, KEV headers) via a maintainer-run probe, because the agent's sandbox classifier denied direct calls.
- Maintainer decisions during Phase 1: cache = store interface without `@actions/cache` (egress hosts outside §4, 43 transitive packages); live POST verification by maintainer-run probe.
- Revision 2 change to the cache decision (needs maintainer confirmation at approval): the optional file store / `cache-dir` input is dropped. Spec evaluation CC-1 showed other steps in a PR workflow run PR code and can write schema-valid, correctly keyed entries that `actions/cache` would persist under the PR ref; validation cannot catch a well-formed lie. M2 ships the validated cache layer with a memory store; M6 designs a persistent store with a trust boundary.
- Coherence check: pass. Numbers consistent across requirements and design: 10 s, 20 MiB, 2 retries, 8 concurrent, 1 000/batch, 100 CVEs & 2 000 chars, 6 h/24 h/24 h TTLs, 10 000 changes, 2 000 advisories, 10 pages, 3 redirect hops, 85 %.
- Code-grounded plan validation: existing paths verified (`src/types.ts`, `src/main.ts`, `src/inputs.ts`, `action.yml`, `eslint.config.mjs`, `vitest.config.ts`, `scripts/smoke-dist.mjs`, `test/lint-bans.test.ts`, `test/spec-coverage.test.ts`, `test/fixtures-integrity.test.ts`, `test/fixtures/SOURCES.md`, `README.md`). New paths marked new in design.md.
- Dependency introduction gate: 1 runtime dependency (`zod`) proposed in design.md → Dependency Decisions. `@actions/cache` rejected (maintainer). `msw` rejected in revision 2 (proposed; the injected native-`Response` fake covers the same paths and drops 49 dev packages; maintainer may overrule). Maintainer instruction: approving the spec approves these decisions.
- Dependency safety: zod 4.6.7 (0 deps, 61 days old); `npm audit` after install (Task 1). If msw is kept: pin 3.0.9 (3.0.10 inside cooldown) and check its 49 transitive packages.

## Decision Log

| #   | Decision | Reason | Task |
| --- | -------- | ------ | ---- |
| 1 | Transport has `platformFetch` + `send(fetchImpl, …)`; http.ts injects the fetch as a parameter | Keeps the `fetch` global ban mechanical (one file) while tests inject a fake | Task 4 |
| 2 | Cache stores the raw live item and revalidates with the same schema; EPSS envelope fetched with raw rows (`epssEnvelopeSchema`) | EPSS rows have a string→number transform; storing output would not revalidate | Task 5, 10 |
| 3 | CVSS v4 table converted from FIRST's reference JS; port cross-checked on 5 000 random vectors (0 mismatches) | Correctness of block thresholds; no dependency | Task 8 |
| 4 | Loopback test runs outside the local sandbox (EPERM on listen) | Sandbox has local binding off; CI binds fine; the test is never skipped | Task 4 |
| 5 | `MESSAGES` exported from lookup.ts and unit-tested | Every catalogue code needs a message ≤ 200 chars; also lifts function coverage | Task 13 |
| 7 | MAL sample batch also returned two GHSA ids the recorder did not fetch; kept as-is | Exercises the real ids-only path (`details: false`, typed diagnostic) on recorded data | Task 11 |
| 6 | Write tool turned `\u202e` escapes in test sources into raw characters; repo-wide escape pass, hygiene test caught it | Trojan Source hygiene (M1 test) | Task 11–13 |

## Deviations

| Planned | Actual | Reason |
| ------- | ------ | ------ |
| Tasks 9 and 10 depend on Task 2 (recorded fixtures) | Source-side tests use synthetic responses built from the verified shapes; recorded-fixture assertions (lodash 4.17.21 / 4.18.0, requests alias join, schema validation of every recording) land with Task 11 once Task 2 is done | Task 2 is maintainer-gated (sandbox blocks the agent's direct calls); work continued on everything that did not need real bytes |
| `src/lockfiles/names.ts` untouched by M2 | `osv.ts` imports `normalisePypiName` from it | Reuse M1's PEP 503 normaliser for affected-entry matching (M2-AC2.10) instead of duplicating it |

## Blockers Encountered

| Blocker | Resolution | Impact | Task |
| ------- | ---------- | ------ | ---- |
| Agent sandbox has no route to OSV, KEV, EPSS | Maintainer ran `scripts/record-fixtures.mjs` on 2026-12-12 | Tasks 2, 11, 13 waited; everything else proceeded on synthetic data | 2, 11, 13 |
| Sandbox denies writes to `dist/` and local port binding | `npm run bundle` and `npm run all` run outside the sandbox | None in CI | 4, 13, 14 |

## Session Log

- 2026-12-12: Phase 4. Implementation evaluation (Sonnet, fresh context) passed iteration 1 (7/8/8/8, personas pass); FD1-1, FD1-2, FD1-3, FD3-1 fixed with tests; requirements rev 4 (M2-AC1.10, M2-AC3.4 wording).
- 2026-12-12: Phase 1–2. Spec drafted, endpoints verified. Spec evaluation iteration 1 failed (6/5/6/7); revision 2 addresses every HIGH/MODERATE finding (cache trust boundary, fail-safe enrichment, invalid ids, PEP 440 ladder, `M2-` id prefix, loopback decoding proof, msw dropped, deadline + breaker, lint gaps, SPEC edits in Task 1).

## Phase 2 Completion Summary

- Requirements: 7 stories, 52 EARS criteria (`M2-AC1.1`–`M2-AC7.7`), source diagnostic catalogue with impact + allowed causes.
- Design: D1–D11. Key: single network call site (`transport.ts`) behind an allowlisting client (manual redirects, 10 s/attempt, 20 MiB decoded cap proven over loopback, retries, breaker, 120 s run deadline); zod schemas reused for cache validation; memory-only cache (file store dropped: PR-workflow poisoning); union-find alias join with fail-safe `unknown` enrichment; built CVSS (v2/v3/v4) and SemVer/PEP 440 ordering; per-advisory fix + `fixAll` (SPEC §4 edit).
- Tasks: 14, valid DAG; Task 2 (fixture recording) and live tests are maintainer-gated for network.
- Dependencies: `zod` ^4.6.7 (runtime). `@actions/cache` rejected (maintainer). `msw` rejected, proposed (maintainer may overrule).
- SPEC.md edits proposed (Task 1): §4 fix sentence, §4 EPSS row, §11 layout, §11 fixture harness.
- Spec evaluation: iteration 1 fail (6/5/6/7) → revision 2 → iteration 2 pass (7/7/7/8) → revision 3 folds in DC2-1, CT2-1, CT2-2, CT2-3, TC2-1, CC2-1, CC2-2.
- Issues: #21–#34 (Task n → #n+20), labels `P-high`/`P-medium`, `spec:m2-vuln-data`, `feat`.

## Phase 3 Completion Summary

- Tasks: 14/14 Completed (#21–#34). Commits `dc0a738`…`8270684` on `feat/m2-vuln-data`, all signed.
- Files: `src/sources/**` (transport, http, cache, schemas, diagnostics, osv, kev, epss, join, lookup, log, cvss, cvss4-table, versions/{semver,pep440,range}), `src/types.ts`, `src/main.ts`; tests under `test/sources/`, `test/support/`, `test/live/`, `test/hostile/sources/`; recordings in `test/fixtures/sources/2026-12-12/` (23 files, SHA-256 in SOURCES.md); `scripts/{record-fixtures,smoke-fetch-stub,smoke-dist}.mjs`; `eslint.config.mjs`, `vitest*.config.ts`, `package.json`; README, SPEC.md (§4, §11), DECISIONS.md; `dist/`.
- Recorded-data results: lodash@4.17.15 → 5 groups, GHSA-35jh-r3h4-6jhm CVSS 7.2 (v3.1), fix 4.17.21, fixAll 4.18.0, EPSS 0.13637, KEV not-listed; requests@2.19.0 → 5 PYSEC+GHSA groups, fixAll 2.33.0; flatmap-stream@0.1.1 → MAL-2025-20690 malicious.
- `npm run all` (2026-12-12): format, lint, typecheck pass; 40 files / 848 tests pass (852 after Phase 4 remediation); coverage src/sources 97.3 stmt / 89.54 branch / 94.73 func / 99.2 lines (gate 85); bundle ok; smoke-dist all checks pass (M2 path, allowlisted hosts only).
- `npm run test:live` (maintainer, 2026-12-12 23:15): 3/3 pass against the real OSV, KEV and EPSS endpoints (M2-AC5.5 lodash fix 4.17.21, M2-AC3.4 KEV schema, M2-AC3.5 EPSS decimals).
- Deviations: see table above (synthetic-first source tests; reuse of `normalisePypiName`).

## Documentation Review

Backfilled on 2026-12-12 after the README gate was added (`.specops/steering/docs.md`). Phase 4 of M2 skipped this step.

| File           | Status     | Notes                                                                                                                                         |
| -------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`    | updated    | Status line names M1 and M2; supported lockfiles table; Network access section with egress hosts, data sent and caching (`test/readme-egress.test.ts`) |
| `CLAUDE.md`    | up-to-date | No change needed                                                                                                                              |
| `SPEC.md`      | updated    | §4 fix sentence and EPSS row; §11 layout and fixture harness                                                                                  |
| `DECISIONS.md` | updated    | New entry: M2 vulnerability data (verified endpoints, `zod`, memory-only cache)                                                               |
| `docs/`        | flagged    | `docs/threat-model.md` still deferred to M6 (SPEC §14)                                                                                        |
