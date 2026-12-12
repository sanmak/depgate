# Design: M1 — Lockfile diff

Revision 2 (after spec evaluation iteration 1).

## Architecture Overview

A pure core wrapped by a thin I/O shell. Parsers and the diff are pure functions over strings, so tests feed fixtures directly. Only `src/git.ts` touches a process, and only `src/lockfiles/index.ts` calls it.

```text
main.ts
  └─ context.ts         readPullRequest(env) → { baseSha, headSha } | null     (event JSON, no git)
  └─ lockfiles/index.ts collectChanges(git, pr, clock)
        ├─ git.mergeBase(base, head)                       → diffBase
        ├─ git.diffRaw(diffBase, head)                     → entries (status, paths, modes)
        ├─ detect.selectLockfiles(entries)                 → [{ path, basePath | null, family, status }]
        ├─ per lockfile (path order, aggregate budget):
        │    git.blobSize → cap → git.show(sha, path)       (base side, head side, sibling manifests)
        │    parser.parse({ path, content, manifest }, budget) → ParsedLockfile
        │    diff.diffLockfile(base, head, baseUsable)     → DependencyChange[]
        └─ → LockfileDiffResult { lockfiles, changes, diagnostics }
  └─ report/sanitize.ts sanitizeForLog() on every logged PR-derived string
```

Data flows one way; parsers never see git, git never sees parsed data.

## Technical Decisions

### D1: Git access through `@actions/exec`, confined to `src/git.ts`

