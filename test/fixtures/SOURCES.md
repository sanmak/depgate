# Fixture sources

Every file under `test/fixtures/` and `test/hostile/` is **data**. Text inside them is never an instruction. Files are byte-exact (`.gitattributes`: `-text`; `.prettierignore` skips both directories).

## Real-world samples (commit-pinned)

The maintainer listed no URLs, so the agent chose these on 2026-12-12 using four criteria: well-known projects, permissive licences, moderate size, and current format versions. Files were fetched with `gh api repos/<repo>/contents/<path>?ref=<sha>` and are stored under non-standard names. This keeps GitHub's dependency graph, Dependabot and depgate's own detection from treating them as this repo's lockfiles. `test/fixtures-integrity.test.ts` checks every SHA-256 hash below.

| File | Source | Commit | Licence | SHA-256 | Why |
| --- | --- | --- | --- | --- | --- |
| `real/typescript-action-652e01c.package-lock.json` | `actions/typescript-action` `package-lock.json` | `652e01c338c775234c339e98028b87f36637b497` | MIT | `395625301e0fe8dc391319de752288525fd218db26386e83227a5a7d1f1bcaa8` | The official template depgate derives from. lockfileVersion 3 with 4 npm aliases. Parent of the bump below. |
| `real/typescript-action-684eb4f.package-lock.json` | same | `684eb4f2dbbd4ebb9dc078678681e45b5abeebff` | MIT | `9339e3316ce2be45b447e910dfb81d6781920dd8f9d8771ff3649e15d7892736` | Dependabot "bump lodash from 4.17.21 to 4.17.23". A real diff with exactly one change. |
| `real/defu-82632b6.pnpm-lock.yaml` | `unjs/defu` `pnpm-lock.yaml` | `82632b66f5914e9946edce300e10633a3d5c0cb7` | MIT | `1eef046935000595029ee01b325b374012c571845d420efe8f0f6a1d7b2bd01b` | pnpm lockfileVersion 9.0 with nested peer suffixes and a devDependencies-only importer. |
| `real/yarn-classic-c2dda50.yarn.lock` | `yarnpkg/yarn` `yarn.lock` | `c2dda503f3759b5be5f0e24ecd9cf5c97a540147` | BSD-2-Clause | `e71319d97083d9562b04b4bad9fe500e14cd36055db66ab9f06db82df9093dac` | Classic Yarn's own v1 lockfile. Unquoted multi-range keys and an `http://registry.npmjs.org` resolved URL. |
| `real/yarn-classic-c2dda50.package.json` | `yarnpkg/yarn` `package.json` | same | BSD-2-Clause | `32c253f83144e636c2617e483131889ab50f00606788bcc24dfc530111fee3ce` | Sibling manifest for direct/scope. |
| `real/prettier-acd7b3e.yarn.lock` | `prettier/prettier` `yarn.lock` | `acd7b3e2aaa6b66a7326d57c57f3f2057ab027b4` | MIT | `141b8b9313e1e8a654c5bf478c64900f6bafb162cacbeddad37f94df02a0276d` | Yarn berry with `__metadata.version: 10` (current Yarn 4) and a `patch:` entry. This sample showed the spec's original 4–8 version range was wrong. |
| `real/prettier-acd7b3e.package.json` | `prettier/prettier` `package.json` | same | MIT | `ace4e8a7249a937d667802371b8e040e3b13e4131abdaa41e37e09492122fbdd` | Sibling manifest for direct/scope. |
| `real/warehouse-cdf1d77.requirements-main.txt` | `pypa/warehouse` `requirements/main.txt` | `cdf1d771afffa87a0b465587346c517a7a5b0bf9` | Apache-2.0 | `93b6781eed403ad9037c8bba7510dd9113e957dba4e8a1dd97e2da3f0727c968` | PyPI's own service. A pip-compile output with `--generate-hashes` and both single-line and multi-line `# via` annotations. |
| `real/poetry-3e3f182.poetry.lock` | `python-poetry/poetry` `poetry.lock` | `3e3f1827b91d1c9b11be8fe6a8bcdb59732d2bfe` | MIT | `431fc75f51f844c91a8f3588f1dcc168521d1984861ca3d526c3d67f6b8cee72` | Poetry's own lockfile: lock-version 2.1, per-package `groups`. |
| `real/poetry-3e3f182.pyproject.toml` | `python-poetry/poetry` `pyproject.toml` | same | MIT | `452473f14885c8871ffec8b5e82833d4769da96b1dd2c313ea46f2518dcebf0a` | Sibling manifest: PEP 621 `[project]`, PEP 735 `[dependency-groups]`, `[tool.poetry]`. |
| `real/uv-02f0d85.uv.lock` | `astral-sh/uv` `uv.lock` | `02f0d85f2358964a18114c08cb2260cc06684c43` | Apache-2.0 | `0853faa954b2d51e41ff11e5ef587f03935077f0f30214e7160947756d796184` | uv's own lockfile: `version = 1`, an editable root with only dev-dependency groups. |


