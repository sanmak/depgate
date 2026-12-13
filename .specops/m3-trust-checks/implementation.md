# Implementation Journal: M3 — Trust checks

Spec: `m3-trust-checks` (feature) · Initiative: `depgate-v0.1` wave 3 · Branch: `feat/m3-trust-checks`

## Summary

Completed on 2026-12-13. The nine SPEC §5 trust checks run for every added or changed package:
- npm and PyPI registry sources go through the M2 client; `not-found` comes only from a clean 404 with a recorded signature;
- private, git and URL sources are not looked up and are reported `unknown`;
- typosquat and did-you-mean use bundled top-5 000 lists;
- results are logged next to M2's, and the decision stays `allow`.

14/14 tasks, 64 criteria, 1 195 tests. Phase 4 passed on iteration 1 (7/7/7/7); its findings were fixed after the pass.

## Phase 1 Context Summary

- Config: `.specops.json` loaded (`specsDir: .specops`, `reviewRequired: true`, `specReview.enabled: true`, `minApprovals: 1`, `allowSelfApproval: true`, `taskTracking: github`; evaluation defaults: enabled, minScore 7, maxIterations 2).
- Context recovery: none in progress. `m0-scaffold`, `m1-lockfile-diff`, `m2-vuln-data` completed. Branch created from `main` at `4a3ad3e` (README gate, #36).
- Steering files: loaded 4 (`product.md`, `structure.md`, `tech.md`, `docs.md` — the new README gate).
- Repo map: not available; code read directly: `src/types.ts`, `src/main.ts`, `src/sources/{http,transport,cache,schemas,diagnostics,lookup,osv,log}.ts`, `src/lockfiles/names.ts`, `vitest.config.ts`, `package.json`, `eslint.config.mjs` (file scopes), `scripts/{record-fixtures,smoke-fetch-stub}.mjs`, `test/{spec-coverage,readme-egress}.test.ts`, `README.md`, `SPEC.md`, `DECISIONS.md`, `CODEOWNERS`.
- Memory: 3 completed specs; learnings applied: L-m1-lockfile-diff-2 (PR-controlled fields that skip packages) → D7 makes skipped private-source changes `unknown`, never `passed`, and keeps malicious + typosquat running; L-m1-lockfile-diff-1 (size caps don't bound time) → distance perf bound AC6.9 and the projection cache; L-m1-lockfile-diff-3 (byte-exact fixtures) → recorded registry fixtures hashed.
- Vertical: `backend` (GitHub Action, TypeScript).
- Project state: brownfield.
- Depth: deep [computed: 14 tasks > 8; spans src, data, scripts, tests, docs].
- Scope assessment: 2 of 5 signals (task count > 8; criteria clusters: registry I/O vs typosquat/popular lists). One spec kept (maintainer's per-milestone rule). Possible split if wanted: **M3a** registry sources + eight rules (Tasks 1–6, 9–14) and **M3b** popular lists + typosquat + did-you-mean (Tasks 7, 8).
- Endpoint verification: npm package-metadata and download-counts docs, npm provenance docs, PyPI JSON, Integrity and Index API docs, hugovk top-pypi-packages and ecosyste.ms read on 2026-12-12 via web fetch; live GETs of `left-pad` packument, `sigstore/latest`, downloads for `left-pad` and `@sigstore/core`, PyPI `requests`. Facts a web fetch could not show (404 bodies and content types, redirects, abbreviated metadata in practice, unpublished representation, ecosyste.ms paging and licence) go to the maintainer-run probe in Task 2.
- Coherence check: pass. Numbers consistent across requirements and design: 20 MiB, 10 s, 8 concurrent, 120 s deadline, 2 000 lookups, 24 h TTL, 30 days, 3 days, 100 weekly, 1 %, distance 2 / 1 at ≤ 4 chars, 5 000 names (≥ 1 000), 3 suggestions, 20 files per PyPI version, 1 000-char strings, 500 log lines, 5 min clock skew, 85 %.
- Code-grounded plan validation: existing paths verified (`src/sources/{http,cache,diagnostics}.ts`, `src/main.ts`, `src/types.ts`, `scripts/record-fixtures.mjs`, `scripts/smoke-fetch-stub.mjs`, `scripts/smoke-dist.mjs`, `vitest.config.ts`, `eslint.config.mjs`, `rollup.config.mjs`, `test/readme-egress.test.ts`, `test/spec-coverage.test.ts`, `test/fixtures/SOURCES.md`). `data/` and `docs/` do not exist yet; `data/` is created by Task 7, `docs/` stays M6.
- Dependency introduction gate: no new dependency (distance, loader, projections built in; zod and `@rollup/plugin-json` already present).
- Dependency safety: nothing to check (no new packages).

## Phase 2 Completion Summary

- Requirements: 64 EARS criteria (M3-AC1.1 – M3-AC8.8) over 8 stories; five SPEC.md edits (§4 npm row, §4 PyPI row, §5 typosquat + provenance rows, §11 layout, §4 maintainer-time hosts note).
- Key design decisions: D1 full packument + per-version fallback; D3 PyPI `releases` with release fallback; D4 PEP 740 via integrity endpoint, bounded; D5 clean 404 = hop 0 + JSON + ≤ 4 KiB + exact single-key signature, null signature never matches, never cached; D6 missing version confirmed by second clean 404; D7 private/git/URL changes not looked up → `unknown (private-source)`; D8 typosquat limit 2 (1 at ≤ 4 chars), list exclusion, npm 1 % per target; D10 projection cache of needed versions.
- Tasks: 14 (Task 2, 7 step b and 12's live run need the maintainer: no sandbox network).
- Dependencies: none new.
- Spec evaluation: iteration 1 6/6/6/7 fail; iteration 2 7/7/7/6 fail on Task Coverage; maxIterations (2) reached; all iteration-2 findings fixed in revision 3.

## Notes for M4

- Decide whether `unknown (private-source)` warns by default, and whether `added` + `not-looked-up` deserves more than a warn (D7: the PR controls the registry field). M3 exposes `kind`, `origin`, `registry`, `previousSource` (AC7.6).
- Decide whether `not-found` level `version` blocks like level `package`.
- Map `TrustCheck` statuses: flagged → §5 default action; unknown → "could not verify".

## Documentation Review

| File           | Status  | Notes |
| -------------- | ------- | ----- |
| `README.md`    | updated | Status line names M1, M2 and M3 and says the action still only logs. Trust-checks table without "Planned for M3". Provenance caveat. Clean-404 sentence. Egress table rows for `registry.npmjs.org`, `api.npmjs.org` and `pypi.org` with the data sent. Private-package rule. The popular-list hosts are contacted only by a maintainer. Registry cache TTL. |
| `CLAUDE.md`    | updated | `npm run update-popular` added to Commands (maintainer only). The layout line already lists `src/trust`. |
| `SPEC.md`      | updated | §4 npm and PyPI rows (per-version, release and integrity endpoints) and the maintainer-time hosts note. §5 `typosquat` (length guard, list exclusion, npm-only 1 % rule) and `provenance-regression` (PyPI PEP 740). §11 layout. |
| `DECISIONS.md` | updated | M3 section: verified endpoints, probe results, not-found signatures, the private-source rule, typosquat changes, the ecosyste.ms download estimate, projection cache, and the popular-list pin table (sources, dates, SHA-256). |
| `docs/`        | flagged | `docs/threat-model.md` does not exist yet; it arrives in M6. It must cover the D7 private-source bypass (a PR can point a name at a custom registry to avoid `not-found`), the clean-404 rule and the poisoned-cache tests. |

Also updated: `.specops/steering/structure.md` (`trust/`, `sources/registry/`, `data/`).

## Phase 3 Completion Summary

- Tasks 1–14 completed; issues #37–#50.
- Maintainer actions:
  - recorded registry fixtures (`record-fixtures.mjs --m3`, 42 files);
  - `update-popular` (5 000 + 5 000 names, SHA-256 pinned);
  - `test:live` 8/8.
- Changes in flight, approved by the maintainer:
  - a string-form not-found signature for npm's missing-version answer, and per-request signatures;
  - npm popular-list downloads estimated from ecosyste.ms monthly counts (rev 3b);
  - AC3.5 wording (rev 3c).
- No new dependency.

## Decision Log

| #   | Decision | Reason | Task |
| --- | -------- | ------ | ---- |
| 1 | Shared rule gates in `src/trust/rule.ts` (not in the §11 list) | One place turns missing registry data into `unknown`/`skipped`; avoids nine copies | Task 9 |
| 2 | `src/trust/popular.ts` imports only zod and mirrors the name rules of `lockfiles/names.ts` (agreement tested) | `scripts/update-popular.ts` runs under Node type stripping, which cannot resolve `.js` specifiers | Task 7 |
| 3 | Synthetic registry fixtures inline in tests, not in `test/fixtures/registry-synthetic/` | Small hand-built bodies read better next to the assertion; real recordings live under `test/fixtures/sources/2026-12-13/` | Tasks 3–6 |
| 4 | npm missing-version signature is an exact JSON string; npm version and PyPI integrity signatures built per request | Recorded 404 bodies (Task 2); maintainer approved the string form | Task 2 |
| 5 | `update-popular` pages ecosyste.ms at 1 000 per page and fetches scoped downloads 8 at a time | The first maintainer run did not finish in reasonable time | Task 7 |
| 6 | npm popular-list downloads estimated from ecosyste.ms monthly counts (`round(m × 7 / 30)`); `api.npmjs.org` refetch and request pacing removed (supersedes #5) | Scoped names need one rate-limited point query each; the run never finished. Maintainer-approved plan 2026-12-13 | Task 7 |

## Deviations

| Planned | Actual | Reason |
| ------- | ------ | ------ |
| AC6.6: refresh npm weekly downloads from `api.npmjs.org` | Weekly estimate from ecosyste.ms monthly counts | Rate limits made the refresh impractical; requirements rev 3b, design D8/D9 updated |
| D12: read registry records via null-prototype copies | Own-property reads (`own()`, `Object.hasOwn` + descriptor) on the parsed objects, no copies | Same guarantee (prototype keys stay data, tested in schemas and hostile tests) without copying 20 MiB packuments; Phase 4 DF-1 |
| AC3.5: "request every file" of the new version | Each version stops at its first 200; "no provenance" still needs every file to be a clean 404 | A single attested file already rules out a regression; requirements rev 3c wording; Phase 4 FD-3 |
| AC2.2/AC2.3: per-version manifest accepted as JSON | Manifest must carry the requested `name` and `version`; `.`/`..` versions never requested; PyPI release `info.version` must be PEP 440-equal | Phase 4 FD-2: `..` resolved to the registry root and `latest` to another version's manifest |
| Design: signature constants only | `SignatureOverrides` parameter on `fetchNpm`/`fetchPypi`/`fetchRegistryFacts` | Test hook for synthetic 404 bodies; `main.ts` never passes it (Phase 4 DF-2) |

## Blockers

| Blocker | Status | Resolution |
| ------- | ------ | ---------- |
| No sandbox route to registries | resolved | Maintainer ran `record-fixtures.mjs --m3`, `update-popular` and `test:live` (Tasks 2, 7, 12) |

## Session Log

- 2026-12-12T18:15:57Z — Phase 1 and Phase 2 drafted.
- 2026-12-12T18:30:33Z — Spec evaluation iterations 1–2; revision 3; in review.
- 2026-12-13T06:48:51Z — Phase 3 complete (14/14); Phase 4 passed iteration 1 (7/7/7/7, no P0/P1); findings FD-1, FD-2, FD-3, DF-1, CQ-2, TV-1 fixed; spec completed.
