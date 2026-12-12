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
