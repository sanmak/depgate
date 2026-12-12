# M0 — Scaffold: evaluation

## Implementation Evaluation — Iteration 1 (2026-12-12)

Spec type: feature · Depth: standard · minScore 7 · maxIterations 2 (defaults)

Evidence run:

- `npm run all`: format, lint, typecheck, 4/4 tests, bundle all pass; `git diff -- dist/` empty.
- `gh actions-lock --verify` (online): all 4 workflows valid.
- `zizmor .github/workflows`: no findings (offline mode; lockfile-aware).

| Dimension           | Score | Result |
| ------------------- | ----- | ------ |
| Functionality Depth | 8     | pass   |
| Design Fidelity     | 7     | pass   |
| Code Quality        | 8     | pass   |
| Test Verification   | 7     | pass   |

### Functionality Depth — 8

Evidence: all 12 criteria in `requirements.md` map to files (see `implementation.md` Phase 4 table). `action.yml` declares `node24`; `src/inputs.ts` rejects bad `mode` and `fail-closed`; `ci.yml` has the Node 24/26 matrix, dist check and lockfile job.

Findings:

- MODERATE (0.70): Criterion 5 (lint bans) is met by configuration only. `eslint.config.mjs` declares `no-eval`, `no-new-func`, `no-restricted-imports` and the `ImportExpression` selector, but nothing exercises them against a violating file, so a config regression would pass CI silently.
- [Advisory] LOW: the `no-restricted-imports` message for `node:child_process` points to `context.ts`, which doesn't exist yet.

### Design Fidelity — 7

Evidence: `design.md` components table matches the files on disk. Workflow security bullets match `ci.yml`, `codeql.yml`, `zizmor.yml`, `pr-title.yml`. The verify job uses `github/gh-actions-lock@verify/v0.5.1`, as designed.

Findings:

- MODERATE (0.70): Dependabot (`.github/dependabot.yml`, `github-actions` ecosystem) bumps tag refs in workflows but does not regenerate `.github/workflows/actions.lock`. Every Dependabot actions PR will fail `verify actions.lock` until a maintainer runs `gh actions-lock` on the branch. `design.md` doesn't cover this workflow.
- MODERATE (0.65): `design.md` was written after implementation, so it records decisions rather than guiding them. Documented as a deviation in `implementation.md`.
- [Advisory] LOW: `.github/CODEOWNERS` lists `/data/`, which doesn't exist until M3. Harmless.

### Code Quality — 8

Evidence: `src/main.ts` is orchestration only (34 lines); `src/inputs.ts` validates with a typed `InputError`; strict typescript-eslint passes.

Findings:

- MODERATE (0.65): `src/main.ts` `catch` returns `{ decision: 'allow', findings: [] }` after `core.setFailed`. The action fails correctly, but the returned value says "allow" on failure, which could mislead a future caller (M4 policy) that uses the return value.
- [Advisory] LOW: on an input error no outputs are set, so a downstream step reading `decision` sees an empty string. Acceptable for M0; worth a deliberate choice in M4.

### Test Verification — 7

Evidence: `test/main.test.ts`, 4 tests, all pass under Vitest; network-free; `@actions/core` mocked.

Findings:

- HIGH (0.85): `test/main.test.ts:29-31` asserts `setOutput('decision', 'allow')` and `setOutput('blocked-count', 0)` but never `warned-count`. Criterion 2 names `warned-count=0`, so a regression that drops or changes that output would pass.
- MODERATE (0.70): no test covers criterion 5 (see Functionality Depth).

## Multi-Persona Review

Active personas: Correctness, Testing, Standards, Security (changed files include `.github/workflows/**` and `.claude/settings.json`).

| ID     | Persona     | Severity | Confidence     | Finding                                                                                                                                                                       |
| ------ | ----------- | -------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TEST-1 | Testing     | P2       | HIGH (0.85)    | `warned-count` output not asserted (`test/main.test.ts:29-31`).                                                                                                                |
| TEST-2 | Testing     | P2       | MODERATE (0.70) | Lint bans not exercised by a violating fixture.                                                                                                                                |
| CORR-1 | Correctness | P3       | MODERATE (0.65) | `run()` returns `allow` from the error path (`src/main.ts` catch block).                                                                                                       |
| SEC-1  | Security    | P2       | MODERATE (0.70) | Dependabot actions PRs fail lockfile verification until relocked; risk is maintainers approving a relock without reviewing the lockfile diff. Review lockfile diffs on these PRs. |
| SEC-2  | Security    | P3       | MODERATE (0.65) | `sandbox.enableWeakerNetworkIsolation` opens `com.apple.trustd.agent` to sandboxed commands. Local, gitignored file; network allowlist still applies.                           |
| STD-1  | Standards   | P3       | LOW (0.50)     | [Advisory] DECISIONS.md "M0 scaffold" SHA list is historical; marked as superseded by `actions.lock`.                                                                          |

No P0 or P1 findings. Review verdict: pass.

## Verdict

**pass.** All dimensions ≥ 7 and no P0/P1 HIGH/MODERATE persona findings. No remediation iteration. Follow-ups (not blocking): TEST-1, TEST-2, SEC-1 (Dependabot relock workflow), CORR-1.
