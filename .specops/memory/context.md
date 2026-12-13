# Project Memory

## Completed Specs

### m0-scaffold (feature) — 2026-12-12

Secure action skeleton: Rollup ESM bundle on `node24`, CI on Node 24/26 with dist drift check, zizmor, CodeQL, PR title check, and workflow lockfile verification via `github/gh-actions-lock@verify/v0.5.1`. 12/12 acceptance criteria pass; evaluation passed on iteration 1 (8/7/8/7). Deviations: spec written after implementation; SPEC.md §10 changed to tag refs plus lockfile because `gh actions-lock` rewrites SHA refs. Deferred: actionlint (M6), v0.1 initiative (before M1), repo settings (T8, maintainer).

### m1-lockfile-diff (feature) — 2026-12-12

Detects changed lockfiles in six families, reads base (merge base) and head via git only, parses them in a worker thread with hard limits, and diffs them into added, changed and source-swapped packages. Delivered as M1a (#19) and M1b. 16/16 tasks; 483 tests; Phase 4 passed (M1a after 3 iterations, M1b after 2). Hostile and real-world testing drove the worker thread, the yaml DoS guards, tarball-identity checks and option-order handling. Deferred: threat model (M6).

### m2-vuln-data (feature) — 2026-12-12

Vulnerability data for every changed package: an allowlisting HTTP client (api.osv.dev, api.first.org, www.cisa.gov; manual redirects, 10 s per attempt, 20 MiB decoded cap, retries, breaker, 120 s deadline) behind the single `fetch` call site `src/sources/transport.ts`; OSV querybatch + vulns (incl. MAL-), KEV and EPSS joined on CVE aliases; built CVSS v2/v3/v4 and SemVer/PEP 440 ordering; per-advisory fix plus `fixAll`; memory-only cache revalidated with the live schemas. 14/14 tasks, 52 criteria, 852 tests; Phase 4 passed on iteration 1 (7/8/8/8), four non-blocking findings fixed. Real responses recorded by the maintainer on 2026-12-12 (the agent sandbox cannot reach the APIs). Decision stays `allow` until M4.

### m3-trust-checks (feature) — 2026-12-13

The nine SPEC §5 trust checks for every added or changed package.
- **Registry sources:** npm (full packument; per-version manifest when over the cap or to confirm a missing version; weekly downloads) and PyPI (project JSON `releases`, release JSON, PEP 740 integrity), through the M2 client.
- **`not-found`:** only from a clean 404 (hop 0, JSON, ≤ 4 KiB, exact recorded signature), never cached.
- **Private, git and URL sources:** never sent to npm or PyPI; their registry checks are `unknown (private-source)`.
- **Typosquat / did-you-mean:** OSA distance against bundled top-5 000 lists (npm from ecosyste.ms, monthly counts converted to weekly; PyPI from hugovk); limit 1 for names of ≤ 4 characters.
- **Cache:** projection cache revalidated on every read.
- **Results:** 14/14 tasks, 64 criteria, 1 195 tests. Phase 4 passed iteration 1 (7/7/7/7); FD-2 (version path `..` / dist-tag substitution) and five more findings were fixed after the pass. The decision stays `allow` until M4.
- **For M4:** whether `unknown (private-source)` warns; whether a version-level not-found blocks.


### m4-policy (feature) — 2026-12-13

Turns the M2 and M3 data into findings and one decision (block, warn, allow); `enforce` fails the check on a block.
- **Config:** `.github/depgate.yml` from the base branch tip, strict schema. An unreadable config fails the run.
- **Never downgraded or ignored:** `malicious` and `not-found`. Private, git and URL sources warn and never block.
- **`fail-closed`:** any failure that could hide a block becomes a block, including an unconfirmed version of an added package.
- **Label `depgate:accept-risk`:** read from the GitHub labels and timeline endpoints; `pull-requests: read` is enough. Unverified means the blocks stay.
- **Results:** 11/11 tasks, 71 criteria, 1 446 tests. The evaluation was an inline self-check.
- **For M5:** render `PolicyResult` (findings, ignored, override, downgrades). Reasons are raw text and must go through the sanitiser.
- **For M6:** threat model must cover stale and self-applied labels, and allow-listed packages that change registry.
