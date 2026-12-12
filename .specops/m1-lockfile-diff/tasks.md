# Implementation Tasks: M1 — Lockfile diff

Revision 2. Tests first for every parser, the diff and the sanitiser: write the failing test from fixtures, then implement until green. Each test title starts with the AC id it covers (`it('AC3.1 …')`); `test/spec-coverage.test.ts` enforces this.

## Spec-Level Dependencies

| Dependent Spec | Reason                                  | Required | Status    |
| -------------- | --------------------------------------- | -------- | --------- |
| m0-scaffold    | Tooling, CI, lint bans, action skeleton | Yes      | completed |

## Dependency Resolution Log

| Blocker | Resolution Type | Resolution Detail | Date |
| ------- | --------------- | ----------------- | ---- |
| —       | —               | —                 | —    |

## Task Breakdown

### Task 1: Foundation — dependencies, types, limits, names, log sanitiser

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** None
**Priority:** High
**IssueID:** #3
**Blocker:** None

**Description:** Install the three approved dependencies, extend `types.ts` additively, and add the shared building blocks every parser uses.

**Implementation Steps:**

1. `npm install --ignore-scripts yaml smol-toml @actions/exec`; `npm audit`; log each dependency in DECISIONS.md.
2. Tests first: `test/lockfiles/names.test.ts`, `test/lockfiles/limits.test.ts`, `test/report/sanitize.test.ts`.
3. `src/types.ts` per design (additive; replace unused `Ecosystem` with `LockfileParser`).
4. `src/lockfiles/{limits,names,guards}.ts`, `src/report/sanitize.ts` (`sanitizeForLog` only).

**Acceptance Criteria:**

- [ ] AC3.9 `normaliseText` strips BOM, CRLF → LF
- [ ] AC5.5 `ParseBudget.tick()` throws `ParseTimeout` past the deadline (fake clock); `AggregateBudget` tracks bytes and time
- [ ] AC5.6 validators reject control chars, whitespace, Cyrillic homoglyphs, `a/b/c`, `@a/b/c`; accept `@types/node`, `left-pad`, `zope.interface`, `Django`
- [ ] AC6.3 `sanitizeForLog` strips `\p{Cc}`/`\p{Cf}`, truncates at 200 with `…`, neutralises leading `::` and `##[`
- [ ] D6 `classifyNpmResolved` / `classifyPypiIndex` cases from the design table

**Files to Modify:**

- `package.json`, `package-lock.json`, `DECISIONS.md`
- `src/types.ts`, `src/lockfiles/{limits,names,guards}.ts`, `src/report/sanitize.ts`
- `test/lockfiles/{names,limits}.test.ts`, `test/report/sanitize.test.ts`

**Tests Required:**

- [ ] Unit tests listed above

---

### Task 2: Safe YAML / TOML / JSON wrappers

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #4
**Blocker:** None

**Description:** `src/lockfiles/safe-parse.ts`. Verifies the `yaml` options behave as the design assumes before any parser relies on them.

**Implementation Steps:**

1. Hostile fixtures `test/hostile/yaml/`: `js-function-tag.yaml`, `custom-tag.yaml`, `binary-tag.yaml`, `set-tag.yaml`, `anchor-alias.yaml`, `billion-laughs.yaml`, `merge-key.yaml`, `duplicate-key.yaml`, `proto-key.yaml`; `test/hostile/toml/`: `duplicate-key.toml`, `duplicate-table.toml`, `proto-key.toml`, `truncated.toml`.
2. `test/lockfiles/safe-parse.test.ts` first; in-test generators for 100 000-deep JSON arrays, flow-style YAML `[[[…]]]`, TOML inline arrays.
3. Implement.

**Acceptance Criteria:**

- [ ] AC5.1 every tag, anchor/alias, merge key, duplicate key → `SafeParseError`
- [ ] AC5.3 deep inputs: no throw escapes the wrapper (either a value or `SafeParseError`)
- [ ] AC5.7 `__proto__` / `constructor` keys are data; `Object.prototype` gains no own properties
- [ ] AC5.8 YAML/TOML duplicate keys and tables rejected

**Files to Modify:**

- `src/lockfiles/safe-parse.ts`, `test/lockfiles/safe-parse.test.ts`, `test/hostile/{yaml,toml}/*`

**Tests Required:**

- [ ] Hostile wrapper tests

---

