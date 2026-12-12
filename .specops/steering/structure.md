---
name: 'Project Structure'
description: 'Directory layout, key files, and module boundaries'
inclusion: always
---

## Directory Layout

- `src/` action source. `git.ts` is the only process boundary (read-only git, no shell). `context.ts` reads PR SHAs. `lockfiles/` detects, reads, parses and diffs lockfiles; parsing runs in a worker thread (`worker-host.ts` → `parse-worker.ts`, bundled to `dist/parse-worker.js`) with a hard time limit. `report/sanitize.ts` sanitises untrusted text. Planned: `sources/` (M2), `trust/` (M3), `policy/` (M4), rest of `report/` (M5).
- `test/` unit and integration tests, `test/fixtures/` (sources and hashes in `SOURCES.md`; byte-exact), `test/hostile/`, `test/support/` (temp git repos, stand-in workers).
- `dist/` generated bundles (`index.js`, `parse-worker.js`). Only `npm run bundle` writes them; `scripts/smoke-dist.mjs` checks them.
- `.github/workflows/` CI, CodeQL, zizmor, PR title; `actions.lock` (pending).
- `.specops/` SpecOps specs, steering and memory.

## Key Files

`action.yml`, `src/main.ts` (orchestration only), `src/inputs.ts`, `src/types.ts`, `SPEC.md` (source of truth), `DECISIONS.md`, `CLAUDE.md`, `.claude/settings.json` (permissions, sandbox, hooks).

## Module Boundaries

`main.ts` orchestrates only: lockfile diff (M1) → data sources (M2) → trust checks (M3) → policy (M4) → reporting (M5). Every string from a PR or registry passes through `src/report/sanitize.ts` before rendering. Config, ignores and overrides come from the base ref only. Nothing from the PR is executed.