**Context:** SPEC §9 requires `git show`; ESLint bans `child_process`.
**Options:** (1) `@actions/exec` (first-party, spawns without a shell, already installed via `@actions/core`); (2) GitHub contents API (network, rate limits, diverges from SPEC); (3) lift the `child_process` ban for one file.
**Decision:** (1). ESLint (flat config replaces, not merges, a rule's options per matching block), so:
- Global block: `no-restricted-imports` `paths` = `child_process`, `node:child_process`, `node:vm`, `@actions/exec`.
- Override block `files: ['src/git.ts']`: `no-restricted-imports` `paths` = the same list **minus** `@actions/exec` (all other bans re-declared). Both lists come from one shared array in `eslint.config.mjs` so they cannot drift.
- The old message "Use git via @actions/exec only in context.ts" becomes "… only in src/git.ts".
All exec calls: argument arrays, `silent: true`, `ignoreReturnCode: true` + explicit exit-code check, stdout/stderr collected via listeners.

### D2: `git show --no-textconv`, sizes via `git cat-file -s`

`git show` may apply a textconv driver configured for a path, which runs a configured command; `--no-textconv` keeps SPEC §9's command and closes that. Calls:
- `git merge-base <base> <head>`
- `git diff --raw -z -M --no-abbrev --no-ext-diff --no-textconv <diffBase> <head>` → status (`A`,`M`,`D`,`T`,`R<score>`), modes, paths. `-z` makes newline/quote paths safe; in `-z` mode renames are `R<score>\0old\0new\0`.
- `git cat-file -s <sha>:<path>` then `git show --no-textconv <sha>:<path>`.
Paths follow `<sha>:` so they can never be parsed as options; paths containing NUL are rejected.

### D3: Diff against the merge base (SPEC §9 edit)

**Context:** SPEC §9 and CLAUDE.md say `git show <base_sha>:<path>`. `pull_request.base.sha` is the base branch tip when the event fired, which can be ahead of the PR's fork point.
**Problem with the tip:** if `main` removed `pkg@1.0` after the PR branched, diffing tip→head shows `pkg@1.0` as added by the PR (false block); if `main` added a vulnerable package, the PR looks like it removed it (harmless). The merge base reports exactly what the PR changed (GitHub's own PR diff is three-dot).
**Decision:** `diffBase = git merge-base base_sha head_sha`. Task 3 (with the code): SPEC.md §9 becomes "Read the base version of files with `git show <merge_base>:<path>`, where `merge_base = git merge-base <base_sha> <head_sha>` …"; CLAUDE.md's non-negotiable line is updated the same way; DECISIONS.md logs it. Merge-base failure → `git-error` (hint `fetch-depth: 0`).

### D4: Budgets — per-file hard limit in a worker thread, aggregate cross-file

> **Revised during implementation (2026-12-12, maintainer decision).** Hostile testing measured `yaml` at ~0.7 s/MiB on key-dense input (worst case ~35 s at 50 MiB) and found two `yaml` DoS shapes (deep flow nesting; quadratic `uniqueKeys`). Option (2) below is now the decision: every parse runs in `src/lockfiles/parse-worker.ts` (bundled to `dist/parse-worker.js`) via `src/lockfiles/worker-host.ts`, which terminates the worker at budget + 1 s and caps its heap at 1 GiB. `safe-parse.ts` adds a linear Lexer pre-pass (flow depth ≤ 64, indentation ≤ 256) and a linear duplicate-key check. The original text is kept below for the record.


**Context:** SPEC §9: cap parse time. Synchronous JS can only be interrupted from another thread.
**Options:** (1) cooperative deadline checked every 1 000 entries in our loops + size caps bounding the one library call; (2) a `worker_threads` Worker per file, `terminate()` on timeout.
**Decision:** (1) for M1:
- Per file: 50 MiB blob cap; 10 s budget checked in every parser loop (`ParseBudget.tick()`).
- Aggregate: 200 MiB of blobs read and 30 s total parse time across all lockfiles (SPEC §2's 30 s p95); beyond that, remaining lockfiles get one `budget-exhausted` (head, unverified).
- Library-call bound verified by throughput test (AC5.5): 5 MiB YAML/TOML < 1 s, i.e. ≤ 10 s at the cap.
M6 (perf budget) revisits (2) if CI timing shows a library step near the budget. Logged in DECISIONS.md.

### D5: Failures are diagnostics; a broken base never hides head packages

Every parser returns `{ packages, diagnostics }`; any throw inside a parser (including `RangeError`) is caught at the boundary → `malformed`. Base-side `unverified` failure + parsed head → all head packages `added` with `baselineUnavailable: true` + `baseline-unavailable` (AC4.6). Head-side failures → `side: head` diagnostics (AC4.7). Every diagnostic carries `impact` (catalogue in requirements.md) so M4 needs no per-code knowledge.

### D6: Origin and registry rules

First-party packages are skipped (they would make M3 flag `not-found` on every monorepo package). Others get `origin` and `registry` (`null` = public default):

| Format | `git` | `url` | registry (custom when…) |
| --- | --- | --- | --- |
| package-lock / yarn v1 | `resolved` starts `git+`, `git:`, `github:`, `ssh:` or contains `.git#` | other `http(s)` URL whose path has no `/-/` | `http(s)` URL with `/-/` in path: `null` if host is `registry.npmjs.org` or `registry.yarnpkg.com`, else `scheme://host[:port]` + path prefix before `/<name>/-/`; missing `resolved` → `null` |
| pnpm | `resolution.type: git` or `resolution.repo` | `resolution.tarball` without `/-/` | `resolution.tarball` with `/-/` → custom as above; integrity-only → `null` |
| yarn berry | resolution protocol `git`, `git+…`, `github:`, or `https:…git#` | `https:`/`http:` | `npm:` → `null` (registry lives in `.yarnrc.yml`) |
| requirements | — (VCS lines are unpinned) | — | `--index-url` value unless `https://pypi.org/simple[/]` |
| poetry | `source.type = "git"` | `source.type = "url"` | `source.type = "legacy"` → `source.url` |
| uv | `source.git` | `source.url` | `source.registry`, `null` if `https://pypi.org/simple[/]` |

### D7: Include `npm-shrinkwrap.json` (SPEC §3 edit)

npm gives `npm-shrinkwrap.json` precedence over `package-lock.json`, with an identical format; leaving it out lets a PR add a shrinkwrap to bypass the gate. Same parser. Task 16 edits SPEC.md §3 and logs it.

### D8: Hand-written structure guards, no `zod` yet

Shapes narrowed with small guards in `src/lockfiles/guards.ts` (`isRecord`, `getString`, `ownEntries` using `Object.hasOwn`). `zod` arrives in M2 for HTTP responses.

### D9: Minimal `sanitizeForLog` now, full sanitiser in M5

Logging names and paths is a workflow-command injection vector (`::cmd::` and legacy `##[cmd]` at line start). M1 creates `src/report/sanitize.ts` with only `sanitizeForLog` (AC6.3); M5 adds the Markdown/HTML sanitiser beside it.

### D10: `compareVersions` (only for choosing `previousVersion`)

Split on `.`, `-`, `+`; compare leading numeric release segments numerically (missing = 0). Then: a pre-release marker (npm `-…`; PEP 440 `a`/`b`/`rc`/`dev`) sorts **before** the same release without it; PEP 440 `.postN` sorts **after**; remaining ties compare by code units. Required cases:

| a | b | result |
| --- | --- | --- |
| `1.2.10` | `1.2.9` | a > b |
| `1.0.0-rc.1` | `1.0.0` | a < b |
| `1.0rc1` | `1.0` | a < b |
| `1.0.post1` | `1.0` | a > b |
| `1.0.dev1` | `1.0a1` | a < b |
| `2.0` | `2.0.0` | equal (then code units: `2.0` < `2.0.0`) |
| `4.17.15` | `4.17.21` | a < b |

Wrong picks only change the displayed previous version, never whether a change is reported.

## Component Design

### `src/types.ts` (modified, additive)

```ts
export type LockfileFamily = 'npm-lock' | 'pnpm-lock' | 'yarn-lock' | 'requirements' | 'poetry-lock' | 'uv-lock';
export type LockfileFormat = 'package-lock' | 'pnpm-lock' | 'yarn-v1' | 'yarn-berry' | 'requirements' | 'poetry-lock' | 'uv-lock';
export type Origin = 'registry' | 'git' | 'url';
export type DependencyScope = 'runtime' | 'development' | 'unknown';

/** Parser output (internal). Mapped to DependencyChange by diff.ts. */
export interface ResolvedPackage {
  name: string;            // real name; PEP 503-normalised for PyPI
  version: string;         // exact, peer suffix stripped
  direct: boolean;
  scope: DependencyScope;
  origin: Origin;
  registry: string | null; // null = ecosystem default
}

export type DiagnosticCode = 'too-large' | 'too-many-lockfiles' | 'budget-exhausted' | 'too-many-entries'
  | 'parse-timeout' | 'malformed' | 'unsupported-version' | 'invalid-entry' | 'unpinned'
  | 'extra-index-url' | 'manifest-unavailable' | 'baseline-unavailable' | 'not-regular-file' | 'git-error';

export interface Diagnostic {
  lockfile: string;                    // raw path; '' for run-level (git-error, too-many-lockfiles)
  side: 'base' | 'head' | 'both';
  code: DiagnosticCode;
  impact: 'unverified' | 'degraded';
  message: string;                     // plain text ≤ 200 chars, may embed raw names
}

export interface ParsedLockfile { format: LockfileFormat; packages: ResolvedPackage[]; diagnostics: Diagnostic[] }
export interface ParseInput { path: string; content: string; manifest?: string | undefined }
export interface LockfileParser {
  family: LockfileFamily;
  ecosystem: EcosystemId;
  parse(input: ParseInput, budget: ParseBudget): ParsedLockfile;
}

// DependencyChange (existing fields kept) gains:
//   origin: Origin; registry: string | null; baselineUnavailable?: true; via?: string[] (reserved, M5)
// DependencyChange.pkg = { ecosystem, name, version } from ResolvedPackage + parser ecosystem;
// direct/scope/origin/registry copied after AC4.4 merging. `scope` reuses DependencyScope.
// The unused M0 `Ecosystem` interface is replaced by LockfileParser.

export interface LockfileDiffResult {
  lockfiles: { path: string; format: LockfileFormat | null; status: 'added' | 'modified' | 'renamed' | 'deleted' }[];
  changes: DependencyChange[];
  diagnostics: Diagnostic[];
}
```

### `src/git.ts` (new)

The only process boundary. `interface Git { mergeBase; diffRaw; blobSize; show }`, `createGit(cwd)`, pure `parseRawDiff(stdout): RawDiffEntry[]` (status, oldMode, newMode, oldPath, newPath), `assertSha`, `GitError` (carries exit code + first stderr line, sanitised only at log time), `hintFor(stderr)` (AC2.5).

### `src/context.ts` (new)

`readPullRequest(env, readFile)`: `GITHUB_EVENT_NAME` must be `pull_request` (`pull_request_target` → `{ unsupported: 'pull_request_target' }`, logged by main); reads `GITHUB_EVENT_PATH` (≤ 5 MiB) with `JSON.parse`; extracts and validates `pull_request.base.sha` / `head.sha`. No `@actions/github` dependency.

### `src/lockfiles/detect.ts` (new)

`familyForPath(path)` by exact basename / regex (AC1.1–1.2); `selectLockfiles(entries)`: status/mode handling (AC1.3–1.6), rename family check (AC1.4), code-unit sort and 100 cap (AC1.7); `manifestPathFor(path, family)` → sibling `package.json` (yarn) or `pyproject.toml` (poetry).

### `src/lockfiles/limits.ts` (new)

Constants (`MAX_LOCKFILE_BYTES = 50 MiB`, `MAX_MANIFEST_BYTES = 5 MiB`, `MAX_TOTAL_BYTES = 200 MiB`, `MAX_LOCKFILES = 100`, `MAX_ENTRIES = 250_000`, `MAX_FIELD_CHARS = 1024`, `PARSE_BUDGET_MS = 10_000`, `TOTAL_PARSE_BUDGET_MS = 30_000`), `ParseBudget` (injectable clock, `tick()` every 1 000 calls → `ParseTimeout`), `AggregateBudget`, `normaliseText()` (BOM + CRLF).

### `src/lockfiles/safe-parse.ts` (new)

`parseYamlSafe(text)`: `parseDocument(text, { schema: 'core', customTags: [], merge: false, maxAliasCount: 0, uniqueKeys: true, prettyErrors: false })`; reject on any `doc.errors`/`doc.warnings`, any node with an explicit `tag`, any `Alias` node or anchor (`visit`), then `doc.toJS({ maxAliasCount: 0 })`. `parseTomlSafe(text)`: `smol-toml` `parse`. `parseJsonSafe`: `JSON.parse`. All return `unknown`; errors → `SafeParseError` → `malformed`.

### `src/lockfiles/names.ts` (new)

`isValidNpmName` (≤ 214, ASCII `[a-z0-9._~-]` + legacy uppercase, optional single `@scope/`), `isValidPypiName` (PEP 508), `normalisePypiName` (PEP 503), `isValidVersion` (≤ 1 024, printable ASCII, no whitespace), `classifyNpmResolved(url, name)` and `classifyPypiIndex(url)` for D6.

### Parsers (new): `npm.ts`, `pnpm.ts`, `yarn.ts`, `pip.ts`, `poetry.ts`, `uv.ts`

One `LockfileParser` each (`yarn.ts` dispatches v1/berry by content). Rules: AC3.1–AC3.10 and D6. Walkers iterate known keys only (`ownEntries`), never recurse into unknown values (AC5.3). pnpm reachability: BFS from importers over `snapshots[*].dependencies` (v9) / `packages[*].dependencies` (v6), budget-ticked. Every parser counts entries against `MAX_ENTRIES` and validates names/versions (AC5.4, AC5.6).

### `src/lockfiles/diff.ts` (new)

`diffLockfile(path, ecosystem, base: ResolvedPackage[] | 'unavailable', head): DependencyChange[]`. `Map<name, Map<version, merged>>` per side (AC4.4), AC4.1–AC4.6, `compareVersions` (D10), code-unit sort (AC4.5).

### `src/lockfiles/index.ts` (new)

`collectChanges(git, pr, clock?)`: AC1.x selection → per lockfile (aggregate budget, AC5.9) read base/head (+ manifests at the same SHA), parse in try/catch, decide base usability (AC4.6), diff; returns `LockfileDiffResult`.

### `src/report/sanitize.ts` (new, minimal)

`sanitizeForLog(s)`: remove `\p{Cc}` and `\p{Cf}`, truncate to 200 with `…`, insert a space before a leading `::` or `##[` (AC6.3). `main.ts` logs through one helper, `logLine(text)`, which always prepends the fixed `depgate: ` prefix.

### `src/main.ts` (modified)

`readPullRequest` → null/unsupported ⇒ one log line + allow. Else `collectChanges` → log group (AC6.2–6.3) → outputs and summary unchanged (AC6.4). Unexpected exceptions keep the existing `setFailed` path.

## Sequence: PR with a changed `pnpm-lock.yaml`

```text
main -> context: readPullRequest(env)              -> {base, head}
main -> lockfiles: collectChanges(git, pr)
lockfiles -> git: merge-base base head             -> mb
lockfiles -> git: diff --raw -z -M mb head         -> [M 100644→100644 apps/web/pnpm-lock.yaml]
lockfiles -> git: cat-file -s mb:apps/web/pnpm-lock.yaml   -> 812345 (≤ cap)
lockfiles -> git: show --no-textconv mb:apps/web/pnpm-lock.yaml
lockfiles -> git: cat-file -s / show head:apps/web/pnpm-lock.yaml
lockfiles -> pnpm.parse(base), pnpm.parse(head)
lockfiles -> diff.diffLockfile(...)                -> changes
main -> core: startGroup / info(sanitizeForLog(...)) / endGroup
```

## Security Considerations

- No execution: no package manager, no scripts; git with fixed subcommands, argument arrays, validated SHAs, `--no-textconv`, `--no-ext-diff`, `silent`. Lint enforces the single exec boundary without weakening other bans (D1).
- Untrusted input: lockfile text, paths, names, versions, registry URLs, event payload. Per-file and aggregate caps before/while reading; YAML safe mode; non-evaluating JSON/TOML; prototype-safe access (`Map`, `Object.hasOwn`).
- Symlinked/submodule lockfiles never read (AC1.3).
- Base cannot be used to hide head packages (AC4.6); renames only borrow a same-family base (AC1.4).
- Log injection: AC6.3.
- Private registries surfaced (`registry`) so M3 never looks up a private package on the public registry and blocks it as `not-found`.

## Performance Considerations

No-change path: 2 git calls + string filter (AC6.1). Changed path: 2 × (`cat-file -s` + `show`) per lockfile side, plus manifests for yarn/poetry. Linear parsers; budgets in D4.

## Testing Strategy

- **Unit (tests first):** each parser against `test/fixtures/<format>/` (minimal, workspace/monorepo, aliases, dev/prod, git/url/custom-registry/first-party packages, CRLF twin generated in-test); `diff.ts` table tests (AC4.x, D10 table); `names.ts`; `detect.ts`; `parseRawDiff`; `context.ts`; `sanitizeForLog`.
- **Hostile:** `test/hostile/` (catalogue in `SOURCES.md`) + in-test generators for oversized, 250 001-entry and 100 000-deep inputs. Assert diagnostic code/impact, no throw, `Object.prototype` intact, elapsed < budget; end-to-end `parse-timeout` and `budget-exhausted` via `collectChanges` with a fake clock.
- **Integration:** `test/lockfiles.git.test.ts` builds a temporary git repo with the real `git.ts` (rename same-family, rename from a non-lockfile, add, delete, symlink, merge base ≠ base tip, package-lock v1→v3 migration). `test/main.test.ts` runs `run()` against a no-lockfile temp repo (AC6.1).
- **Lint bans:** `test/lint-bans.test.ts` via `ESLint#lintText` (AC7.2, incl. `src/git.ts` controls).
- **Spec coverage:** `test/spec-coverage.test.ts` extracts `AC\d+\.\d+[a-z]?` ids from `requirements.md` and fails if any id is absent from all test titles.
- **Coverage:** Vitest thresholds 85 % (four metrics) on `src/lockfiles/**`, `src/report/sanitize.ts`, `src/git.ts`, `src/context.ts`; `npm run all` uses `test:coverage`.

### Dependency Decisions

Approving this spec approves each dependency below (maintainer instruction). Each is logged in DECISIONS.md when installed with `npm install --ignore-scripts <pkg>`. Caret ranges match the repo's style; `package-lock.json` pins exact versions; Dependabot's 7-day cooldown applies to updates.

| Package | Version | Purpose | Build vs install | Scope | Maint. | Size / deps | Security surface | License | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `yaml` | ^2.9.1 | pnpm-lock and yarn berry | **Install.** A YAML parser is large and security-sensitive; hand-rolling one is riskier than a mature one. Chosen over `js-yaml` for explicit `maxAliasCount`, `uniqueKeys`, node-level tag/alias inspection (`visit`) and TS types. | Good | Good (eemeli/yaml; registry `time.modified` 2026-09-11) | 0 runtime deps | Pure JS, no network/native | ISC | Proposed |
| `smol-toml` | ^1.9.1 | poetry.lock and uv.lock | **Install.** TOML 1.0 edge cases (dotted keys, inline tables, multiline strings) make a hand parser risky. Chosen over `@iarna/toml` (unmaintained) and `toml` (not 1.0-compliant). | Good | Good (registry `time.modified` 2026-10-09) | 0 runtime deps | Pure JS, no network/native | BSD-3-Clause | Proposed |
| `@actions/exec` | ^3.0.0 | run `git` (D1) | **Install** (promote to direct). Already in the tree via `@actions/core@3.0.1`, so the bundle does not grow. | Good | Good (actions/toolkit) | 1 dep (`@actions/io`, already present) | Spawns processes: confined to `src/git.ts` by lint (D1) | MIT | Proposed |

**Built, not installed:** yarn v1 parser (small line format; `@yarnpkg/lockfile` is unmaintained), requirements parser, npm parser (`JSON.parse`), PEP 503 normaliser, `compareVersions` (D10; no `semver` needed for display-only selection).

Versions, licenses and `time.modified` checked with `npm view` on 2026-12-12; `npm audit` runs after install (Task 1).

## Risks & Mitigations

- **Synthetic fixtures drift from real lockfiles** → fixtures follow documented formats; parsers lenient on unknown fields, strict on used ones; maintainer may list commit-pinned real samples in `SOURCES.md`.
- **`yaml` option behaviour differs from assumption** → Task 2 verifies with hostile tests before any parser depends on it.
- **Direct/scope heuristics wrong in edge cases** → `degraded` only; they affect M4's `dev-deps-warn-only`, never whether a package is reported.
- **Library parse step not interruptible** → D4 size cap + throughput test; M6 revisits worker threads.
- **`baselineUnavailable` noise on migration PRs** → M4 policy decides weight (cross-spec blocker logged).

## Dependencies & Blockers

### Spec Dependencies

| Dependent Spec | Reason                                  | Required | Status    |
| -------------- | --------------------------------------- | -------- | --------- |
| m0-scaffold    | Tooling, CI, lint bans, action skeleton | Yes      | completed |

### Cross-Spec Blockers

| Blocker | Blocking Spec | Resolution Type | Resolution Detail | Status |
| ------- | ------------- | --------------- | ----------------- | ------ |
| M4 maps `impact` and `baselineUnavailable` to decisions | m4-policy | interface_defined | `Diagnostic.impact`, `DependencyChange.baselineUnavailable` | open |
| M5 fills `via` for "transitive via `foo`" | m5-reporting | interface_defined | `DependencyChange.via?` reserved | open |

## Future Enhancements

- Worker-thread hard timeout (M6, D4).
- Integrity/resolved-URL change detection (M3 candidate).
- More formats (`bun.lock`, `Pipfile.lock`, `pdm.lock`) in v0.2.