### Task 3: Git boundary, PR context, lint confinement, SPEC §9 merge-base edit

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #5
**Blocker:** None

**Description:** `src/git.ts` (only `@actions/exec` user), `src/context.ts`, the ESLint confinement (D1) and the documentation edits for D3, landed together with the code.

**Implementation Steps:**

1. Tests first: `test/git.test.ts` — `parseRawDiff` on fixtures (A, M, D, T, R with score, symlink `120000`, submodule `160000`, path with newline and quotes), `assertSha`, `hintFor`; a stubbed exec asserting argument arrays, `silent: true`, `--no-textconv`. `test/context.test.ts` — `pull_request`, `pull_request_target`, `push`, missing/invalid SHAs, oversized event file.
2. Implement `Git`, `createGit`, `GitError`, `readPullRequest`.
3. `eslint.config.mjs`: one shared `RESTRICTED_PATHS` array; global block bans all four; `files: ['src/git.ts']` block re-declares all but `@actions/exec`; fix the message text.
4. SPEC.md §9 + CLAUDE.md non-negotiable: merge-base wording (D3). DECISIONS.md: D1, D2, D3.

**Acceptance Criteria:**

- [ ] AC2.1 reads use `show --no-textconv <sha>:<path>`
- [ ] AC2.2 invalid SHAs rejected before exec; arg arrays; `silent: true`; lint confinement (asserted in Task 15)
- [ ] AC2.4 non-PR / `pull_request_target` / bad SHAs → null or unsupported, no git call
- [ ] AC2.5 non-zero exit → `GitError` with the right hint for `unknown revision`, `bad object`, `dubious ownership`
- [ ] SPEC.md §9, CLAUDE.md and DECISIONS.md updated for D3

**Files to Modify:**

- `src/git.ts`, `src/context.ts`, `eslint.config.mjs`, `SPEC.md`, `CLAUDE.md`, `DECISIONS.md`
- `test/git.test.ts`, `test/context.test.ts`, `test/fixtures/git/*`

**Tests Required:**

- [ ] Unit tests listed above

---

### Task 4: Lockfile detection

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 3
**Priority:** High
**IssueID:** #6
**Blocker:** None

**Implementation Steps:**

1. `test/lockfiles/detect.test.ts` first: path → family table (positives at depth, the AC1.2 negatives, `node_modules/` paths); status/mode cases; rename same-family vs different-family vs non-lockfile old path; 101-lockfile cap with code-unit order.
2. `src/lockfiles/detect.ts`.

**Acceptance Criteria:**

- [ ] AC1.1 · AC1.2 · AC1.3 · AC1.4 · AC1.5 · AC1.6 · AC1.7

**Files to Modify:**

- `src/lockfiles/detect.ts`, `test/lockfiles/detect.test.ts`

**Tests Required:**

- [ ] Detection table tests

---

### Task 5: Diff engine and version comparator

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #7
**Blocker:** None

**Implementation Steps:**

1. `test/lockfiles/diff.test.ts` first: AC4.x tables over `ResolvedPackage[]` pairs; D10 comparator table; `'unavailable'` base.
2. `src/lockfiles/diff.ts` (`diffLockfile`, `pickPreviousVersion`, `compareVersions`).

**Acceptance Criteria:**

- [ ] AC4.1 · AC4.2 (incl. several base versions) · AC4.3 (moved, transitive→direct, scope, registry change) · AC4.4 · AC4.5 · AC4.6 (`'unavailable'` base → all added + `baselineUnavailable`)
- [ ] D10: all seven comparator cases

**Files to Modify:**

- `src/lockfiles/diff.ts`, `test/lockfiles/diff.test.ts`

**Tests Required:**

- [ ] Diff and comparator table tests

---