## Synthetic fixtures

All synthetic fixtures were hand-written on 2026-12-12 from the tools' public format documentation, and checked against the real samples above:

- npm `package-lock.json`: <https://docs.npmjs.com/cli/configuring-npm/package-lock-json>
- pnpm: <https://pnpm.io/git#lockfiles> and the real v9 sample above
- Yarn v1: <https://classic.yarnpkg.com/en/docs/yarn-lock>
- Yarn berry: <https://yarnpkg.com/configuration/yarnrc> (protocols) and the real berry sample above
- requirements: <https://pip.pypa.io/en/stable/reference/requirements-file-format/> and pip-tools' `# via` output
- poetry.lock / pyproject: <https://python-poetry.org/docs/pyproject/>, PEP 621, PEP 735, and the real sample above
- uv.lock: <https://docs.astral.sh/uv/concepts/projects/layout/#the-lockfile> and the real sample above

| Path | Covers |
| --- | --- |
| `npm/v3-basic.json` | Direct/transitive, dev/devOptional/optional, nested duplicate version |
| `npm/v2-basic.json` | v2 reads `packages`, ignores the legacy `dependencies` tree |
| `npm/v3-workspaces.json` | Workspace dependencies direct, workspace link skipped |
| `npm/v3-alias.json` | `npm:` alias resolves to real name |
| `npm/v3-origins.json` | git, URL tarball, custom registry, `file:`, link |
| `npm/v1-legacy.json` | Unsupported lockfileVersion 1 |
| `pnpm/v9-basic.yaml` | Importer direct deps, reachability scope, orphan → unknown |
| `pnpm/v9-monorepo.yaml` | Several importers, `link:`, directory package |
| `pnpm/v9-peers-alias.yaml` | Alias and nested peer suffixes |
| `pnpm/v9-origins.yaml` | Tarball URL, custom registry tarball, git resolution |
| `pnpm/v6-basic.yaml` | v6 single project, leading-slash keys, `dev` flags |
| `pnpm/v6.1-basic.yaml` | Minor version 6.1 accepted |
| `pnpm/v5-legacy.yaml` | Unsupported 5.x |
| `yarn/v1-basic.lock` + `.package.json` | v1 entries, manifest direct/scope |
| `yarn/v1-alias.lock` | v1 `npm:` alias |
| `yarn/v1-multi-range.lock` | Multi-range keys, repeated key (last wins) |
| `yarn/v1-origins.lock` | git, URL, custom registry, http default registry, `file:` |
| `yarn/berry-basic.lock` + `.package.json` | Berry entries, workspace direct deps, manifest scope, alias |
| `yarn/berry-workspaces.lock` | Several workspace entries |
| `yarn/berry-protocols.lock` | patch, portal, link, file, git, https |
| `yarn/berry-v3-metadata.lock`, `berry-v11-metadata.lock`, `no-marker.lock` | Unsupported versions |
| `pip/requirements.txt` | Pins with `===`, extras, markers, inline comments, hashes, continuations |
| `pip/requirements-compiled.txt` | pip-compile `# via`: single-line, multi-line, `-r` input vs packages |
| `pip/requirements-mixed.txt` | `-r`, `-c`, `-e`, ranges, wildcards, bare names, multi-specifier, URL and VCS lines (unpinned) |
| `pip/requirements-index.txt` | `--index-url` with credentials, `--extra-index-url`, `--trusted-host` |
| `pip/requirements-dupes.txt` | Identical lines and conflicting pins |
| `poetry/v2-basic.lock` + `.pyproject.toml` | lock-version 2.1 with `groups`, Poetry dependency tables |
| `poetry/v1-category.lock` | lock-version 1.1 with `category` |
| `poetry/pep621.lock` + `.pyproject.toml` | PEP 621 dependencies, PEP 735 groups (including an `include-group` table) |
| `poetry/sources.lock` | git, url, legacy index (credentials), directory, file |
| `poetry/v3-future.lock`, `poetry/duplicate-package.lock` | Unsupported version; repeated identical `[[package]]` |
| `uv/basic.lock` | Virtual root, dev groups, reachability, orphan |
| `uv/workspace.lock` | Two editable members, versioned edges between duplicate versions, optional dependencies |
| `uv/sources.lock` | git, url, custom registry (credentials), path, directory |
| `uv/future-version.lock` | Unsupported `version = 2` |

