# M0 — Scaffold: tasks

- [x] T1 Tooling: package.json, tsconfig (NodeNext, strict), Rollup ESM bundle, ESLint flat config with §9 bans, Prettier, Vitest
- [x] T2 `action.yml` (node24) and skeleton `src/` (types, inputs, main, index) with tests
- [x] T3 DECISIONS.md, .specops.json, CLAUDE.md, SPEC.md in repo
- [x] T4 Workflows: CI (Node 24 + 26, check-dist), zizmor, CodeQL; Dependabot with cooldown; CODEOWNERS
- [x] T5 SECURITY.md, CONTRIBUTING.md, README quickstart stub
- [x] T6 (maintainer) Move `setup/claude-settings.json` to `.claude/settings.json` — done: `.claude/settings.json` is tracked, `setup/` removed
- [x] T7 (maintainer) Generate `.github/workflows/actions.lock` with `gh actions-lock` — generated 2026-12-12; tag refs in workflows, SHAs in the lockfile (SPEC §10 updated); online `--verify` passes; CI uses `github/gh-actions-lock@verify/v0.5.1`
- [ ] T8 (maintainer, deferred — GitHub repo settings, outside the codebase) Repo settings: ruleset on main (required checks include `verify actions.lock`), enforce workflow lockfiles, immutable releases, private vulnerability reporting, first-time-contributor approval
- [x] T9 (maintainer) Run SpecOps Phase 4 evaluation in Claude Code and approve — self-approved 2026-12-12 (`reviews.md`); evaluation passed (`evaluation.md`)