### Task 6: npm parser (package-lock v2/v3, npm-shrinkwrap)

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 2
**Priority:** High
**IssueID:** #8
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/npm/`: `v3-basic.json`, `v2-basic.json`, `v3-workspaces.json`, `v3-alias.json`, `v3-origins.json` (git, URL tarball, custom registry, `file:`, `link: true`), `v1-legacy.json`.
2. `test/lockfiles/npm.test.ts` first (CRLF twin generated in-test), then `src/lockfiles/npm.ts`.

**Acceptance Criteria:**

- [ ] AC3.1 · AC3.8 (v1 → `unsupported-version`) · AC3.9 · AC5.2 (top-level array, `packages` not an object) · D6 npm rows

**Files to Modify:**

- `src/lockfiles/npm.ts`, `test/lockfiles/npm.test.ts`, `test/fixtures/npm/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 7: pnpm parser (majors 6 and 9)

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 2
**Priority:** High
**IssueID:** #9
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/pnpm/`: `v9-basic.yaml`, `v9-monorepo.yaml` (two importers, `link:`), `v9-peers-alias.yaml`, `v9-origins.yaml` (git, tarball, custom registry), `v6-basic.yaml`, `v6.1-basic.yaml`, `v5-legacy.yaml`.
2. Tests first, then `src/lockfiles/pnpm.ts` (reachability BFS for scope).

**Acceptance Criteria:**

- [ ] AC3.2 (incl. dev-only reachability) · AC3.8 (5.x; accepts 6.1) · AC3.9 · D6 pnpm row

**Files to Modify:**

- `src/lockfiles/pnpm.ts`, `test/lockfiles/pnpm.test.ts`, `test/fixtures/pnpm/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 8: yarn parser (v1, berry)

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 2
**Priority:** High
**IssueID:** #10
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/yarn/`: `v1-basic.lock` + `v1-basic.package.json`, `v1-alias.lock`, `v1-multi-range.lock`, `v1-origins.lock`, `berry-basic.lock` + `berry-basic.package.json`, `berry-workspaces.lock`, `berry-protocols.lock` (patch, portal, link, git, https), `berry-v3-metadata.lock`, no-marker file.
2. Tests first, then `src/lockfiles/yarn.ts` (hand-written v1 line parser; berry via `parseYamlSafe`).

**Acceptance Criteria:**

- [ ] AC3.3a · AC3.3b · AC3.8 (berry `__metadata.version` 3 and 11; no marker) · AC3.9 · AC3.10 (missing manifest) · AC5.2 (bad indentation, unterminated quote) · AC5.8 (repeated v1 key) · D6 yarn rows

**Files to Modify:**

- `src/lockfiles/yarn.ts`, `test/lockfiles/yarn.test.ts`, `test/fixtures/yarn/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 9: requirements parser

**Status:** Pending
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #11
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/pip/`: `requirements.txt` (pins, `===`, extras, markers, hashes, continuations, comments), `requirements-compiled.txt` (single-line `# via -r requirements.in`, single-line `# via pkg`, multi-line `# via` block mixing `-r` and packages), `requirements-mixed.txt` (ranges, `==1.0.*`, bare, `-e`, URL, VCS, `-r`, `-c`), `requirements-index.txt` (`--index-url` custom, `--extra-index-url`), `requirements-dupes.txt` (identical lines; conflicting pins).
2. Tests first, then `src/lockfiles/pip.ts`.

**Acceptance Criteria:**

- [ ] AC3.4 · AC3.5 · AC3.9 · AC5.8 (identical → one; conflicting → both + `invalid-entry`)

**Files to Modify:**

- `src/lockfiles/pip.ts`, `test/lockfiles/pip.test.ts`, `test/fixtures/pip/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 10: poetry parser

**Status:** Pending
**Estimated Effort:** M
**Dependencies:** Task 2
**Priority:** High
**IssueID:** #12
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/poetry/`: `v2-basic.lock` + `v2-basic.pyproject.toml` (groups), `v1-category.lock`, `pep621.lock` + `pep621.pyproject.toml`, `sources.lock` (git, url, legacy, directory, file), `v3-future.lock`.
2. Tests first, then `src/lockfiles/poetry.ts`.

**Acceptance Criteria:**

- [ ] AC3.6 · AC3.8 (lock-version 3.0) · AC3.10 (missing / malformed pyproject → category fallback) · AC5.8 (identical `[[package]]`) · D6 poetry row

**Files to Modify:**

