---
name: 'Project Structure'
description: 'Directory layout, key files, and module boundaries'
inclusion: always
---

## Directory Layout

- `src/` action source. `git.ts` is the only process boundary (read-only git, no shell). `context.ts` reads PR SHAs. `lockfiles/` detects, reads, parses and diffs lockfiles; parsing runs in a worker thread (`worker-host.ts` → `parse-worker.ts`, bundled to `dist/parse-worker.js`) with a hard time limit. `report/sanitize.ts` sanitises untrusted text. `sources/` fetches vulnerability data: `transport.ts` is the only network call site, `http.ts` the allowlisting client (only it may import transport), `cache.ts` validates every cached read with the live schemas (memory store only), `osv/kev/epss.ts` the sources, `join.ts`/`lookup.ts` the alias join and orchestration, `cvss.ts` and `versions/` pure scoring and version ordering, `registry/` npm and PyPI registry sources (facts, schemas, projections). `trust/` the nine §5 trust checks (`index.ts` fetch + evaluate, one file per rule, `distance.ts`, `popular.ts` over the bundled `data/popular-*.json`). `policy/` the decision: `config.ts` (base-tip `.github/depgate.yml`), `decide.ts` (pure rules), `overrides.ts` (accept-risk label), `log.ts`. Planned: rest of `report/` (M5).
- `test/` unit and integration tests, `test/fixtures/` (sources and hashes in `SOURCES.md`; byte-exact; recorded API responses under `fixtures/sources/`), `test/hostile/`, `test/support/` (temp git repos, stand-in workers, fake fetch, no-network guard), `test/live/` (opt-in `npm run test:live`).
- `data/` top-5k popular-package lists (bundled; refreshed by `npm run update-popular`, maintainer only).
- `dist/` generated bundles (`index.js`, `parse-worker.js`). Only `npm run bundle` writes them; `scripts/smoke-dist.mjs` checks them.
- `.github/workflows/` CI, CodeQL, zizmor, PR title; `actions.lock` (pending).
- `.specops/` SpecOps specs, steering and memory.

## Key Files

`action.yml`, `src/main.ts` (orchestration only), `src/inputs.ts`, `src/types.ts`, `SPEC.md` (source of truth), `DECISIONS.md`, `CLAUDE.md`, `.claude/settings.json` (permissions, sandbox, hooks).

## Module Boundaries

`main.ts` orchestrates only: lockfile diff (M1) → data sources (M2) → trust checks (M3) → policy (M4) → reporting (M5). Every string from a PR or registry passes through `src/report/sanitize.ts` before rendering. Config, ignores and overrides come from the base ref only. Nothing from the PR is executed.
