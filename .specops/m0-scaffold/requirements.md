# M0 — Scaffold: requirements

Source: SPEC.md §10, §11, §13, §14 (M0). If this file and SPEC.md disagree, SPEC.md wins.

## User story
As the maintainer, I want a secure, buildable action skeleton, so every later milestone starts from enforced standards instead of retrofitting them.

## Acceptance criteria (EARS)
- [x] WHEN `npm run all` runs THE SYSTEM SHALL pass format check, lint, typecheck, tests and bundle.
- [x] WHEN the action runs with no inputs THE SYSTEM SHALL exit successfully with outputs `decision=allow`, `blocked-count=0`, `warned-count=0`.
- [x] WHEN `mode` is not `warn` or `enforce` THE SYSTEM SHALL fail with a message naming the input and the bad value.
- [x] THE SYSTEM SHALL declare `runs.using: node24` and ship a single ESM bundle at `dist/index.js`.
- [x] THE SYSTEM SHALL reject `eval`, `new Function`, `node:vm`, `child_process` and computed dynamic imports at lint time.
- [x] WHEN any workflow runs THE SYSTEM SHALL use actions referenced by full release tag and pinned by commit SHA in `actions.lock`, `permissions: {}` at the top level, per-job grants, and `persist-credentials: false` on checkout.
- [x] WHEN a PR changes `dist/` without matching source THE SYSTEM SHALL fail CI.
- [x] THE SYSTEM SHALL run zizmor and CodeQL (`javascript-typescript`, `actions`) on every PR.
- [x] THE SYSTEM SHALL configure Dependabot for npm and GitHub Actions with a 7-day cooldown.
- [x] THE SYSTEM SHALL test on Node 24 and Node 26.
- [x] THE SYSTEM SHALL commit a workflow lockfile at `.github/workflows/actions.lock`, maintained with `gh actions-lock`, and verify it in CI (SPEC §10).
- [x] THE SYSTEM SHALL NOT target Node 20 anywhere (SPEC §14).

## Deferred criteria
- THE SYSTEM SHALL run actionlint on every PR (SPEC §10, §14). *(deferred to M6 — no official pinned action yet; see DECISIONS.md 2026-12-12 "M0 scaffold")*
- Create the SpecOps v0.1 initiative (SPEC §14 M0). *(deferred — M0 is tracked as a single spec; create the initiative before M1)*
