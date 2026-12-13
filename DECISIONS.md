# Decisions

Deviations from SPEC.md and facts verified against current sources. Newest first.

## 2026-12-13 — M4 policy

Spec: `.specops/m4-policy/` (approved 2026-12-13). Full reasons are in its `design.md` (D1 to D12).

- **Config from the base branch tip, not the merge base** (SPEC §7, §9 changed). A branch cut before a policy was tightened would otherwise keep the loose policy.
- **An unreadable config fails the run.** Falling back to defaults could drop a stricter policy unnoticed. This includes a base commit missing from a shallow clone, which git reports much like a missing file.
- **`dev-deps-warn-only` covers vulnerabilities only** (SPEC §6 changed). Development packages run install scripts on laptops and in CI, so `malicious` and `not-found` always block.
- **A missing exact version blocks** like a missing package. Right after a publish, registry lag can cause a short false block; a re-run clears it.
- **Private, git and URL sources warn, and never block under `fail-closed`.** The trade-off: an allow-listed package that moves to another registry gets no warning. Listed for the M6 threat model.
- **No input defaults in `action.yml`** for `mode` and `fail-closed`. Inputs beat config, so a default would have made the config keys useless. The effective defaults are unchanged.
- **The label override needs a name.** The label list says whether it applies and the timeline says who applied it. If either cannot be read, the block stays.
- **`yaml` is now in `dist/index.js` too.** The config is parsed on the main thread with the same strict wrapper as lockfiles and a 64 KiB cap, so it needs no worker.
- **No new dependency.** Octokit was rejected: two GET endpoints, and it would bypass the egress allowlist.

### Verified GitHub endpoints

Read in the docs on 2026-12-13. `X-GitHub-Api-Version: 2026-03-10`.

