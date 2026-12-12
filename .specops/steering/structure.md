---
name: 'Project Structure'
description: 'Directory layout, key files, and module boundaries'
inclusion: always
---

## Directory Layout

- `src/` action source. Planned modules (SPEC §11): `lockfiles/` parse and diff, `sources/` HTTP and data sources, `trust/` no-CVE checks, `policy/` config and decisions, `report/` sanitise and render.
- `test/` unit tests, `test/fixtures/`, `test/hostile/`.
- `dist/` generated bundle. Only `npm run bundle` writes it.
- `.github/workflows/` CI, CodeQL, zizmor, PR title; `actions.lock` (pending).
- `.specops/` SpecOps specs, steering and memory.

## Key Files

`action.yml`, `src/main.ts` (orchestration only), `src/inputs.ts`, `src/types.ts`, `SPEC.md` (source of truth), `DECISIONS.md`, `CLAUDE.md`, `.claude/settings.json` (permissions, sandbox, hooks).

## Module Boundaries

`main.ts` orchestrates only: lockfile diff (M1) → data sources (M2) → trust checks (M3) → policy (M4) → reporting (M5). Every string from a PR or registry passes through `src/report/sanitize.ts` before rendering. Config, ignores and overrides come from the base ref only. Nothing from the PR is executed.
