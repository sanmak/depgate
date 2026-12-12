# Decisions

Deviations from SPEC.md and facts verified against current sources. Newest first.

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