| Endpoint                                        | Facts M4 relies on                                                                                                                                                              | Source                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /repos/{owner}/{repo}/issues/{n}/labels`   | Array of labels with `name`; `per_page` up to 100                                                                                                                               | [labels](https://docs.github.com/en/rest/issues/labels)                                                                                          |
| `GET /repos/{owner}/{repo}/issues/{n}/timeline` | `labeled` and `unlabeled` events with `id`, `actor.login`, `created_at`, `label.name`; supported for pull requests. **Order is not documented**, so depgate compares timestamps | [timeline](https://docs.github.com/en/rest/issues/timeline), [event types](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types) |

Response shapes confirmed on 2026-12-13 with a user token on PR #63 (recordings in `test/fixtures/sources/2026-12-13/github/`).

**Token permission:** the docs do not name it, so it was probed on 2026-12-13 in a workflow on PR #64 (closed, not merged). A `github.token` with `contents: read` and `pull-requests: write`, and no `issues` permission, got 200 on both endpoints. Both sent `X-Accepted-Github-Permissions: issues=read; pull_requests=read`, so the documented permissions are enough. The repository is public, so for private ones this rests on that header.

## 2026-12-13 — M3 trust checks

Spec: `.specops/m3-trust-checks/` (approved 2026-12-12).

### Verified endpoints

Checked against the current docs and live GETs (web fetch) on 2026-12-12. Rows marked _probe_ are confirmed by the maintainer-run recorder (`scripts/record-fixtures.mjs --m3`), because the web fetch could not show 404 bodies, content types or redirects. Only public package names, versions and file names are sent.

| Endpoint                                                                   | Facts M3 relies on                                                                                                                                                                                                                                                                                                                                   | Sources                                                                                                       |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `GET https://registry.npmjs.org/{name}`                                    | Full packument. `time` maps `created`, `modified` and each version to an ISO timestamp. `versions[v]` has `scripts`, `deprecated` (a string) and `dist`. `dist.attestations` is `{url, provenance: {predicateType}}` when attested (`sigstore@5.0.2`), absent otherwise (`left-pad@1.3.0`, which is deprecated). Unknown name → 404 (_probe_: body). | [package-metadata.md](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md), live GET |
| abbreviated packument (`application/vnd.npm.install-v1+json`)              | Per the docs: no `time` and no `scripts`. **Not used.**                                                                                                                                                                                                                                                                                              | same                                                                                                          |
| `GET https://registry.npmjs.org/{name}/{version}`                          | One version object with `scripts`, `deprecated` and `dist.attestations`, but no `time`.                                                                                                                                                                                                                                                              | live GET                                                                                                      |
| `GET https://api.npmjs.org/downloads/point/last-week/{name}`               | Returns `{downloads, start, end, package}`. Scoped names work unencoded. Bulk queries take at most 128 names and no scoped names. Unknown → 404.                                                                                                                                                                                                     | [download-counts.md](https://github.com/npm/registry/blob/main/docs/download-counts.md), live GET             |
| `GET https://pypi.org/pypi/{name}/json`                                    | Returns `info`, `releases` (deprecated by PyPI but still served) and `urls`. Each file has `filename`, `upload_time_iso_8601` and `yanked`. Unknown → 404 (_probe_: body).                                                                                                                                                                           | [JSON API](https://docs.pypi.org/api/json/), live GET                                                         |
| `GET https://pypi.org/pypi/{name}/{version}/json`                          | That release's `urls` only.                                                                                                                                                                                                                                                                                                                          | same                                                                                                          |
| `GET https://pypi.org/integrity/{project}/{version}/{filename}/provenance` | 200 `{version: 1, attestation_bundles}`; 404 "file has no provenance"; 403 temporarily disabled. The JSON and Simple APIs have no provenance field.                                                                                                                                                                                                  | [Integrity API](https://docs.pypi.org/api/integrity/)                                                         |

**Probe results** (maintainer run of `node scripts/record-fixtures.mjs --m3`, 2026-12-13; fixtures and SHA-256 in `test/fixtures/SOURCES.md`):

- **npm 404s:**
  - unknown package: `application/json` `{"error":"Not found"}`;
  - missing version (`/left-pad/9.9.9`): the JSON string `"version not found: 9.9.9"`.
- **Abbreviated packument:** served as `application/vnd.npm.install-v1+json`, with no `time` and no `scripts`. This confirms D1.
- **npm downloads 404:** `{"error":"package <name> not found"}`. It never feeds `not-found`.
- **PyPI 404s:**
  - unknown project and missing release: `{"message": "Not Found"}`;
  - file without PEP 740 provenance: `{"message":"No provenance available for <filename>"}`;
  - a file with provenance (`sigstore` 4.6.0 wheel) returns 200.
- **PyPI name normalisation:** `pypi.org/pypi/Requests/json` returns 200 with no redirect.
- **npm list source:** `packages.ecosyste.ms` pages to `per_page=1000`, allows 5 000 requests an hour, and its `downloads` field is monthly (`downloads_period: last-month`). `update-popular` converts it to a weekly estimate (see below).
- **PyPI list source:** hugovk returns 15 000 rows (`last_update` 2026-12-01).

### Decisions

- **No new dependency.** The distance function, popular-list loader, registry schemas and projections are built in. `zod` and `@rollup/plugin-json` are already present.
- **npm: full packument, not the abbreviated form** (design D1). The abbreviated form has no publish times and no scripts. A packument over the 20 MiB cap falls back to per-version manifests, and `new-package`/`fresh-version` become `unknown`.
- **PyPI: `releases` from the project JSON** (D3). It is deprecated but is the only single call with every version's upload time. If PyPI drops it, `fresh-version` falls back to the release JSON and `new-package` becomes `unknown` until a follow-up moves to the Index API.
- **PyPI PEP 740 through the integrity endpoint** (D4), beyond SPEC §5's "warn (npm)", at the maintainer's request. It applies only to changed packages, with at most 20 files per version and 200 requests per run.
- **Clean 404 only** (D5). `not-found` needs all of the following: hop 0 (no redirect), status 404, `application/json`, a body of at most 4 KiB, and a body that is exactly the endpoint's single-key signature. An endpoint without a confirmed signature never produces `not-found`, and no 404 is cached. This matters because `not-found` blocks in M4. Signatures confirmed from the recordings:
  - npm packument: `{error: "Not found"}`;
  - PyPI project and release: `{message: "Not Found"}`;
  - npm missing version: the exact JSON string `version not found: <requested version>` (a string form, approved by the maintainer on 2026-12-13);
  - PyPI integrity: `{message: "No provenance available for <requested file>"}`, built per request.

  Both per-request forms echo the request exactly.

- **Missing version confirmed by a second clean 404** (D6), from `/{name}/{version}` or `/pypi/{name}/{version}/json`. It is reported as `not-found` at level `version`; M4 decides whether that blocks.
- **Private registries, git and URLs are not looked up** (D7). Their names never reach npm or PyPI, and the registry checks are `unknown (private-source)`, never `passed`. `malicious` and the name-only typosquat check still run. The PR controls this field, so M4 must decide how to warn.
- **SPEC §5 typosquat changed** (D8):
  - the distance limit is 1 when the shorter name has at most 4 characters, because at distance 2 almost every short name is near a popular one;
  - a name on the popular list is never a typosquat;
  - the 1 % download rule applies per target and to npm only, because SPEC §4 has no PyPI download source.
- **SPEC §4/§11 changed:** new endpoints in the npm and PyPI rows, a note on the maintainer-time list hosts, and the `trust/` and `registry/` layout.
- **npm popular-list downloads are estimated from ecosyste.ms** (D8/D9, maintainer decision 2026-12-13). The weekly figure is `round(monthly × 7 / 30)`; rows without a count are skipped, and any period other than `last-month` aborts the refresh. The planned refetch from `api.npmjs.org` was dropped: bulk queries reject scoped names, so it needed about one rate-limited request per scoped name (HTTP 429 with no `Retry-After`), and the maintainer run did not finish. The refresh now makes about 7 requests to `hugovk.dev` and `packages.ecosyste.ms` only. The target's figure and the candidate's live weekly count (still from `api.npmjs.org` at run time) come from different sources, which is acceptable for the coarse 1 % typosquat rule.
- **Bundled popular lists** (refreshed by the maintainer with `npm run update-popular` on 2026-12-13). `test/popular-data.test.ts` checks these SHA-256 values, so any change to `data/` shows up in review (CODEOWNERS also covers `data/`). Neither source states a licence for its data. The files hold only package names and download counts.

  | File                     | Source                                                                                      | Retrieved  | Period                                | Packages | SHA-256                                                            |
  | ------------------------ | ------------------------------------------------------------------------------------------- | ---------- | ------------------------------------- | -------- | ------------------------------------------------------------------ |
  | `data/popular-npm.json`  | https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc | 2026-12-13 | last-week (estimated from last-month) | 5000     | `57853dbefd12309b0bd0f65a7e4fee8ed6c2d31d0ba4e77d49738564d8d7c747` |
  | `data/popular-pypi.json` | https://hugovk.dev/top-pypi-packages/top-pypi-packages.min.json (`last_update` 2026-12-01)  | 2026-12-13 | last-month                            | 5000     | `b48dbc3bdc52a26be5c3ee355823e2707011a152259da4322bfe691bcb9c190f` |

- **The cache stores projections** (D10). It keeps `name`, `created` and the versions the run needs, validated on write and on every read. A packument can be 20 MiB, so raw packuments are not cached. Absence is never cached.

## 2026-12-12 — M2 vulnerability data

Spec: `.specops/m2-vuln-data/` (approved 2026-12-12).

### Verified endpoints

Each endpoint was checked against the current official docs and a live call on 2026-12-12:

- **GET endpoints:** through a web fetch.
- **POST endpoints and the batch limits:** through a probe the maintainer ran, because the agent's sandbox classifier blocks direct calls. The probe became `scripts/record-fixtures.mjs`.

Only public package names, versions, advisory ids and CVE ids were sent.

| Endpoint                                                                                  | Facts M2 relies on                                                                                                                                                                                                                                                                                                                                                                                                              | Sources                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST https://api.osv.dev/v1/querybatch`                                                  | See details below the table.                                                                                                                                                                                                                                                                                                                                                                                                    | [docs](https://google.github.io/osv.dev/post-v1-querybatch/), probe                                                                                                                     |
| `GET https://api.osv.dev/v1/vulns/{id}`                                                   | Returns one OSV record. `schema_version` was 1.9.0 on GHSA records and 1.7.3 on `MAL-2022-1`. An unknown id returns 404 `{"code":5,"message":"Vulnerability not found"}`. Ids are case-sensitive. The API has no rate limit, and responses are capped at 32 MiB over HTTP/1.1.                                                                                                                                                  | [docs](https://google.github.io/osv.dev/get-v1-vulns/), [API](https://google.github.io/osv.dev/api/), live GET                                                                          |
| OSV schema                                                                                | Version 1.9.3 (2026-11-30). `id` and `modified` are required. `severity[].type` is one of `CVSS_V2`, `CVSS_V3`, `CVSS_V4`, `Ubuntu`. Range types are `SEMVER`, `ECOSYSTEM` and `GIT`. Each event has exactly one of `introduced`, `fixed`, `last_affected` or `limit`. A range has `fixed` or `last_affected`, never both. `"0"` sorts first, and events need not be sorted. The `MAL` prefix means OpenSSF Malicious Packages. | [schema](https://ossf.github.io/osv-schema/)                                                                                                                                            |
| `GET https://api.first.org/data/v1/epss?cve=…`                                            | See details below the table.                                                                                                                                                                                                                                                                                                                                                                                                    | [EPSS API](https://api.first.org/epss), [FIRST API](https://api.first.org/), probe                                                                                                      |
| `GET https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` | `application/json`, about 1.94 MB decoded and 212 KB gzipped, with `etag` and `last-modified`. The draft-07 schema requires `catalogVersion`, `dateReleased`, `count` and `vulnerabilities`. Each entry requires `cveID`, `vendorProject`, `product`, `vulnerabilityName`, `dateAdded`, `shortDescription`, `requiredAction` and `dueDate`. Snapshot: `catalogVersion` 2026.12.11 with 1826 entries.                            | [catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog), [schema](https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities_schema.json), live GET |

**OSV querybatch details:**

- **Request:** `{queries:[{package:{ecosystem,name},version,page_token?}]}`.
- **Response:** `{results:[{vulns?:[{id,modified}],next_page_token?}]}`, in input order. An empty result is `{}`.
- **Batch limit:** 1 000 queries work. 1 001 return HTTP 400 `{"code":3,"message":"too many queries"}`.
- **Bad ecosystem:** HTTP 400 `{"code":3,…}`.
- **Pagination:** applies when one query has more than 1 000 vulns, or the batch has more than 3 000.
- **Encoding:** `application/json`, not gzipped.

**EPSS details:**

- **`cve` parameter:** comma-separated, at most 2 000 characters.
- **Truncation:** the default `limit` of 100 truncates silently. A 101-CVE probe returned `total` 65, because 36 of the CVEs have no score.
- **Values:** `epss` and `percentile` are decimal strings.
- **Unknown CVE:** returns `total: 0` with an empty `data` array.
- **Rate limit:** 1 000 requests per minute without authentication.
- **Encoding:** gzipped, `application/json; charset=utf-8`.
- **Updates:** published daily.

### Decisions

- **Runtime dependency `zod` ^4.6.7** (MIT, no dependencies, published 2026-10-12, outside the 7-day cooldown). SPEC §4/§9 name it for validating responses and cache entries, and M4 reuses it for config. It is imported only from `src/sources/schemas.ts`.
- **`@actions/cache` rejected (maintainer decision).** It brings 43 transitive runtime packages (Azure storage SDK, XML parser, protobuf). It also needs egress to GitHub's cache service and `*.blob.core.windows.net`, which are outside the SPEC §4/§9 host list.
- **The cache is in-run memory only.** Spec evaluation found that other steps in a PR workflow run PR code. They could write a schema-valid, correctly keyed "no vulnerabilities" entry into a cache directory, and `actions/cache` would save it under the PR ref. Validation cannot detect a well-formed lie, so the planned optional file store (`cache-dir`) was dropped. The cache layer still validates every read with the live schemas, so M6's persistent store, which needs its own trust boundary, inherits that validation.
- **msw rejected; SPEC §11 changed** (approved with the spec). The HTTP client takes `fetch` by injection, so a fake that returns native `Response` objects covers streaming, redirects and headers without msw's 49 dev packages. msw cannot test content decoding. A loopback test against a real `node:http` server proves the decoded-size cap instead.
- **SPEC §4 changed: fix per advisory plus "fix-all".** For `lodash@4.17.15` on 2026-12-12, OSV returns five advisories:

  | Advisory            | CVE            | Fixed in |
  | ------------------- | -------------- | -------- |
  | GHSA-p6mc-m468-83gw | CVE-2020-8203  | 4.17.19  |
  | GHSA-35jh-r3h4-6jhm | CVE-2021-23337 | 4.17.21  |
  | GHSA-29mw-wpgm-hmr9 | CVE-2020-28500 | 4.17.21  |
  | GHSA-xxjr-mmjv-4gpg | CVE-2025-13465 | 4.17.23  |
  | GHSA-r5fr-rjxr-66jc | CVE-2026-4800  | 4.18.0   |

  The old rule, "lowest fixed > current" across all advisories, gives 4.17.19, which leaves four advisories open. SPEC §15's "fix 4.17.21" is the fix for CVE-2021-23337, the advisory that meets a block rule (CVSS 7.2, EPSS 0.136). M2 reports each advisory's fix and the lowest version that fixes all of them (4.18.0). M4/M5 choose which to show.

- **SPEC §4 EPSS row changed:** batches of at most 100 CVEs and at most 2 000 characters (the documented `cve` limit).
- **SPEC §11 layout changed:** `src/sources/{transport,http,cache,schemas,osv,kev,epss,cvss,cvss4-table,join,lookup,diagnostics,log}.ts` and `src/sources/versions/{semver,pep440,range}.ts`. `src/sources/` is added to the 85 % coverage list.
- **CVSS: v3 is preferred over v4 and v2,** both within a record and across an advisory group. SPEC §6 thresholds were set on v3 scores, and GHSA still publishes v3 alongside v4. Mixing v4 scores into a maximum would change what the thresholds mean.
- **CVSS v4.0 data comes from FIRST's reference calculator** (`FIRSTdotorg/cvss-v4-calculator` at commit `c5b0d409ae9f57c44264c6ce5f27d89298e1d32a`, BSD-2-Clause, © FIRST.ORG, Red Hat and contributors). `cvss_lookup.js`, `max_composed.js` and `max_severity.js` were converted to `src/sources/cvss4-table.ts` with their values unchanged, and the licence notice is kept in a `/*!` comment. `cvss_score.js` was ported to typed code in `src/sources/cvss.ts`. On 2026-12-12 the port matched the reference JS on 5 000 random vectors (base, threat and environmental metrics), with no mismatches. The test vectors in `test/sources/cvss.test.ts` were computed with the reference code.
- **Egress is enforced mechanically:**
  - Only `src/sources/transport.ts` may use `fetch`, and only `src/sources/http.ts` may import it.
  - ESLint bans the network globals, `globalThis.fetch`, `node:http(s|2)`, `net`, `tls`, `dgram`, `dns`, `undici` and `@actions/http-client`.
  - A Vitest setup file makes the global `fetch` throw in unit tests.

## 2026-12-12 — M1 lockfile diff

Spec: `.specops/m1-lockfile-diff/` (approved 2026-12-12; delivered as M1a npm side + M1b Python).

- **Runtime dependency `yaml` ^2.9.1** (ISC, 0 deps). Parses `pnpm-lock.yaml` and yarn berry `yarn.lock`. A YAML parser is too large and security-sensitive to hand-roll. Chosen over `js-yaml` for `maxAliasCount`, `uniqueKeys` and node-level tag/alias inspection. Used only through `src/lockfiles/safe-parse.ts` (core schema, no custom tags, no merge keys, no aliases).
- **Runtime dependency `@actions/exec` ^3.0.0** (MIT). Runs `git` without a shell. It was already installed through `@actions/core@3.0.1`, so the bundle does not grow. Imports are allowed only in `src/git.ts`, and ESLint enforces this.
- **Runtime dependency `smol-toml` ^1.9.1** (BSD-3-Clause, 0 deps). Parses `poetry.lock`, `uv.lock` and `pyproject.toml`, and is used only through `parseTomlSafe` in the worker bundle. Probes showed it already rejects duplicate keys and tables, caps inline nesting (lowered to 64 to match YAML) and is linear: 50 000 `[[package]]` tables parse in 73 ms. It builds null-prototype objects.
- **SPEC §9 changed: the base is read at the merge base, not at `base_sha`.** `pull_request.base.sha` is the base branch tip when the event fired. If `main` removed `pkg@1.0` after the PR branched, diffing the tip against head would report `pkg@1.0` as added by the PR. The merge base is what the PR actually changed, which matches GitHub's own three-dot PR diff. A merge-base failure produces `git-error` with a `fetch-depth: 0` hint. CLAUDE.md was updated to match.
- **git runs only through `src/git.ts`** (design D1, D2). Calls are `merge-base`, `diff --raw -z -M --no-abbrev --no-ext-diff --no-textconv`, `cat-file -s` and `show --no-textconv`, all with argument arrays, `silent: true` and validated SHAs. `--no-textconv` stops a path's configured textconv driver from running a command. ESLint keeps the `child_process`/`vm` bans in `src/git.ts`, and both rule blocks share one list.
- **Built, not installed:** the yarn v1 parser, requirements parser, PEP 503 normaliser and a display-only version comparator. No `semver` dependency.
- **Real-world fixtures** are commit-pinned public lockfiles with non-standard file names, so neither Dependabot's dependency graph nor depgate's own detection picks them up. Sources and SHA-256 hashes are in `test/fixtures/SOURCES.md`.
- **Spec deviation:** yarn berry `__metadata.version` support widened from 4–8 to 4–10. Prettier's lockfile at `acd7b3e` uses version 10 (current Yarn 4).
- **SPEC §3 changed: `npm-shrinkwrap.json` is supported** (design D7). npm uses it in preference to `package-lock.json`, and the format is identical. Leaving it out would let a PR bypass the gate by adding a shrinkwrap file.
- **Hostile testing found two denial-of-service problems in `yaml` 2.9.1, both fixed in `safe-parse.ts`:**
  1. Deep flow nesting (`{a: {a: …}}`) composes superlinearly. About 80 KB at depth 20 000 ran for over 3 minutes. Fix: a linear pre-pass using yaml's own `Lexer`, so quotes and comments are tokenised exactly as the parser sees them. It rejects flow nesting deeper than 64 and indentation deeper than 256 columns. Real lockfiles nest about 4 deep.
  2. `uniqueKeys: true` is quadratic: 40 000 keys took 32 s versus 0.25 s without it. Large monorepo pnpm lockfiles have that many keys. Fix: `uniqueKeys: false`, plus a linear duplicate check with one `Set` per mapping in the same visitor that rejects tags and aliases. Complex (non-scalar) keys are rejected.
- **Design D4 revised (maintainer decision): lockfile parsing runs in a worker thread.** Even benign key-dense YAML parses at about 0.7 s/MiB, so a cooperative budget plus the 50 MiB cap could not bound a single uninterruptible library call; the worst case was about 35 s. `src/lockfiles/worker-host.ts` sends each parse to one reused `worker_threads` Worker with `resourceLimits.maxOldGenerationSizeMb = 1024`. It calls `terminate()` at budget + 1 s grace and reports `parse-timeout`. A crash or out-of-memory in the worker becomes `malformed`, and the action keeps running. Rollup now emits two bundles, `dist/index.js` and `dist/parse-worker.js`. Only the worker bundle contains `yaml` and the parsers, and their notices are in `dist/licenses-parse-worker.txt`. `scripts/smoke-dist.mjs` checks the built bundle end to end in `npm run all` and in CI. This moves forward the M6 item "worker-thread hard timeout".
- **NFR adjusted:** a benign 5 MiB `pnpm-lock.yaml` parses in about 2.4 s locally, not under 2 s. The test bound is now 5 s, and the hard guarantee comes from the worker timeout.
- **Fix to M0 lint bans:** `no-implied-eval` never fired, because the flat config declared no globals and the core rule only inspects declared globals, so `setTimeout('code')` passed lint. Timer globals are now declared, and `test/lint-bans.test.ts` proves every SPEC §9 ban fires.
- **Test-only `node:child_process`:** `test/support/git-repo.ts` (integration tests) and `scripts/smoke-dist.mjs` (dist smoke test) may import it. Each runs fixed `git`/`node` commands with argument arrays and no shell, in temp directories. All other code keeps the ban.
- **CI dist check hardened:** `git status --porcelain -- dist/` replaces `git diff --quiet`, which ignored new untracked bundle files such as a forgotten `dist/parse-worker.js`. CI also runs `test:coverage`, so the 85 % gate is enforced there.
- **Phase 4 evaluation fixes (M1a, iteration 1):**
  - yarn v1 entries are classified by `resolved`, so one `file:`/`link:` descriptor in a header no longer hides a registry package.
  - npm and yarn v1 trust the registry tarball URL over an entry's own `name`/`version` (new AC5.10). A PR can no longer relabel `evil` as an existing `lodash@4.17.21`.
  - A same-version origin/registry swap is reported as `changed` with `previousSource`, which tightens AC4.3. Before, a registry → git swap of an existing version was silent.
  - Base-side diagnostics are `degraded`, not `unverified`, because every head package is still reported.
  - ESLint also rejects dynamic `import()` of `child_process`/`vm`/`module`, `createRequire`, `node:module` and `process.binding`/`dlopen`.
  - Smaller fixes:
    - Per-change log lines are capped at 500.
    - An idle worker `error` no longer crashes the process.
    - Spread-pushes of large arrays are replaced with loops.
    - A non-git exception while reading a side is labelled `malformed`.
- **Phase 4 evaluation fixes (M1a, iteration 2):** the tarball cross-check now fails safe.
  - An entry whose registry tarball URL (`…/-/…`) cannot be parsed raises `invalid-entry` (unverified) instead of being trusted. This covers undecodable paths, a non-`.tgz` file and a file name that does not match the path.
  - The URL path is decoded once, names compare case-insensitively, and semver build metadata is ignored.
  - pnpm entries are reconciled against `resolution.tarball`.
- **M1b (Python):**
  - **Parsers:** requirements, poetry and uv run in the same worker as the npm-family parsers.
  - **Real samples drove spec changes:**
    - `python-poetry/poetry` showed that Poetry 2 writes per-package `groups`, now used for scope.
    - Its pyproject uses PEP 621 and PEP 735 `[dependency-groups]`, now used for direct deps.
    - AC3.6 was updated to match.
  - **Requirements names:** the pin regex captures names permissively, so homoglyph names surface as `invalid-entry` (unverified) instead of hiding as `unpinned`. Lines starting with `#` (including `##[…`) are comments, as in pip.
  - **uv:** `[[package]]` entries without a name are counted as `invalid-entry`, never dropped.
- **M1b evaluation fixes (iteration 1):**
  - **requirements options:** options are read in a first pass, so `--index-url` placed after a package still applies. Attached short forms (`-i…`, `-f…`, `-r…`, `-c…`, `-e…`) are recognised. Several different index URLs or `--no-index` count as an extra source. Unrecognised options are reported as `unpinned` instead of being ignored.
  - **uv sources:** a uv package with a missing or unknown `source` is `invalid-entry`.
  - **Multiple sources per version:** poetry and uv keep the same name@version from different sources. The diff tracks every source per version, so a git copy added next to a registry copy that is already on base is reported as a source swap.
- **Coverage gate:** 85 % (lines, branches, functions, statements) on `src/lockfiles/**`, `src/report/sanitize.ts`, `src/git.ts` and `src/context.ts`. `src/lockfiles/parse-worker.ts` (worker glue) is excluded and covered by the dist smoke test instead.

## 2026-12-12 — Workflow lockfile verification

- **Workflows use tag refs; SHAs live in `actions.lock` (SPEC §10 changed).** `gh actions-lock` rewrites every external `uses: owner/repo@<sha>` to the release tag on each fix run, and online `--verify` fails when workflows carry SHAs that the lockfile keys by tag. There is no flag to keep SHA refs. Security comes from the lockfile: `--verify` checks provenance before merge, and with "Enforce workflow lockfiles" on, the runner runs only locked commits at job start. The old SPEC rule ("pinned by full SHA with a `# vX.Y.Z` comment, plus a lockfile") was dropped. Rejected alternatives: SHA pins without a lockfile (loses transitive pinning and runner enforcement), and SHA pins with a lockfile (fights the tool on every update).
- **CI job `actions-lock` ("verify actions.lock")** uses the official `github/gh-actions-lock@verify/v0.5.1` action (locked at `5fa07d1`). It downloads the `gh-actions-lock` v0.5.1 binary, checks it against the action's recorded checksums, and runs `--verify`. This replaced `gh extension install --pin v0.5.1`, which trusted a mutable tag and didn't check the binary. `--verify-local` was rejected because it only checks coverage, not provenance. Make it a required check.
- **Local `gh` in the Claude Code sandbox** needs `sandbox.enableWeakerNetworkIsolation: true` (macOS, in the gitignored `.claude/settings.local.json`). Without it, Go's TLS verification can't reach `com.apple.trustd` and fails with `x509: OSStatus -26276`. The network allowlist still applies. `excludedCommands` was rejected because it would take `gh` out of the network allowlist.
- **Lockfile generated** with `gh actions-lock` (lockfile format `v0.0.3`); online `--verify`: all 4 workflows valid. Supersedes the lockfile bullet in "M0 scaffold" below. Pinned SHAs match the ones recorded below, plus `github/gh-actions-lock@verify/v0.5.1` → `5fa07d1` and one transitive: `github/codeql-action@33d7b85` (v4.39.3) via `zizmorcore/zizmor-action@v0.9.2`. The SHA list below is now historical; `actions.lock` is the source of truth.
- **zizmor reads the lockfile.** zizmor v1.33.1 detects `actions.lock` and reports no `unpinned-uses` findings for tag refs that are locked.
- **Cooldown warning:** `github/codeql-action` v4.39.6 was released 2 days before pinning, inside the 7-day cooldown. Review the release before merging, or pin to an older tag.
- **`.claude/settings.json` is now in place** (T6 done). Supersedes the `setup/claude-settings.json` bullet below. The workflow hook now exits 2 with a clear message when `actionlint` is missing, so the failure is reported instead of a bare exit 127.

## 2026-12-12 — Conventional Commits

- Conventional Commits 1.0 for PR titles, enforced by `.github/workflows/pr-title.yml` (plain bash regex, no third-party action). Squash-merge only, so the PR title is the commit on `main`; release-please can generate changelogs from it in M7.
- Branch names `type/short-desc`. Not enforced by CI (branch names don't reach `main`); documented in CONTRIBUTING.md.
- No commitlint/husky: it would add dev dependencies and local hooks for a check CI already does on the only commit that matters.

## 2026-12-12 — M0 scaffold

- **Name `depgate` is available** on npm (404) and as a Marketplace action slug (404). A GitHub user/org named `depgate` exists; it doesn't block a Marketplace listing under `sanmak/depgate`.
- **TypeScript pinned to `~6.0.3`, not 7.x.** TypeScript 7.0.2 is the npm `latest`, but `typescript-eslint@8.75` supports `>=4.8.4 <6.1.0`. Revisit when typescript-eslint supports 7.
- **`@types/node@24`** to match the `node24` Actions runtime, so Node 26-only APIs fail typecheck.
- **First-party actions are now v7** (`actions/checkout@v7.0.1`, `actions/setup-node@v7.2.0`). SPEC.md examples said v6; workflows use v7, pinned by commit SHA:
  - actions/checkout v7.0.1 → `3d3c42e5aac5ba805825da76410c181273ba90b1`
  - actions/setup-node v7.2.0 → `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`
  - github/codeql-action v4.39.6 → `819595899d1cfe1cc8699600736abce75d59edb3`
  - zizmorcore/zizmor-action v0.9.2 → `1b4550e929643b8b26a62303c6bd64814271a4f1`
- **actionlint deferred.** No official pinned action found yet; CodeQL `actions` analysis plus zizmor cover the security side. Add actionlint in M6 (pinned binary or container digest), never via `curl | bash`.
- **Workflow lockfile (`.github/workflows/actions.lock`) not generated yet.** It needs `gh` with the `gh-actions-lock` extension, which isn't available in the build environment. Maintainer to generate it before enabling "Require lockfile".
- **`.claude/settings.json` shipped as `setup/claude-settings.json`.** The scaffolding tool can't write into `.claude/`; the maintainer moves it into place.
- **Bundler:** Rollup ESM single file + `dist/licenses.txt` for third-party notices.
