# Project Memory

## Completed Specs

### m0-scaffold (feature) — 2026-12-12

Secure action skeleton: Rollup ESM bundle on `node24`, CI on Node 24/26 with dist drift check, zizmor, CodeQL, PR title check, and workflow lockfile verification via `github/gh-actions-lock@verify/v0.5.1`. 12/12 acceptance criteria pass; evaluation passed on iteration 1 (8/7/8/7). Deviations: spec written after implementation; SPEC.md §10 changed to tag refs plus lockfile because `gh actions-lock` rewrites SHA refs. Deferred: actionlint (M6), v0.1 initiative (before M1), repo settings (T8, maintainer).

### m1-lockfile-diff (feature) — 2026-12-12

Detects changed lockfiles in six families, reads base (merge base) and head via git only, parses them in a worker thread with hard limits, and diffs them into added, changed and source-swapped packages. Delivered as M1a (#19) and M1b. 16/16 tasks; 483 tests; Phase 4 passed (M1a after 3 iterations, M1b after 2). Hostile and real-world testing drove the worker thread, the yaml DoS guards, tarball-identity checks and option-order handling. Deferred: threat model (M6).

### m2-vuln-data (feature) — 2026-12-12

Vulnerability data for every changed package: an allowlisting HTTP client (api.osv.dev, api.first.org, www.cisa.gov; manual redirects, 10 s per attempt, 20 MiB decoded cap, retries, breaker, 120 s deadline) behind the single `fetch` call site `src/sources/transport.ts`; OSV querybatch + vulns (incl. MAL-), KEV and EPSS joined on CVE aliases; built CVSS v2/v3/v4 and SemVer/PEP 440 ordering; per-advisory fix plus `fixAll`; memory-only cache revalidated with the live schemas. 14/14 tasks, 52 criteria, 852 tests; Phase 4 passed on iteration 1 (7/8/8/8), four non-blocking findings fixed. Real responses recorded by the maintainer on 2026-12-12 (the agent sandbox cannot reach the APIs). Decision stays `allow` until M4.
