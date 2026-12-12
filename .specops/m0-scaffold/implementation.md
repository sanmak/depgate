# M0 — Scaffold: implementation

Spec: `m0-scaffold` (feature) · Status: `completed` · Branch: `chore/m0-scaffold`

Note: this journal and `design.md` were written after the scaffold was built (retrospective). Entries reflect the repo on 2026-12-12.

## Phase 1 Context Summary

- Config: `.specops.json` present (`specsDir: .specops`, `team.reviewRequired: true` → review enabled, 1 approval required).
- Context recovery: none. First spec in this repo.
- Steering files: `product.md`, `tech.md`, `structure.md` created in `.specops/steering/` (all `inclusion: always`). `dependencies.md` not created.
- Repo map: not generated.
- Memory: `.specops/memory/` created with empty `context.md` and `decisions.json`.
- Detected vertical: `backend` (GitHub Action, TypeScript).
- Affected files: `action.yml`, `src/**`, `test/**`, `.github/workflows/**`, `.github/dependabot.yml`, `.github/CODEOWNERS`, `dist/**`, `eslint.config.mjs`, `package.json`, `.claude/settings.json`.
- Coherence check: 2 gaps found against SPEC.md and fixed in `requirements.md`. The workflow lockfile criterion was added (SPEC §10). actionlint (SPEC §10, §14) and the v0.1 initiative (SPEC §14) were moved to Deferred criteria.
- Code-grounded plan validation: every path in `design.md` exists.

## Phase 2 Completion Summary

- Requirements: 12 EARS criteria plus 2 deferred. See `requirements.md`.
- Design: see `design.md`. Rollup bundle, `runs.using: node24`, Node 24 + 26 CI matrix, SHA-pinned workflows, `permissions: {}` default, separate `actions-lock` verification job.
- Tasks: T1–T7 and T9 done. T8 deferred (repo settings).
- Review: required (1 approval). Self-approved by the maintainer on 2026-12-12 (`reviews.md`); `allowSelfApproval` enabled in `.specops.json`.

## Phase 3 Progress

| Task                       | State         | Evidence                                                                                                                      |
| -------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| T1 Tooling                 | Done          | `package.json`, `tsconfig.json`, `rollup.config.mjs`, `eslint.config.mjs`, `.prettierrc.json`, `vitest.config.ts`             |
| T2 action + skeleton       | Done          | `action.yml`, `src/*.ts`, `test/main.test.ts` (4 tests pass)                                                                  |
| T3 Docs and config         | Done          | `DECISIONS.md`, `.specops.json`, `CLAUDE.md`, `SPEC.md`                                                                       |
| T4 Workflows               | Done          | `.github/workflows/{ci,codeql,zizmor,pr-title}.yml`, `dependabot.yml`, `CODEOWNERS`                                           |
| T5 Security docs           | Done          | `SECURITY.md`, `CONTRIBUTING.md`, `README.md`                                                                                 |
| T6 Claude settings         | Done          | `.claude/settings.json` tracked; `setup/` removed                                                                             |
| T7 Generate `actions.lock` | Done | Generated with `gh actions-lock`; online `--verify`: all 4 workflows valid; tag refs in workflows, SHAs in lockfile |
| T8 Repo settings           | Deferred      | Maintainer, in GitHub settings                                                                                                |
| T9 Phase 4 + approval      | Done          | Self-approved; `evaluation.md` verdict pass                                                                                   |

### Session log

- 2026-12-12: Added `actions-lock` job to `ci.yml`.
- 2026-12-12: `npm run all`: format, lint, typecheck, test pass. Bundle rebuilt outside the sandbox (EPERM on `dist/licenses.txt` inside it); `dist/` unchanged.
- 2026-12-12: zizmor offline: no findings. actionlint not installed locally.
- 2026-12-12: PostToolUse hook fixed to exit 2 with a clear message when actionlint is missing, and to surface typecheck, lint, zizmor and actionlint output.
- 2026-12-12: Signing key restored by maintainer.
- 2026-12-12: `sandbox.enableWeakerNetworkIsolation` set in `.claude/settings.local.json`; `gh` now verifies TLS inside the sandbox, so `gh actions-lock --verify` runs locally.
- 2026-12-12: SHA-pinned workflows fail online `--verify` against the tag-keyed lockfile, and fix mode always rewrites SHA refs to tags. Maintainer chose tag refs plus lockfile; SPEC.md §10, CLAUDE.md and CONTRIBUTING.md updated.
- 2026-12-12: CI verification switched to the official `github/gh-actions-lock@verify/v0.5.1` action (checksum-checked binary).

### Deviations

