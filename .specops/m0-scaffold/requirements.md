# M0 — Scaffold: requirements

Source: SPEC.md §10, §11, §13, §14 (M0). If this file and SPEC.md disagree, SPEC.md wins.

## User story
As the maintainer, I want a secure, buildable action skeleton, so every later milestone starts from enforced standards instead of retrofitting them.

## Acceptance criteria (EARS)
- WHEN `npm run all` runs THE SYSTEM SHALL pass format check, lint, typecheck, tests and bundle.
- WHEN the action runs with no inputs THE SYSTEM SHALL exit successfully with outputs `decision=allow`, `blocked-count=0`, `warned-count=0`.
- WHEN `mode` is not `warn` or `enforce` THE SYSTEM SHALL fail with a message naming the input and the bad value.
- THE SYSTEM SHALL declare `runs.using: node24` and ship a single ESM bundle at `dist/index.js`.
- THE SYSTEM SHALL reject `eval`, `new Function`, `node:vm`, `child_process` and computed dynamic imports at lint time.
- WHEN any workflow runs THE SYSTEM SHALL use actions pinned by full commit SHA, `permissions: {}` at the top level, per-job grants, and `persist-credentials: false` on checkout.
- WHEN a PR changes `dist/` without matching source THE SYSTEM SHALL fail CI.
- THE SYSTEM SHALL run zizmor and CodeQL (`javascript-typescript`, `actions`) on every PR.
- THE SYSTEM SHALL configure Dependabot for npm and GitHub Actions with a 7-day cooldown.
- THE SYSTEM SHALL test on Node 24 and Node 26.