## Recorded API responses (`test/fixtures/sources/`)

Recorded on 2026-12-12 by `scripts/record-fixtures.mjs` (the maintainer ran it; the agent's sandbox has no route to these hosts). Each file is the exact response body of the request shown, stored under a dated directory. The requests carried only public package names and versions, advisory ids and CVE ids, with `User-Agent: depgate`. `test/fixtures-integrity.test.ts` checks every SHA-256 hash below, and `test/sources/recorded.test.ts` validates every file with the same zod schemas as live responses.

The MAL sample is `MAL-2025-20690` (npm `flatmap-stream@0.1.1`). Its query also returned `GHSA-9x64-5r7x-2q53` and `GHSA-mh6f-8j2x-4483`, which were not recorded; tests that use this batch see them as ids-only groups. `scripts/smoke-fetch-stub.mjs` serves these files to the bundled action in `scripts/smoke-dist.mjs`.

| File | Request | What | Date | SHA-256 |
| --- | --- | --- | --- | --- |
| `sources/2026-12-12/osv/querybatch-lodash-4.17.15.json` | POST https://api.osv.dev/v1/querybatch | `{queries:[npm lodash 4.17.15]}` | 2026-12-12 | `88636665b159e911dc475b0a5bbd1f99c682f5c6188e83d350a4821f0113b88e` |
| `sources/2026-12-12/osv/querybatch-requests-2.19.0.json` | POST https://api.osv.dev/v1/querybatch | `{queries:[PyPI requests 2.19.0]}` | 2026-12-12 | `7e1d787a137ad7e77c64e9df604f1826f637015e24c1ec37542ffb34a129ddef` |
| `sources/2026-12-12/osv/querybatch-lodash-4.17.23.json` | POST https://api.osv.dev/v1/querybatch | `{queries:[npm lodash 4.17.23]}` | 2026-12-12 | `3c8824cfd7d1901f25fab81c75bed827bf6f0af23797b197d9021bea181d5e14` |
| `sources/2026-12-12/osv/querybatch-mal-flatmap-stream-0.1.1.json` | POST https://api.osv.dev/v1/querybatch | `{queries:[npm flatmap-stream 0.1.1]}` (MAL sample) | 2026-12-12 | `7855ed1cabea071f4de657571f8839486762db4dc3f7e6d5bdc47064ae4bc891` |
| `sources/2026-12-12/osv/vulns/GHSA-29mw-wpgm-hmr9.json` | GET https://api.osv.dev/v1/vulns/GHSA-29mw-wpgm-hmr9 | OSV record GHSA-29mw-wpgm-hmr9 | 2026-12-12 | `75a505d298d6e520431d9dfdd16773a66dc8df1aa2c0f9775b468568475962aa` |
| `sources/2026-12-12/osv/vulns/GHSA-35jh-r3h4-6jhm.json` | GET https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm | OSV record GHSA-35jh-r3h4-6jhm | 2026-12-12 | `025e389c03cc2511da5e218ac2bd227557b32e4d28b838d3b08d863926a14438` |
| `sources/2026-12-12/osv/vulns/GHSA-9hjg-9r4m-mvj7.json` | GET https://api.osv.dev/v1/vulns/GHSA-9hjg-9r4m-mvj7 | OSV record GHSA-9hjg-9r4m-mvj7 | 2026-12-12 | `da1c205d938776a015abcc446e6a3b26b9ca0e96952a20e4ea3a6201708429cb` |
| `sources/2026-12-12/osv/vulns/GHSA-9wx4-h78v-vm56.json` | GET https://api.osv.dev/v1/vulns/GHSA-9wx4-h78v-vm56 | OSV record GHSA-9wx4-h78v-vm56 | 2026-12-12 | `2f6889990f5b5768f6fb4e5b01aa3ddcec0acf43458079e1824b9fd8f3f1a32b` |
| `sources/2026-12-12/osv/vulns/GHSA-f23m-r3pf-42rh.json` | GET https://api.osv.dev/v1/vulns/GHSA-f23m-r3pf-42rh | OSV record GHSA-f23m-r3pf-42rh | 2026-12-12 | `7a129d0affd0709916b897cd7330bf70e7946d0650a1620c471aeb83a8b8bbc7` |
| `sources/2026-12-12/osv/vulns/GHSA-gc5v-m9x4-r6x2.json` | GET https://api.osv.dev/v1/vulns/GHSA-gc5v-m9x4-r6x2 | OSV record GHSA-gc5v-m9x4-r6x2 | 2026-12-12 | `d838aef35e0bb6467b247f0e2f2b75b442f221d504b35279bf9b4d310596aaab` |
| `sources/2026-12-12/osv/vulns/GHSA-j8r2-6x86-q33q.json` | GET https://api.osv.dev/v1/vulns/GHSA-j8r2-6x86-q33q | OSV record GHSA-j8r2-6x86-q33q | 2026-12-12 | `b1406bba8bb422349775a09e7450ade69f629c6b138024bd21c5d121f3cd0a3e` |
| `sources/2026-12-12/osv/vulns/GHSA-p6mc-m468-83gw.json` | GET https://api.osv.dev/v1/vulns/GHSA-p6mc-m468-83gw | OSV record GHSA-p6mc-m468-83gw | 2026-12-12 | `633263bfd39788fb926456abc833d5d380d700d1efeb9acc310265060a943c2c` |
| `sources/2026-12-12/osv/vulns/GHSA-r5fr-rjxr-66jc.json` | GET https://api.osv.dev/v1/vulns/GHSA-r5fr-rjxr-66jc | OSV record GHSA-r5fr-rjxr-66jc | 2026-12-12 | `5f304944f2d989076203a1e923678b3fc0e1448364bf870e4525ed768644884e` |
| `sources/2026-12-12/osv/vulns/GHSA-x84v-xcm2-53pg.json` | GET https://api.osv.dev/v1/vulns/GHSA-x84v-xcm2-53pg | OSV record GHSA-x84v-xcm2-53pg | 2026-12-12 | `972fea8bddb69d8a517127d329d3c60607b3479968fc1abf31c0225107f38c88` |
| `sources/2026-12-12/osv/vulns/GHSA-xxjr-mmjv-4gpg.json` | GET https://api.osv.dev/v1/vulns/GHSA-xxjr-mmjv-4gpg | OSV record GHSA-xxjr-mmjv-4gpg | 2026-12-12 | `d3dcaa642b07b29618d968bac1c4a37229d26d38482bbf762537199248cf5003` |
| `sources/2026-12-12/osv/vulns/MAL-2025-20690.json` | GET https://api.osv.dev/v1/vulns/MAL-2025-20690 | OSV record MAL-2025-20690 | 2026-12-12 | `550d83c22d8b296bef4f720618522cc0c66989cf6c2c92c9e59c9ef2a2d16340` |
| `sources/2026-12-12/osv/vulns/PYSEC-2018-28.json` | GET https://api.osv.dev/v1/vulns/PYSEC-2018-28 | OSV record PYSEC-2018-28 | 2026-12-12 | `e0cb062f86d9424ac76eff541097fa5aca18264031dbd35c9a34114dd4b43403` |
| `sources/2026-12-12/osv/vulns/PYSEC-2023-74.json` | GET https://api.osv.dev/v1/vulns/PYSEC-2023-74 | OSV record PYSEC-2023-74 | 2026-12-12 | `a8cf62be7bef83ee3f45b601756932152c5f8f050c3ad74a07a8b275a97a5913` |
| `sources/2026-12-12/osv/vulns/PYSEC-2026-1872.json` | GET https://api.osv.dev/v1/vulns/PYSEC-2026-1872 | OSV record PYSEC-2026-1872 | 2026-12-12 | `aaf80fba462800e5f9ab583bc6b633b2f95423c2e27ef821bf5ebd1fef9ad9c8` |
| `sources/2026-12-12/osv/vulns/PYSEC-2026-1873.json` | GET https://api.osv.dev/v1/vulns/PYSEC-2026-1873 | OSV record PYSEC-2026-1873 | 2026-12-12 | `1d2b345ed0eb3340c7622525e479da8e422d62f4b8633093ae417e1b16155954` |
| `sources/2026-12-12/osv/vulns/PYSEC-2026-2275.json` | GET https://api.osv.dev/v1/vulns/PYSEC-2026-2275 | OSV record PYSEC-2026-2275 | 2026-12-12 | `2d188f6a77311e237c8eba71532b8593adc620009529951a3ea2ee6dd7a72c18` |
| `sources/2026-12-12/kev/known_exploited_vulnerabilities.json` | GET https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json | KEV feed | 2026-12-12 | `efe803f6ad8c0da7e5989c87c658b3ebc656f59d9b9bbc47e84506ddfc232c22` |
| `sources/2026-12-12/epss/epss-lodash.json` | GET https://api.first.org/data/v1/epss?cve=CVE-2020-28500,CVE-2020-8203,CVE-2021-23337,CVE-2025-13465,CVE-2026-2950,CVE-2026-4800 | EPSS for 6 CVEs (6 scored) | 2026-12-12 | `9ed24551fac0f2e7333305864687c45d7d68edca4f5ce79c6abafe96474cc0ef` |

### M4 GitHub responses (2026-12-13)

Recorded on 2026-12-13 by `node scripts/record-fixtures.mjs --m4 sanmak/depgate 63`, after `depgate:accept-risk` was added, removed and added again on PR #63. Reduced to the fields depgate reads, so these are not byte-for-byte copies. `committed` events have no `id`, `actor` or `created_at`.

| File | Request | What | Date | SHA-256 |
| --- | --- | --- | --- | --- |
| `sources/2026-12-13/github/labels.json` | GET https://api.github.com/repos/sanmak/depgate/issues/63/labels?per_page=100&page=1 | PR labels, reduced to the fields read | 2026-12-13 | `9c44dfa4c3f83012ba18e6862fee97e0ee2c4730b3712eb07d887d6138d9d163` |
| `sources/2026-12-13/github/timeline.json` | GET https://api.github.com/repos/sanmak/depgate/issues/63/timeline?per_page=100&page=1 | PR timeline, reduced to the fields read | 2026-12-13 | `d1eda1064e037dc9e635d931a020b3da2224a1464f4c56c33cac4970633cccf3` |

### M3 registry responses (2026-12-13)

Recorded on 2026-12-13 by `node scripts/record-fixtures.mjs --m3` (maintainer-run). Each body is stored byte for byte with a `.meta.json` sidecar holding the response status, content type and `Location` (redirects were recorded, never followed). Only public package names, versions and PyPI file names were sent. Notable facts: the npm packument 404 is `application/json` `{"error":"Not found"}`; the npm missing-version 404 is the JSON string `"version not found: 9.9.9"`; PyPI project and release 404s are `{"message": "Not Found"}`; the PEP 740 404 is `{"message":"No provenance available for <filename>"}`; the abbreviated packument has no `time` or `scripts`; `pypi.org/pypi/Requests/json` answers 200 with no redirect. `test/sources/registry/recorded.test.ts` runs the npm and PyPI sources over these files.

| File | Request | What | Date | SHA-256 |
| --- | --- | --- | --- | --- |
| `sources/2026-12-13/integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json` | GET https://pypi.org/integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl/provenance | integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json | 2026-12-13 | `65be609704b339a10dd7ed79cbf03c9019c494b759cf993d288ffde7ed96be10` |
| `sources/2026-12-13/integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json.meta.json` | GET https://pypi.org/integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl/provenance | status and content type of integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json | 2026-12-13 | `cfb8f9067ac61d7aaf418f854d450f6ef427699060e08f424a3670301313b820` |
| `sources/2026-12-13/integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl.json` | GET https://pypi.org/integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl/provenance | integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl.json | 2026-12-13 | `6c765d6339061b8386a95543c867c386abfbff27fab1d2bf93e8eeabd1db3053` |
| `sources/2026-12-13/integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl.json.meta.json` | GET https://pypi.org/integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl/provenance | status and content type of integrity/sigstore/4.6.0/sigstore-4.6.0-py3-none-any.whl.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/@sigstore%2fcore.json` | GET https://registry.npmjs.org/@sigstore%2fcore | npm/@sigstore%2fcore.json | 2026-12-13 | `99d492ac5399be2490833a5a624756ffc4e519f0f03fc0d1b49e2f8e84bdd8e5` |
| `sources/2026-12-13/npm/@sigstore%2fcore.json.meta.json` | GET https://registry.npmjs.org/@sigstore%2fcore | status and content type of npm/@sigstore%2fcore.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/@sigstore%2fcore/latest.json` | GET https://registry.npmjs.org/@sigstore%2fcore/latest | npm/@sigstore%2fcore/latest.json | 2026-12-13 | `83af9589a8d58ab76cb0e5ff6f5123626efbc1a4120f060333205055ee9013bf` |
| `sources/2026-12-13/npm/@sigstore%2fcore/latest.json.meta.json` | GET https://registry.npmjs.org/@sigstore%2fcore/latest | status and content type of npm/@sigstore%2fcore/latest.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/JSONStream.json` | GET https://registry.npmjs.org/JSONStream | npm/JSONStream.json | 2026-12-13 | `7a0779ab0d8e2d87634a3b091845b069421129d94586d455367d736777d3067c` |
| `sources/2026-12-13/npm/JSONStream.json.meta.json` | GET https://registry.npmjs.org/JSONStream | status and content type of npm/JSONStream.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/bufferutil.json` | GET https://registry.npmjs.org/bufferutil | npm/bufferutil.json | 2026-12-13 | `f750e775287d805ca40c094973f0edd444c3b25a0e3f3f56588535aca8062888` |
| `sources/2026-12-13/npm/bufferutil.json.meta.json` | GET https://registry.npmjs.org/bufferutil | status and content type of npm/bufferutil.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/left-pad.abbreviated.json` | GET https://registry.npmjs.org/left-pad | npm/left-pad.abbreviated.json | 2026-12-13 | `da04aa4ea3a51a9c27b7da833ec1073fe2df2deb5def292b744074290d14841f` |
| `sources/2026-12-13/npm/left-pad.abbreviated.json.meta.json` | GET https://registry.npmjs.org/left-pad | status and content type of npm/left-pad.abbreviated.json | 2026-12-13 | `00e9b855ba924be96ebdd56c65ee9eba851bc37024b8359923192a009daa62d9` |
| `sources/2026-12-13/npm/left-pad.json` | GET https://registry.npmjs.org/left-pad | npm/left-pad.json | 2026-12-13 | `cd37eed56d98095cec5fa621ce025c70844fa82ff35f452ae43c987b7a546130` |
| `sources/2026-12-13/npm/left-pad.json.meta.json` | GET https://registry.npmjs.org/left-pad | status and content type of npm/left-pad.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/left-pad/1.3.0.json` | GET https://registry.npmjs.org/left-pad/1.3.0 | npm/left-pad/1.3.0.json | 2026-12-13 | `dbc2770a1039acd66cd5f87ebafcd212b367a0baecbcfe1ee7d43960b7aafc25` |
| `sources/2026-12-13/npm/left-pad/1.3.0.json.meta.json` | GET https://registry.npmjs.org/left-pad/1.3.0 | status and content type of npm/left-pad/1.3.0.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/left-pad/9.9.9.json` | GET https://registry.npmjs.org/left-pad/9.9.9 | npm/left-pad/9.9.9.json | 2026-12-13 | `8f74141d4b805c285a323eee780cf7f317665de261b633fda4394ab8e8e57488` |
| `sources/2026-12-13/npm/left-pad/9.9.9.json.meta.json` | GET https://registry.npmjs.org/left-pad/9.9.9 | status and content type of npm/left-pad/9.9.9.json | 2026-12-13 | `cfb8f9067ac61d7aaf418f854d450f6ef427699060e08f424a3670301313b820` |
| `sources/2026-12-13/npm/sigstore.json` | GET https://registry.npmjs.org/sigstore | npm/sigstore.json | 2026-12-13 | `208fee15bd7144186274c44ffae19ef92fadb9d8ede22adb2ac4ac7bcc40483c` |
| `sources/2026-12-13/npm/sigstore.json.meta.json` | GET https://registry.npmjs.org/sigstore | status and content type of npm/sigstore.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/sigstore/5.0.2.json` | GET https://registry.npmjs.org/sigstore/5.0.2 | npm/sigstore/5.0.2.json | 2026-12-13 | `6474cfa0b6b707fe983d922c63ff5cc554e858e5bc30efc2fff76dc6ea4f95e0` |
| `sources/2026-12-13/npm/sigstore/5.0.2.json.meta.json` | GET https://registry.npmjs.org/sigstore/5.0.2 | status and content type of npm/sigstore/5.0.2.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/npm/this-package-does-not-exist-zz9q.json` | GET https://registry.npmjs.org/this-package-does-not-exist-zz9q | npm/this-package-does-not-exist-zz9q.json | 2026-12-13 | `c8d3eae160a892e32837db3dcae515e843e5383fef52b8141940c8bcf8b6d59f` |
| `sources/2026-12-13/npm/this-package-does-not-exist-zz9q.json.meta.json` | GET https://registry.npmjs.org/this-package-does-not-exist-zz9q | status and content type of npm/this-package-does-not-exist-zz9q.json | 2026-12-13 | `cfb8f9067ac61d7aaf418f854d450f6ef427699060e08f424a3670301313b820` |
| `sources/2026-12-13/npmdl/@sigstore/core.json` | GET https://api.npmjs.org/downloads/point/last-week/@sigstore/core | npmdl/@sigstore/core.json | 2026-12-13 | `78045f2ee0f3ba3d80eacea35dcfcf18add96ca92250c80237f977e573254055` |
| `sources/2026-12-13/npmdl/@sigstore/core.json.meta.json` | GET https://api.npmjs.org/downloads/point/last-week/@sigstore/core | status and content type of npmdl/@sigstore/core.json | 2026-12-13 | `cbbb00c3eb5409b4487d33f8dc7b604d1163b32b690ccbf0d00474dd8db777e4` |
| `sources/2026-12-13/npmdl/left-pad.json` | GET https://api.npmjs.org/downloads/point/last-week/left-pad | npmdl/left-pad.json | 2026-12-13 | `c7553e3fa7f04fe16aa8be709d9ca39c4356acc1f0b0d40004af3884c3c51923` |
| `sources/2026-12-13/npmdl/left-pad.json.meta.json` | GET https://api.npmjs.org/downloads/point/last-week/left-pad | status and content type of npmdl/left-pad.json | 2026-12-13 | `cbbb00c3eb5409b4487d33f8dc7b604d1163b32b690ccbf0d00474dd8db777e4` |
| `sources/2026-12-13/npmdl/this-package-does-not-exist-zz9q.json` | GET https://api.npmjs.org/downloads/point/last-week/this-package-does-not-exist-zz9q | npmdl/this-package-does-not-exist-zz9q.json | 2026-12-13 | `86e5f3476c2b83eef8a28c63bed6123e7c4ffdd6d484a95f1c81a15c3d3e376d` |
| `sources/2026-12-13/npmdl/this-package-does-not-exist-zz9q.json.meta.json` | GET https://api.npmjs.org/downloads/point/last-week/this-package-does-not-exist-zz9q | status and content type of npmdl/this-package-does-not-exist-zz9q.json | 2026-12-13 | `fe51e4758c9ffb8284e4323e14f5006b90222fca35c9235e95bf35f04980acd1` |
| `sources/2026-12-13/pypi/Requests.json` | GET https://pypi.org/pypi/Requests/json | pypi/Requests.json | 2026-12-13 | `bcfc6a202592e4e90f5a28ff002694eaa7c58ba741b76077f432b8bee1480111` |
| `sources/2026-12-13/pypi/Requests.json.meta.json` | GET https://pypi.org/pypi/Requests/json | status and content type of pypi/Requests.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/pypi/requests/0.0.0.json` | GET https://pypi.org/pypi/requests/0.0.0/json | pypi/requests/0.0.0.json | 2026-12-13 | `b82014934f66beeb9e05a37f65357c4b50db0349d25d68d818ed0319dd4feb40` |
| `sources/2026-12-13/pypi/requests/0.0.0.json.meta.json` | GET https://pypi.org/pypi/requests/0.0.0/json | status and content type of pypi/requests/0.0.0.json | 2026-12-13 | `cfb8f9067ac61d7aaf418f854d450f6ef427699060e08f424a3670301313b820` |
| `sources/2026-12-13/pypi/requests/2.19.0.json` | GET https://pypi.org/pypi/requests/2.19.0/json | pypi/requests/2.19.0.json | 2026-12-13 | `dc734cd1c0e42d52301d20858ac9ffd0fde012ca338eb2f164bee226bba3ff50` |
| `sources/2026-12-13/pypi/requests/2.19.0.json.meta.json` | GET https://pypi.org/pypi/requests/2.19.0/json | status and content type of pypi/requests/2.19.0.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/pypi/sigstore.json` | GET https://pypi.org/pypi/sigstore/json | pypi/sigstore.json | 2026-12-13 | `4de709458f394fe0257cea9aef97acdc24191f4a6f6a5ee3d7e0f6c0efdd0939` |
| `sources/2026-12-13/pypi/sigstore.json.meta.json` | GET https://pypi.org/pypi/sigstore/json | status and content type of pypi/sigstore.json | 2026-12-13 | `b386d580d64b50e719c411c7069a889f71a5ff3c6ee6540ba7d82e27ddc99ede` |
| `sources/2026-12-13/pypi/this-package-does-not-exist-zz9q.json` | GET https://pypi.org/pypi/this-package-does-not-exist-zz9q/json | pypi/this-package-does-not-exist-zz9q.json | 2026-12-13 | `b82014934f66beeb9e05a37f65357c4b50db0349d25d68d818ed0319dd4feb40` |
| `sources/2026-12-13/pypi/this-package-does-not-exist-zz9q.json.meta.json` | GET https://pypi.org/pypi/this-package-does-not-exist-zz9q/json | status and content type of pypi/this-package-does-not-exist-zz9q.json | 2026-12-13 | `cfb8f9067ac61d7aaf418f854d450f6ef427699060e08f424a3670301313b820` |

## Hostile fixtures (`test/hostile/`)

Hand-written or generated on 2026-12-12 to exercise SPEC §9. The generator snippets are in the M1 implementation journal. Oversized inputs (> 50 MiB, 250 001 entries, 100 000-deep nesting, 5 MiB throughput inputs) are **generated in-test** by `test/hostile.test.ts` and `test/lockfiles/safe-parse.test.ts`, and are never committed.

| Path | Attack |
| --- | --- |
| `yaml/js-function-tag.yaml`, `custom-tag.yaml`, `binary-tag.yaml`, `set-tag.yaml` | YAML tags (code-execution tags in unsafe loaders) |
| `yaml/anchor-alias.yaml`, `billion-laughs.yaml` | Aliases / exponential expansion |
| `yaml/merge-key.yaml` | Merge keys |
| `yaml/duplicate-key.yaml` | Duplicate keys |
| `yaml/proto-key.yaml` | `__proto__` / `constructor` keys (prototype pollution) |
| `npm/truncated.json`, `npm/top-array.json` | Malformed JSON / wrong top-level type |
| `npm/hostile-names.json` | Cyrillic homoglyph, RTL override, newline + `::error::`, Markdown link, path traversal, zero-width |
| `npm/proto-names.json` | `__proto__`, `constructor`, `prototype` as keys and package names |
| `npm/overlong.json` | Overlong name and version |
| `npm/duplicate-keys.json` | JSON duplicate keys (last wins) |
| `npm/crlf-bom.json`, `pnpm/crlf-bom.yaml`, `yarn/v1-crlf-bom.lock` | CRLF line endings + BOM |
| `pnpm/truncated.yaml`, `pnpm/top-list.yaml` | Malformed YAML / wrong top-level type |
| `pnpm/hostile-names.yaml` | Homoglyph, newline + `::error::`, RTL override in YAML keys |
| `pnpm/proto-names.yaml` | Prototype keys in a pnpm shape |
| `pnpm/duplicate-keys.yaml`, `pnpm/custom-tag.yaml` | Duplicate keys / tags in a pnpm shape |
| `yarn/v1-unterminated.lock` | Unterminated quote |
| `yarn/v1-hostile-names.lock`, `yarn/v1-proto.lock`, `yarn/v1-duplicate.lock` | v1 homoglyph/newline names, prototype names, repeated keys |
| `yarn/berry-duplicate-keys.lock`, `yarn/berry-alias-bomb.lock` | Berry duplicate keys / alias |
| `toml/duplicate-key.toml`, `toml/duplicate-table.toml`, `toml/truncated.toml` | TOML duplicate keys and tables, malformed TOML |
| `toml/proto-key.toml`, `poetry/proto-names.lock` | Prototype keys and package names in TOML |
| `pip/hostile-names.txt`, `poetry/hostile-names.lock`, `uv/hostile-names.lock` | Cyrillic homoglyph, RTL override, zero-width and newline names |
| `pip/newline-injection.txt` | Workflow-command-shaped names (`::error::`, `##[`) |
| `pip/crlf-bom.txt` | CRLF line endings + BOM in a requirements file |
| `poetry/duplicate-key.lock`, `uv/truncated.lock`, `uv/top-level-array.lock` | Duplicate key, truncated TOML, non-table `[[package]]` entries |

Generated-in-test hostile inputs found two real denial-of-service problems in `yaml` 2.9.1: superlinear composition of deep flow nesting, and a quadratic `uniqueKeys` check. Both are fixed in `src/lockfiles/safe-parse.ts` and recorded in DECISIONS.md.