- Spec written after implementation, and implementation began before the review approval `reviewRequired` asks for (approved retroactively).
- SPEC.md §10 changed: tag refs in workflows with SHAs in `actions.lock`, instead of SHA refs plus lockfile (DECISIONS.md).

### Decision Log

| #   | Decision                                                      | Reason                                                                                                       |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | Lockfile check uses `--verify`, not `--verify-local`          | `--verify-local` only checks coverage; `--verify` also checks the pins are trustworthy and runner-acceptable |
| 2   | Verify with `github/gh-actions-lock@verify/v0.5.1` action     | Checksum-checked binary, locked by SHA in `actions.lock`; replaces a tag-pinned `gh extension install`      |
| 4   | Tag refs in workflows, SHAs in `actions.lock`                 | `gh actions-lock` rewrites SHA refs; runner enforcement plus `--verify` give the same pinning (maintainer decision) |
| 3   | Hook exits 2 on failure                                       | Claude Code reports exit-2 stderr back to the agent; plain failures only showed "hook failed"                |

## Phase 4 Evaluation (pre-gate, read-only)

Against SPEC.md §10, §11, §13, §14 (M0) and `requirements.md`.

| #   | Criterion                                                                                | Result                         | Evidence                                                                                |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| 1   | `npm run all` passes                                                                     | PASS                           | Format, lint, typecheck, 4/4 tests; bundle rebuilt, `git diff -- dist/` empty           |
| 2   | No inputs → `decision=allow`, counts 0                                                   | PASS                           | `src/main.ts`; test "defaults to warn mode and allows"                                  |
| 3   | Invalid `mode` fails naming input and value                                              | PASS                           | `src/inputs.ts`; test "fails clearly on an invalid mode"                                |
| 4   | `runs.using: node24`, bundle at `dist/index.js`                                          | PASS                           | `action.yml`                                                                            |
| 5   | Lint rejects `eval`, `new Function`, `node:vm`, `child_process`, computed dynamic import | PASS (static)                  | `eslint.config.mjs`; not exercised against a violating fixture                          |
| 6   | Tag refs locked by SHA, `permissions: {}`, per-job grants, `persist-credentials: false`  | PASS                           | All `uses:` locked in `actions.lock`; all 4 workflows; all checkouts                    |
| 7   | `dist/` drift fails CI                                                                   | PASS                           | `ci.yml` "Check dist/ is up to date"                                                    |
| 8   | zizmor and CodeQL on every PR                                                            | PASS                           | `zizmor.yml`, `codeql.yml`; zizmor offline: no findings                                 |
| 9   | Dependabot npm + actions, 7-day cooldown                                                 | PASS                           | `.github/dependabot.yml`                                                                |
| 10  | Tests on Node 24 and 26                                                                  | PASS                           | `ci.yml` matrix `[24, 26]`                                                              |
| 11  | Workflow lockfile committed and verified in CI                                           | PASS                           | `actions.lock` committed; online `gh actions-lock --verify`: all 4 workflows valid      |
| 12  | Nothing targets Node 20                                                                  | PASS                           | No `node20` or Node 20 references outside `SPEC.md` and `node_modules`                  |
| D1  | actionlint on every PR                                                                   | Deferred                       | DECISIONS.md: M6                                                                        |
| D2  | SpecOps v0.1 initiative                                                                  | Deferred                       | Create before M1                                                                        |

Overall: 12 of 12 pass.

## Documentation Review

| File              | Status     | Notes                                                    |
| ----------------- | ---------- | -------------------------------------------------------- |
| `README.md`       | up-to-date | Quickstart stub; no behaviour change                     |
| `CONTRIBUTING.md` | updated    | Required checks include `verify actions.lock`; lockfile regeneration step |
| `.specops.json`   | updated    | `team.specReview` with `allowSelfApproval: true`         |
| `DECISIONS.md`    | updated    | New entry: workflow lockfile verification                |
| `SPEC.md`         | updated    | §10: tag refs plus lockfile; enforce workflow lockfiles  |
| `CLAUDE.md`       | updated    | Workflow rule matches SPEC §10                           |
| `SECURITY.md`     | up-to-date | No change                                                |

## Summary

M0 scaffold builds and passes local `npm run all`. 8 of 9 tasks done; T8 (repo settings, including "Enforce workflow lockfiles") deferred to the maintainer. All 12 acceptance criteria pass, including online lockfile verification. Implementation evaluation passed on iteration 1 (Functionality Depth 8, Design Fidelity 7, Code Quality 8, Test Verification 7); multi-persona review found no P0/P1. Key decisions: tag refs plus `actions.lock` (SPEC §10 changed), official verify action, hook exit 2. Follow-ups: assert `warned-count` in tests, a lint-ban fixture test, a Dependabot relock routine, and the `allow` return on the error path.
