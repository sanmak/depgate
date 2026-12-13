# Implementation Journal: M4 — Policy

Spec: `m4-policy` (feature) · Initiative: `depgate-v0.1` wave 4 · Branch: `feat/m4-policy`

## Phase 1 Context Summary

- Config: `.specops.json` loaded (`specsDir: .specops`, `reviewRequired: true`, `minApprovals: 1`, `allowSelfApproval: true`, `taskTracking: github`).
- Context recovery: none in progress. M0 to M3 completed. Branch created from `origin/main` at `f4ca581` (M3, #51).
- Steering files: loaded 4 (`product.md`, `structure.md`, `tech.md`, `docs.md`).
- Repo map: not available; code read directly (`src/main.ts`, `src/types.ts`, `src/context.ts`, `src/git.ts`, `src/inputs.ts`, `src/sources/http.ts`, `src/sources/diagnostics.ts`, `src/trust/{index,rule}.ts`, `src/lockfiles/safe-parse.ts`, `eslint.config.mjs`, `action.yml`, tests).
- Memory: learnings applied: L-m1-lockfile-diff-2 (PR-controlled fields) → scope and registry rules; L-m3-trust-checks-1 (path segments) → D11.
- Vertical: `backend`. Project state: brownfield. Depth: deep (11 tasks).
- Scope assessment: one spec kept (per-milestone rule).
- Maintainer decisions before the spec (2026-12-13): dev downgrade for vulnerabilities only; config from the base tip; private sources warn and never block; a missing version blocks.
- Endpoint verification: GitHub labels, timeline and event-type docs read on 2026-12-13. Event order and token permission are not stated there; see D9 and Task 2.
- Coherence check: 1 contradiction found and fixed (DC-1 in evaluation.md).
- Dependency introduction gate: no new dependencies introduced.
- Dependency safety: nothing to check (no new packages).

## Phase 2 Completion Summary

- Requirements: 8 stories; seven SPEC.md edits.
- Tasks: 11. Task 2 needs the maintainer (live GitHub probe).
- GitHub issues: created after approval, as in M3.
- Spec evaluation: iteration 1 passed (8/7/8/7), run inline by the authoring agent.

## Decision Log

| #   | Decision | Reason | Task |
| --- | -------- | ------ | ---- |
| 1 | `git.assertCommit` checks the base commit before the config is read | `git cat-file` reports a missing commit and a missing file alike, so a shallow clone would have dropped the policy to defaults | Task 4 |
| 2 | Malicious findings come from the M2 report as well as the M3 check | A failure in the trust checks must not hide malware | Task 6 |
| 3 | An unknown `not-found` check gates under `fail-closed` even when a warning-only diagnostic names the package | A failed version lookup, or the version `..`, would have passed `fail-closed` (design D4 corrected) | Task 6 |
| 4 | The timeline is read until an empty page | A filtered page may be short without being the last | Task 8 |
| 5 | `yaml` is bundled into `dist/index.js` | The config is parsed on the main thread: strict wrapper, 64 KiB cap | Task 4 |

## Deviations

| Planned | Actual | Reason |
| ------- | ------ | ------ |
| Task 8 starts after Task 2 | Written first, on synthetic GitHub responses | Task 2 needs the maintainer. A wrong shape fails safe: the blocks stay |
| Tests strictly first | Tests for the config, decisions and override were written in the same batch as the code, not always before it | The `fail-closed` fix (decision 3) did start from failing tests |
| M4-AC4.3 and D4 as approved: failed version lookups never block | They block under `fail-closed` when they leave `not-found` unknown for an added package | Closes a gap found after approval; M4-AC4.7 and D4 amended |
| M1 tests untouched | The 1 s YAML throughput test in `test/hostile.test.ts` now takes the best CPU time of three runs; the limit is unchanged | It failed twice on CI (1 155 and 1 095 ms). The parser is unchanged (about 155 ms alone on `main` and M4), but M4's tests compete for CPU in the full run |

## Phase 3 Completion Summary

- Tasks: 11 of 11 completed.
- `npm run all` passed outside the sandbox on 2026-12-13: 61 files, 1 446 tests, coverage 96.9 % statements and 90.97 % branches, all dist smoke checks ok.
- GitHub endpoints: responses recorded from PR #63, token permission confirmed on PR #64.
- Not run: `npm run test:live`, and the bundled action against a real labelled PR.

## Documentation Review

| File           | Status  | Notes |
| -------------- | ------- | ----- |
| `README.md`    | updated | Status line names M4. New Policy section (what blocks, configuration, ignores, accept-risk label and its caveats, recovering from a broken config). `api.github.com` in the egress table; the "nothing about your repository" sentence now says only GitHub receives it. |
| `CLAUDE.md`    | updated | Config is read at the base branch tip. |
| `SPEC.md`      | updated | §4 GitHub API row; §6 warn, could-not-verify, dev-dependency, label and ignore rules; §7 base tip, defaults, `allow-packages`; §9 base-tip exception; §11 `policy/log.ts`. |
| `DECISIONS.md` | updated | M4 section: decisions and verified GitHub endpoints. Token permission confirmed by a workflow probe. |
| `docs/`        | flagged | `docs/threat-model.md` arrives in M6. It must cover stale and self-applied labels, and allow-listed packages that change registry. |
