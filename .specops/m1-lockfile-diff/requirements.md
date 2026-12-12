# Feature: M1 — Lockfile diff

Source: SPEC.md §3, §9, §11, §14 (M1), and two §15 criteria (diff side only). If this file and SPEC.md disagree, SPEC.md wins; fix SPEC.md first and log it in DECISIONS.md. This spec proposes two SPEC.md edits (merge base in §9, `npm-shrinkwrap.json` in §3) and one §11 layout edit; approving the spec approves them (Task 3, Task 16).

Initiative: `depgate-v0.1`, wave 1 (walking skeleton). Revision 2 (after spec evaluation iteration 1).

## Overview

Every later milestone (vulnerability data, trust checks, policy, reporting) works on one input: the list of dependencies a PR **adds** or **version-changes**. M1 produces that list. It finds the lockfiles the PR changed, reads the base and head versions of each from git, parses them as data in six formats, and diffs them. It never runs a package manager or anything else from the PR, and it survives hostile lockfiles without crashing, hanging or silently dropping packages.

Out of M1: network data sources (M2), trust checks (M3), policy decisions (M4), comment and summary rendering (M5).

## Glossary

- **Base SHA / head SHA**: `pull_request.base.sha` and `pull_request.head.sha` from the event payload.
- **Diff base**: `git merge-base <base_sha> <head_sha>`. The base branch can move after the PR branched; diffing against its tip would report packages the base branch *removed* since then as "added by the PR". The merge base is what the PR actually changed (same as GitHub's three-dot PR diff).
- **Registry package**: a resolved package from a package registry. `registry: null` means the ecosystem's public default (`registry.npmjs.org` / `registry.yarnpkg.com` for npm, `pypi.org` / `files.pythonhosted.org` for PyPI); otherwise `registry` holds the custom registry/index URL.
- **First-party package**: workspace, `link:`, `portal:`, `file:`, editable, virtual, path or directory packages. Never reported.
- **Diagnostic**: a structured, non-fatal problem with one lockfile. Each has a `side` (`base`, `head`, `both`) and an `impact`:
  - `unverified` — packages may be missing from the result. M4 must surface it as a "could not verify" warning (block under `fail-closed`).
  - `degraded` — every package is present but metadata (`direct`, `scope`) is partial. Shown in details only.

## Diagnostic catalogue

| Code | Side | Impact | Trigger |
| --- | --- | --- | --- |
| `too-large` | base/head | unverified (head) / see AC4.6 (base) | blob over size cap |
| `too-many-lockfiles` | head | unverified | > 100 changed lockfiles |
| `budget-exhausted` | head | unverified | aggregate byte or time budget used up |
| `too-many-entries` | base/head | unverified (head) | > 250 000 entries |
| `parse-timeout` | base/head | unverified (head) | per-file budget exceeded |
| `malformed` | base/head | unverified (head) | invalid syntax/structure, tags, aliases, YAML/TOML duplicate keys |
| `unsupported-version` | base/head | unverified (head) | lockfile version outside the supported set (AC3.8) |
| `invalid-entry` | head | unverified | entry dropped (invalid name, overlong field), or conflicting pins (both kept, AC5.8) |
| `unpinned` | head | unverified | requirements lines that are not exact pins |
| `extra-index-url` | head | degraded | requirements file adds `--extra-index-url` / `--find-links` |
| `manifest-unavailable` | base/head | degraded | sibling `package.json` / `pyproject.toml` missing, too large or malformed |
| `baseline-unavailable` | base | degraded | base unreadable while head parsed (AC4.6) |
| `not-regular-file` | base/head | unverified (head) | lockfile path is a symlink or submodule |
| `git-error` | both | unverified | git failed (shallow clone, dubious ownership, missing object) |

Base-side diagnostics never hide head packages (AC4.6), so they are reported with impact `degraded`; the gate weight is carried by `baselineUnavailable` on each change.

## User Stories

### Story 1: Detect changed lockfiles (SPEC §3 monorepos)

**As a** maintainer of a monorepo
**I want** every supported lockfile the PR touches to be found, wherever it lives
**So that** no package directory escapes the gate

**Acceptance Criteria (EARS):**

- AC1.1 WHEN a PR changes (adds, modifies, renames, type-changes) any file whose basename is exactly `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, `uv.lock`, or matches `^requirements.*\.txt$`, at any depth, THE SYSTEM SHALL select it with the matching format family.
- AC1.2 THE SYSTEM SHALL NOT select files under a `node_modules/` path segment, or files whose basename only resembles a lockfile (`package-lock.json.bak`, `my-yarn.lock`, `Requirements.txt.orig`).
- AC1.3 IF the head blob of a selected path is not a regular file (mode `120000` symlink, `160000` submodule), THEN THE SYSTEM SHALL NOT read it and SHALL emit `not-regular-file` (side `head`). IF the base blob is not a regular file, THEN THE SYSTEM SHALL treat the base as empty.
- AC1.4 WHEN git reports a rename (`-M`, default 50 % similarity) AND the old path maps to the same format family, THE SYSTEM SHALL diff the new path against the old path's base content. IF the old path maps to a different family or to none, THEN THE SYSTEM SHALL treat the base as empty. (A rename below 50 % similarity appears as delete + add, which is the safe direction.)
- AC1.5 WHEN a lockfile is added by the PR, THE SYSTEM SHALL treat its base as empty (all registry packages are `added`, `baselineUnavailable` not set).
- AC1.6 WHEN a lockfile is deleted by the PR, THE SYSTEM SHALL report no changes for it.
- AC1.7 IF more than 100 lockfiles changed, THEN THE SYSTEM SHALL process the first 100 in code-unit path order and emit one `too-many-lockfiles` diagnostic listing the count and the first skipped path.

### Story 2: Read files safely from git (SPEC §9)

**As a** maintainer running depgate on PRs from strangers
**I want** depgate to read lockfiles only as git blobs at fixed commits
**So that** a PR cannot make it execute code or read files outside the repo

**Acceptance Criteria (EARS):**

- AC2.1 THE SYSTEM SHALL read the base version of each file with `git show --no-textconv <diff_base_sha>:<path>` and the head version with `git show --no-textconv <head_sha>:<path>`, never from the working tree and never by checking out another ref.
- AC2.2 THE SYSTEM SHALL run git only through `src/git.ts`, with an argument array (no shell), `silent: true` (blob content never reaches the log), and SHAs validated against `^([0-9a-f]{40}|[0-9a-f]{64})$` before any exec call. ESLint SHALL reject `@actions/exec` imports outside `src/git.ts`, and `src/git.ts` SHALL keep every other import ban (`child_process`, `node:child_process`, `node:vm`).
- AC2.3 IF a blob is larger than 50 MiB (lockfile) or 5 MiB (manifest), checked with `git cat-file -s <sha>:<path>` before reading, THEN THE SYSTEM SHALL NOT read it and SHALL emit `too-large` (lockfile) or `manifest-unavailable` (manifest).
- AC2.4 WHEN `GITHUB_EVENT_NAME` is not `pull_request`, or the payload lacks valid base/head SHAs, THE SYSTEM SHALL log one line (for `pull_request_target`: a line saying it is unsupported for safety) and finish with `decision=allow` without calling git.
- AC2.5 IF any git command exits non-zero, THEN THE SYSTEM SHALL emit `git-error` with a hint chosen by stderr match (`fetch-depth: 0` for unknown revision / bad object; `safe.directory` for dubious ownership; generic otherwise), and finish without throwing out of `run()`.

### Story 3: Parse six formats as data (SPEC §3, §9)

**As a** user with npm or PyPI projects
**I want** each lockfile parsed into resolved packages with name, version, direct/transitive, scope, origin and registry
**So that** later checks know exactly what is installed and where it comes from

Common rules for AC3.1–AC3.7: first-party packages are skipped; every other package is reported with `origin` and `registry` per the table in `design.md` → "Origin and registry rules".

**Acceptance Criteria (EARS):**

- AC3.1 WHEN given a `package-lock.json` or `npm-shrinkwrap.json` with `lockfileVersion` 2 or 3, THE SYSTEM SHALL return every non-first-party entry under `packages` with its real name (the entry's `name` field for npm aliases, else the last `node_modules/` segment), `direct` = the entry sits directly under the root or a workspace directory and the name appears in that package's `dependencies`/`devDependencies`/`optionalDependencies`/`peerDependencies`, and scope `development` if `dev` or `devOptional` is true, else `runtime`.
- AC3.2 WHEN given a `pnpm-lock.yaml` whose `lockfileVersion` major is 6 or 9, THE SYSTEM SHALL return every non-first-party package with peer suffixes (`(…)`) stripped from versions, `direct` = listed by any importer, and scope `runtime` if reachable from any importer's `dependencies`/`optionalDependencies`, else `development` if reachable from `devDependencies`, else `unknown`.
- AC3.3a WHEN given a `yarn.lock` starting with `# yarn lockfile v1`, THE SYSTEM SHALL return one package per entry (multi-range keys collapse to one), real name from an `npm:` alias range if present, `direct` and scope from the sibling `package.json` (same commit) for names declared there, else `direct=false`, scope `unknown`.
- AC3.3b WHEN given a `yarn.lock` with `__metadata.version` 4–10, THE SYSTEM SHALL return one package per entry from its `resolution` (skipping `workspace:`, `link:`, `portal:`, `file:` and `patch:` wrapper entries), `direct` = listed in the `dependencies` of a `@workspace:` entry, scope from the sibling `package.json` `devDependencies` for direct names, else `unknown`.
- AC3.4 WHEN given a `requirements*.txt`, THE SYSTEM SHALL return every `name==version` / `name===version` pin (with extras, environment markers, `--hash` options and `\` continuations), names normalised per PEP 503, and `direct` per the pip-compile grammar: no `# via` annotation → direct; a `# via` annotation (single-line `# via x, y` or multi-line `# via` followed by `#   item` lines) → direct iff any item starts with `-r ` (an input file); otherwise transitive. Scope is `unknown`.
- AC3.5 WHEN a `requirements*.txt` line is not an exact pin (ranges, wildcards like `==1.0.*`, bare names, `-e`, URLs, VCS refs, `-r`/`-c` includes), THE SYSTEM SHALL skip it and emit one `unpinned` diagnostic per file with the count and the first skipped line. WHEN the file sets `--index-url`/`-i`, THE SYSTEM SHALL set `registry` of every package to that URL unless it is the PyPI default; WHEN it sets `--extra-index-url` or `--find-links`, THE SYSTEM SHALL emit `extra-index-url`. Options apply to the whole file regardless of their position, short options may carry their value attached (`-ihttps://…`, `-rbase.txt`), several different `--index-url` values or `--no-index` count as an extra source, and unrecognised options are counted with `unpinned` (only known harmless options such as `--no-binary`, `--require-hashes`, `--pre`, `--trusted-host` are ignored). *(Tightened 2026-12-12 after the M1b evaluation.)*
- AC3.6 WHEN given a `poetry.lock` with `[metadata] lock-version` major 1 or 2, THE SYSTEM SHALL return every `[[package]]` except `directory`/`file` sources, with `direct` = named in the sibling `pyproject.toml` (`[tool.poetry.dependencies]`, `[tool.poetry.group.<g>.dependencies]`, `[tool.poetry.dev-dependencies]`, `[project].dependencies`, `[project.optional-dependencies]`, PEP 735 `[dependency-groups]`), and scope from the package's own `groups` (Poetry 2: includes `main` → runtime, else development) or `category` (Poetry 1), falling back to manifest membership; `python` is never a package. *(Poetry 2 `groups` and PEP 735 added 2026-12-12 from the real python-poetry/poetry sample.)*
- AC3.7 WHEN given a `uv.lock` with `version = 1`, THE SYSTEM SHALL return every `[[package]]` whose `source` is `registry`, `git` or `url`, `direct` = listed in `dependencies`, `optional-dependencies` or `dev-dependencies` of an `editable`/`virtual` root, scope `development` if only reached via `dev-dependencies`, else `runtime`.
- AC3.8 IF a lockfile's version is outside the supported set (package-lock `lockfileVersion` ∉ {2, 3}; pnpm major ∉ {6, 9}; berry `__metadata.version` ∉ 4–10; yarn file with neither marker; poetry `lock-version` major ∉ {1, 2}; uv `version` ≠ 1), THEN THE SYSTEM SHALL emit `unsupported-version` naming the found version and the regenerate command, and return no packages.
- AC3.9 THE SYSTEM SHALL strip a leading BOM and normalise CRLF to LF before parsing text formats, and SHALL return identical packages for the CRLF and LF versions of every fixture.
- AC3.10 IF a sibling manifest is missing, larger than 5 MiB, or malformed, THEN THE SYSTEM SHALL still return all packages (with `direct=false`, scope from lockfile data or `unknown`) and emit `manifest-unavailable`.

### Story 4: Diff base vs head (SPEC §3, §15)

**As a** reviewer
**I want** only what the PR introduced
**So that** depgate never blames a PR for a problem already on the base branch

Package identity is `(lockfile path, name, version)`, comparing names after ecosystem normalisation (PEP 503 for PyPI; exact for npm) and versions as exact strings.

**Acceptance Criteria (EARS):**

- AC4.1 WHEN a `name@version` exists in the head lockfile and the name does not exist in the base lockfile at that path, THE SYSTEM SHALL report it as `added`.
- AC4.2 WHEN a `name@version` exists in head, the name exists in base, and that exact version does not, THE SYSTEM SHALL report it as `changed` with `previousVersion` = the highest base version lower than the new one by `compareVersions` (design.md), else the highest base version.
- AC4.3 WHEN a `name@version` exists in both base and head at the same lockfile path with the same `origin` and `registry` — even if it moved in the tree, changed from transitive to direct, or changed scope — THE SYSTEM SHALL NOT report it (SPEC §15: "a vulnerable package already on base is not blocked", diff side). IF the same `name@version` changed `origin` or `registry` (a source swap), THEN THE SYSTEM SHALL report it as `changed` with `previousVersion` equal to the version and `previousSource` set to the base source. *(Tightened 2026-12-12 after the M1a Phase 4 evaluation.)*
- AC4.4 THE SYSTEM SHALL report each `(lockfile, name, version)` at most once: `direct=true` if any occurrence is direct; scope `runtime` > `development` > `unknown`; `origin`/`registry` from the first occurrence in lockfile order. The same `name@version` from different sources is kept as distinct entries; a head source not present on base is a source swap (AC4.3).
- AC4.5 THE SYSTEM SHALL NOT report removed packages or versions already present on base, and SHALL return changes sorted by lockfile path, then name, then version, each by UTF-16 code-unit order.
- AC4.6 IF the base version of a lockfile yields any `unverified`-impact base diagnostic (malformed, unsupported-version, too-large, too-many-entries, parse-timeout) AND the head parses, THEN THE SYSTEM SHALL report every head package as `added` with `baselineUnavailable: true` and emit `baseline-unavailable` (side `base`). Rationale: migration PRs (package-lock v1→v3, pnpm 5→9) must not hide a new package; M4 decides how much weight baseline-unavailable findings get.
- AC4.7 IF the head version of a lockfile yields an `unverified` diagnostic, THEN THE SYSTEM SHALL keep the diagnostic with `side: head` and report: no packages for that lockfile for whole-file diagnostics (`malformed`, `unsupported-version`, `too-large`, `too-many-entries`, `parse-timeout`, `not-regular-file`); every valid entry for entry-level diagnostics (`invalid-entry`, `unpinned`).

### Story 5: Survive hostile lockfiles (SPEC §9, §11 `test/hostile`)

**As a** maintainer
**I want** malicious lockfiles to produce diagnostics, not crashes, hangs or code execution
**So that** depgate itself is not the weak point

**Acceptance Criteria (EARS):**

- AC5.1 THE SYSTEM SHALL parse YAML with the `core` schema, no custom tags, no merge keys, `maxAliasCount: 0` and unique keys; IF a YAML lockfile contains any explicit tag (`!!js/function`, `!custom`, `!!binary`, `!!set`), anchor/alias, merge key, or duplicate key, THEN THE SYSTEM SHALL emit `malformed` and return no packages.
- AC5.2 IF a lockfile is malformed (invalid JSON/YAML/TOML, wrong top-level type, required field of the wrong type), THEN THE SYSTEM SHALL emit `malformed` with the path and a reason of at most 200 characters, and continue with other lockfiles.
- AC5.3 WHEN a lockfile contains 100 000-level nesting (JSON arrays, flow-style YAML `[[[…]]]`, TOML inline arrays), generated in-test, THE SYSTEM SHALL return without throwing, report no package from inside the nested value, emit only `malformed` if it emits anything, and finish within the per-file budget. (V8's `JSON.parse` accepts such input; parsers walk only known keys and never recurse into unknown values.)
- AC5.4 IF a lockfile yields more than 250 000 entries, THEN THE SYSTEM SHALL emit `too-many-entries` and return no packages; IF a name or version exceeds 1 024 characters, THEN THE SYSTEM SHALL drop that entry and count it in `invalid-entry`.
- AC5.5 THE SYSTEM SHALL parse each lockfile in a worker thread and, IF a parse exceeds its budget (min(10 s, remaining aggregate budget)) plus 1 s grace, THEN terminate that worker, report `parse-timeout`, and continue with other lockfiles in a fresh worker; parser loops also check the budget cooperatively. A crash or out-of-memory inside the worker SHALL become `malformed` without stopping the action. *(Revised 2026-12-12, maintainer decision: hostile testing showed `yaml` parses key-dense input at ~0.7 s/MiB, so a size cap cannot bound an uninterruptible library call.)*
- AC5.10 IF a package-lock, yarn v1 or pnpm entry's `name` or `version` disagrees with the registry tarball URL it resolves to (path decoded once, names compared case-insensitively, semver build metadata ignored), THEN THE SYSTEM SHALL report the package under the tarball's name and version and emit one `invalid-entry` diagnostic per file; IF a registry tarball URL (`…/-/…`) cannot be parsed, THEN THE SYSTEM SHALL emit `invalid-entry` (unverified) rather than trust the entry silently. *(Added 2026-12-12 after the M1a Phase 4 evaluation.)*
- AC5.6 IF a package name is invalid for its ecosystem (control characters, whitespace, non-ASCII such as Cyrillic `а`, more than one `/` or a non-scope `/` in npm names, PEP 508-invalid PyPI names), THEN THE SYSTEM SHALL drop the entry and emit one `invalid-entry` diagnostic per file with the count and the first offending name (raw; sanitised at render time).
- AC5.7 WHEN a lockfile contains keys `__proto__`, `constructor` or `prototype` (as package names or anywhere else), THE SYSTEM SHALL treat them as data, and `Object.prototype` SHALL have no new own properties after parsing (asserted in tests).
- AC5.8 Duplicate handling per format: JSON duplicate keys → last wins (as `JSON.parse`), one package; YAML duplicate keys → `malformed`; TOML duplicate keys/tables → `malformed`; repeated identical `[[package]]` (same name+version) → one package; repeated identical requirement lines → one package; two different pins for one name in one requirements file → both reported plus `invalid-entry`; repeated yarn v1 entry keys → last wins, one package.
- AC5.9 THE SYSTEM SHALL stop reading new lockfiles once 200 MiB of blobs have been read or 30 s of total parse time have elapsed, and emit one `budget-exhausted` diagnostic listing the count of lockfiles not processed.

### Story 6: Orchestration, logging and speed (SPEC §2, §15)

**As a** developer opening a PR
**I want** depgate to finish instantly when no lockfile changed and to log safely otherwise
**So that** it never slows me down or corrupts the Actions log

**Acceptance Criteria (EARS):**

- AC6.1 WHEN a PR changes no supported lockfile, THE SYSTEM SHALL make exactly two git calls (`merge-base`, `diff --raw`), read no blobs, set `decision=allow`, `blocked-count=0`, `warned-count=0`, and `run()` SHALL complete in < 1.5 s measured in-process against a real temporary git repo (the SPEC §15 3-second bound includes Node start-up, which this does not).
- AC6.2 WHEN lockfiles changed, THE SYSTEM SHALL log, inside one `core.startGroup('depgate: lockfile changes')` block, one summary line (lockfiles, added, changed, diagnostics) and one line per change and per diagnostic.
- AC6.3 THE SYSTEM SHALL pass every PR-derived string it logs (paths, names, versions, registries, diagnostic text) through `sanitizeForLog` (`src/report/sanitize.ts`), which removes all `\p{Cc}` and `\p{Cf}` characters (incl. CR, LF, bidi overrides, zero-width), truncates to 200 characters with `…`, and inserts a space before any leading `::` or `##[`. Every logged line SHALL also begin with the fixed prefix `depgate: ` (never PR-derived), so no logged line can start a workflow command even if the runner trims whitespace.
- AC6.4 WHILE M2–M5 are not built, THE SYSTEM SHALL keep `decision=allow` and the existing job summary text regardless of changes or diagnostics.

### Story 7: M0 follow-ups

- AC7.1 `test/main.test.ts` SHALL assert `core.setOutput('warned-count', 0)`.
- AC7.2 A test SHALL lint code samples through the ESLint Node API with the repo config and assert each ban fires for a `src/` file: `no-eval`, `no-implied-eval`, `no-new-func`, computed dynamic `import()`, `node:child_process`, `child_process`, `node:vm`, and `@actions/exec`. Controls: `@actions/exec` in `src/git.ts` passes; `node:child_process` and `node:vm` in `src/git.ts` still fail.

## Non-Functional Requirements

- Performance: AC6.1 (< 1.5 s in-process no-change path); 5 MiB synthetic `package-lock.json` parses in < 2 s; 5 MiB `pnpm-lock.yaml` in < 15 s in-thread (sanity bound, ~2.4 s measured; revised from 2 s); YAML duplicate-key checks scale linearly; the dist smoke test runs the bundled action end to end in < 10 s.
- Security: SPEC §9 throughout: no execution from the PR, safe YAML, per-file and aggregate size/time caps, base via `git show`. Lockfiles, fixtures and their text are data.
- Quality: coverage ≥ 85 % (lines, branches, functions, statements) on `src/lockfiles/**`, `src/report/sanitize.ts`, `src/git.ts`, `src/context.ts`, enforced by Vitest thresholds in `npm run all`. Every AC id appears in at least one test title (checked by `test/spec-coverage.test.ts`).
- Determinism: same input → same output order; no locale dependence (code-unit sort); only the budgets read the clock, via an injectable clock.

## Constraints & Assumptions

- Node 24 APIs only. ESM. No new runtime dependency beyond `design.md` → Dependency Decisions.
- The minimal workflow uses `fetch-depth: 0`, so both SHAs and their merge base are present locally.
- Fixtures are synthetic, hand-written from each tool's public format documentation; real-world samples only from maintainer-listed, commit-pinned URLs (`test/fixtures/SOURCES.md`).
- `PackageRef`, `DependencyChange` and `Finding` keep their existing fields and meanings; new fields are additive.
- yarn berry's registry is configured in `.yarnrc.yml`, not the lockfile; berry `npm:` packages are reported with `registry: null` (documented limitation; M3 may read `npmRegistryServer` from the base ref's `.yarnrc.yml`).
- `origin` and `registry` come from the PR's own lockfile, so they are attacker-controlled. They may only narrow **registry lookups** (M3); they never exempt a package from vulnerability lookups (M2 queries OSV for every reported package) or from being reported. M6's threat model records this.

## Dependencies & Blockers

### Spec Dependencies

| Dependent Spec | Reason                                  | Required | Status    |
| -------------- | --------------------------------------- | -------- | --------- |
| m0-scaffold    | Tooling, CI, lint bans, action skeleton | Yes      | completed |

### Cross-Spec Blockers

| Blocker | Blocking Spec | Resolution Type | Resolution Detail | Status |
| ------- | ------------- | --------------- | ----------------- | ------ |
| M4 must map `unverified` diagnostics and `baselineUnavailable` to warnings | m4-policy | interface_defined | Diagnostic catalogue above + `LockfileDiffResult` type in design.md | open |
| M3 must not skip OSV for git/url/custom-registry packages; berry private registries need `.yarnrc.yml` from base | m3-trust-checks | interface_defined | Constraints section above | open |

## Success Metrics

- Every AC id appears in a passing test title (`test/spec-coverage.test.ts`).
- `npm run all` green, including coverage thresholds.
- Hostile corpus: 0 crashes, 0 hangs, 0 prototype changes.

## Out of Scope

- Network lookups (M2), trust checks (M3), policy and diagnostic → decision mapping (M4), comment/summary/SARIF rendering and full sanitiser (M5).
- **"Transitive via `foo`" (SPEC §8)**: deferred to M5. `DependencyChange` reserves an optional `via?: string[]`; M5 extends parsers to fill it. No other type reshaping needed.
- Integrity-only changes (same version, new `integrity` / `resolved`): M3 candidate check.
- Following `-r` / `-c` includes; resolving non-pinned requirements.
- Lockfiles not in AC1.1 (`bun.lock`, `Pipfile.lock`, `pdm.lock`, conda): v0.2.
- Parsing package-lock v1, pnpm < 6, berry < 4 (diagnostic + AC4.6 instead).
- yarn v1 workspace manifests beyond the sibling root `package.json` (their direct deps report as transitive; `degraded` only).

## Team Conventions

None configured in `.specops.json`. Project conventions from CLAUDE.md apply: tests first for parsers, Conventional Commits, `npm run all` before PR, no hand edits to `dist/`.