- `src/lockfiles/poetry.ts`, `test/lockfiles/poetry.test.ts`, `test/fixtures/poetry/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 11: uv parser

**Status:** Pending
**Estimated Effort:** M
**Dependencies:** Task 2
**Priority:** High
**IssueID:** #13
**Blocker:** None

**Implementation Steps:**

1. Fixtures `test/fixtures/uv/`: `basic.lock` (virtual root, dev deps), `workspace.lock` (two editable members), `sources.lock` (git, url, custom registry, path, directory), `future-version.lock` (`version = 2`).
2. Tests first, then `src/lockfiles/uv.ts`.

**Acceptance Criteria:**

- [ ] AC3.7 · AC3.8 · AC5.8 · D6 uv row

**Files to Modify:**

- `src/lockfiles/uv.ts`, `test/lockfiles/uv.test.ts`, `test/fixtures/uv/*`

**Tests Required:**

- [ ] Parser fixture tests

---

### Task 12: Cross-format hostile corpus

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Tasks 6–11
**Priority:** High
**IssueID:** #14
**Blocker:** None

**Implementation Steps:**

1. `test/hostile/<format>/`: truncated/malformed, wrong top-level type, homoglyph/control-char/bidi names, `__proto__` package names, overlong fields, duplicate entries (CRLF variants generated in-test). Generated in-test, never committed: > 50 MiB input, 250 001 entries, 100 000-deep nesting per format.
2. `test/hostile.test.ts`: every hostile file through its parser; assert code + impact, no throw, `Object.prototype` intact, elapsed < budget. Throughput: 5 MiB YAML and TOML < 1 s; 5 MiB npm and pnpm lockfiles < 2 s; plus hostile shapes at 5 MiB (one huge string, ~500 k tiny keys, deep flow nesting) each < 1 s, so the 50 MiB cap stays inside the 10 s budget.

**Acceptance Criteria:**

- [ ] AC5.2 · AC5.3 · AC5.4 · AC5.5 (throughput) · AC5.6 · AC5.7 · AC5.8

**Files to Modify:**

- `test/hostile.test.ts`, `test/hostile/**`

**Tests Required:**

- [ ] Hostile corpus test

---

### Task 13: `collectChanges` + real-git integration

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Tasks 3, 4, 5, 6–11
**Priority:** High
**IssueID:** #15
**Blocker:** None

**Implementation Steps:**

1. `test/lockfiles/collect.test.ts` with a stub `Git` and fake clock: size caps (lockfile, manifest); base unparseable / unsupported → `baseline-unavailable` + all added; head malformed → no packages + head diagnostic; git error; manifests read at the matching SHA; per-file `parse-timeout` and `budget-exhausted` (time and bytes) while other lockfiles still process.
2. `test/lockfiles.git.test.ts`: temp repo via real `git` — lodash 4.17.15 on base, PR changes another package (lodash not reported); same-family rename; rename from `notes.json.bak` → `package-lock.json` (base empty); added; deleted; symlink named `package-lock.json`; merge base ≠ base tip (package removed on main after branching is not reported); package-lock v1 → v3 migration (all added, `baselineUnavailable`).
3. `src/lockfiles/index.ts`.

**Acceptance Criteria:**

- [ ] AC1.3–AC1.6 end-to-end · AC2.1 · AC2.3 · AC2.5 · AC3.10 · AC4.3 · AC4.6 · AC4.7 · AC5.5 (end-to-end timeout) · AC5.9

**Files to Modify:**

- `src/lockfiles/index.ts`, `test/lockfiles/collect.test.ts`, `test/lockfiles.git.test.ts`

**Tests Required:**

- [ ] Stubbed and real-git integration tests

---

### Task 14: Wire into `main.ts`; M0 follow-up on outputs

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 13
**Priority:** High
**IssueID:** #16
**Blocker:** None

**Implementation Steps:**

1. Extend `test/main.test.ts` first: `warned-count` (AC7.1); non-PR and `pull_request_target` paths; log group with sanitised lines, every line prefixed `depgate: ` (hostile name with `\n::error::` and `##[` in a fixture); no-lockfile temp-repo run: two git calls, < 1.5 s.
2. Update `src/main.ts`.

**Acceptance Criteria:**

- [ ] AC2.4 · AC6.1 · AC6.2 · AC6.3 · AC6.4 · AC7.1

**Files to Modify:**

- `src/main.ts`, `test/main.test.ts`

**Tests Required:**

- [ ] Orchestration tests

---

### Task 15: ESLint ban fixture test (M0 follow-up)

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 3
**Priority:** Medium
**IssueID:** #17
**Blocker:** None

**Implementation Steps:**

1. `test/lint-bans.test.ts`: `new ESLint({ cwd: repoRoot })`; `lintText(sample, { filePath: 'src/__lint_probe__.ts' })` per banned construct, assert `ruleId`. Controls with `filePath: 'src/git.ts'`: `@actions/exec` passes; `node:child_process` and `node:vm` still fail.

**Acceptance Criteria:**

- [ ] AC7.2 (all eight bans + three controls)

**Files to Modify:**

- `test/lint-bans.test.ts`

**Tests Required:**

- [ ] Lint ban tests

---

### Task 16: Coverage gates, spec-coverage check, docs, SPEC §3/§11, verification

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Tasks 1–15
**Priority:** High
**IssueID:** #18
**Blocker:** None

**Implementation Steps:**

1. `vitest.config.ts`: 85 % thresholds (four metrics) on `src/lockfiles/**`, `src/report/sanitize.ts`, `src/git.ts`, `src/context.ts`. `package.json` `all`: `test` → `test:coverage`.
2. `test/spec-coverage.test.ts`: every AC id in `requirements.md` appears in a test title.
3. `test/fixtures/SOURCES.md`: every fixture and hostile file with origin ("synthetic, hand-written from <format doc URL>" or "generated in-test by <test file>"), plus an empty "Real-world samples (maintainer-listed, commit-pinned)" table.
4. SPEC.md §3: add `npm-shrinkwrap.json` (D7). SPEC.md §11: add `src/git.ts` and `lockfiles/{limits,names,guards,safe-parse,index}.ts`. DECISIONS.md: D4, D6, D7, §11 edit.
5. `.specops/steering/structure.md`: new modules.
6. `npm run all`; `npm run bundle`; commit `dist/`. No workflow changes planned (if any: `zizmor .github/workflows && actionlint`, `gh actions-lock --verify`).

**Acceptance Criteria:**

- [ ] Coverage thresholds enforced and met
- [ ] Every AC id covered by a test title
- [ ] SOURCES.md lists every fixture and hostile file
- [ ] `npm run all` green; `dist/` rebuilt and committed

**Files to Modify:**

- `vitest.config.ts`, `package.json`, `test/spec-coverage.test.ts`, `test/fixtures/SOURCES.md`, `SPEC.md`, `DECISIONS.md`, `.specops/steering/structure.md`, `dist/*`

**Tests Required:**

- [ ] Full suite under coverage

## Delivery split (maintainer decision, 2026-12-12)

Two PRs from this one spec. M1b branches from M1a and is rebased onto `main` once M1a merges.

| PR | Branch | Tasks | Notes |
| --- | --- | --- | --- |
| **M1a** `feat(lockfiles): …` | `feat/m1a-lockfile-diff` | 1, 2, 3, 4, 5, 6, 7, 8, 12 (npm-family files), 13, 14, 15, 16 | Installs `yaml` + `@actions/exec` only. `safe-parse.ts` ships YAML + JSON. Detection recognises all six families (Python handling below). Real-world samples for npm, pnpm, yarn v1, yarn berry. |
| **M1b** `feat(lockfiles): …` | `feat/m1b-lockfile-python` | 9, 10, 11, 12 (Python files), 13 (Python integration cases), 16 (finish) | Installs `smol-toml`; adds `parseTomlSafe` + TOML hostile cases (Task 2 remainder). Real-world samples for requirements, poetry, uv. Phase 4 evaluation for the whole spec; spec → `completed`. |

M1a behaviour for Python lockfiles: detection selects them (AC1.1 holds), and `collectChanges` emits one `unsupported-version` diagnostic per Python lockfile with the message "parser arrives in M1b" (side `head`, impact `unverified`). No package is silently skipped in between.

`test/spec-coverage.test.ts` in M1a carries an explicit `PENDING_M1B` list (AC3.4, AC3.5, AC3.6, AC3.7); M1b deletes the list. ACs shared across families (AC3.8–3.10, AC5.x) are covered by npm-family tests in M1a and extended in M1b.

Each PR runs SpecOps Phase 4 evaluation scoped to its tasks and must pass `npm run all`.

## Implementation Order

1. Task 1 (foundation)
2. Task 2, Task 3, Task 5 (each depends only on Task 1)
3. Task 4 (after 3); Task 15 (after 3)
4. Tasks 6, 7, 8, 10, 11 (after 2); Task 9 (after 1)
5. Task 12 (after 6–11)
6. Task 13 (after 3, 4, 5, 6–11)
7. Task 14 (after 13)
8. Task 16 (after all)

## Progress Tracking

- Total Tasks: 16
- Completed: 13 (M1a; Tasks 12, 13 and 16 have Python halves left for M1b)
- In Progress: 0
- Blocked: 0
- Pending: 3 (Tasks 9, 10, 11 — M1b)
