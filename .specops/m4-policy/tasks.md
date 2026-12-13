# Implementation Tasks: M4 — Policy

Tests come first for config, decisions and the override. Each test title starts with the `M4-AC` id it covers. One branch (`feat/m4-policy`), one PR titled `feat(policy): …`, signed commits; the maintainer pushes.

## Spec-Level Dependencies

| Dependent Spec | Reason | Required | Status |
| --- | --- | --- | --- |
| m1-lockfile-diff | changes, diagnostics, git boundary, safe YAML | Yes | completed |
| m2-vuln-data | `VulnerabilityReport`, HTTP client | Yes | completed |
| m3-trust-checks | `TrustReport`, `TrustOptions` | Yes | completed |

## Dependency Resolution Log

| Blocker | Resolution Type | Resolution Detail | Date |
| ------- | --------------- | ----------------- | ---- |
| Task 2 (maintainer probe) blocks Task 8 | interface_defined | Task 8 built and tested against synthetic responses shaped like the GitHub docs. The PR is not ready to merge until Task 2 confirms them. | 2026-12-13 |

## Task Breakdown

### Task 1: SPEC edits, DECISIONS and types

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** None
**Priority:** High
**IssueID:** #52
**Blocker:** None

**Implementation Steps:**

1. Apply the seven SPEC.md edits from requirements.md, and the matching CLAUDE.md wording on where config is read.
2. DECISIONS.md: "M4 policy" section with D1 to D12 and the GitHub endpoints.
3. `src/types.ts`: design → Types. Update existing users of `Finding` and `RunResult`.

**Acceptance Criteria:**

- [x] SPEC.md, CLAUDE.md and DECISIONS.md updated before any `src/policy` code
- [x] `npm run typecheck` passes

**Files to Modify:** `SPEC.md`, `CLAUDE.md`, `DECISIONS.md`, `src/types.ts`

**Tests Required:** none beyond typecheck.

### Task 2: GitHub API probe and recordings (maintainer run)

**Status:** Blocked
**Estimated Effort:** S
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #53
**Blocker:** Maintainer run needed: the label, a test PR, the recorder with a token, and a workflow that checks the `github.token` permission. Step 1 (the recorder) is done.

**Implementation Steps:**

1. Extend `scripts/record-fixtures.mjs` with `--m4`: labels and timeline of a PR in this repository that had `depgate:accept-risk` added, removed and added again. Keep only `id`, `event`, `actor.login`, `created_at` and `label.name`.
2. Maintainer creates the label and test PR, runs the recorder, and confirms in a workflow with `permissions: { contents: read, pull-requests: write }` that both endpoints answer 200 with `github.token`.
3. Record the result in DECISIONS.md. If the permission is not enough, stop and revise the spec.

**Acceptance Criteria:**

- [ ] Recorded fixtures hashed in `test/fixtures/SOURCES.md`
- [ ] Permission confirmed or spec revised

**Files to Modify:** `scripts/record-fixtures.mjs`, `test/fixtures/sources/`, `test/fixtures/SOURCES.md`, `DECISIONS.md`

**Tests Required:** fixture integrity (existing test).

### Task 3: Inputs and PR context

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #54
**Blocker:** None

**Implementation Steps:**

1. Tests first: unset, empty, valid and invalid inputs; event payloads with valid and hostile repository names and numbers.
2. Remove the two `action.yml` defaults; `readInputs` returns `undefined` for unset values and reads `github-token`.
3. `readPullRequest` returns `repository` and `number`, each `null` when invalid. An invalid value does not skip the run. An unreadable `pull_request` payload gets its own result kind, distinct from a non-PR event (M4-AC4.9).

**Acceptance Criteria:**

- [x] M4-AC1.2 (input half), M4-AC6.5 (context half)

**Files to Modify:** `action.yml`, `src/inputs.ts`, `src/context.ts`, `test/context.test.ts`, `test/inputs.test.ts`

**Tests Required:** `action.yml` declares no default for `mode` or `fail-closed`.

### Task 4: Config schema and loading

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 3
**Priority:** High
**IssueID:** #55
**Blocker:** None

**Implementation Steps:**

1. Tests first: the SPEC §7 example, every range edge, each error's key path, hostile YAML, git failures.
2. `src/policy/config.ts`: schema, `loadPolicy(git, pr, inputs)`, PR-side check.

**Acceptance Criteria:**

- [x] M4-AC1.1 to M4-AC1.9, M4-AC1.11, config half of M4-AC8.7

**Files to Modify:** `src/policy/config.ts`, `src/git.ts`, `test/policy/config.test.ts`, `test/hostile/`

**Tests Required:** base-tip and merge-base configs differ, and the base tip wins.

### Task 5: `allow-packages` in trust checks

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 1
**Priority:** Medium
**IssueID:** #56
**Blocker:** None

**Implementation Steps:**

1. Tests first, for npm and PyPI names, including `Foo_Bar` against `foo-bar`.
2. Extend `TrustOptions`, `resolveOptions`, `allowScoped` and the `skipped` reason. No download request for allowed packages, as for allowed scopes.

**Acceptance Criteria:**

- [x] M4-AC3.8; M3 tests still pass

**Files to Modify:** `src/types.ts`, `src/trust/rule.ts`, `src/trust/index.ts`, `src/trust/typosquat.ts`, `src/trust/adoption.ts`, `test/trust/`

**Tests Required:** `malicious` and `not-found` unaffected by the list.

### Task 6: Decision engine

**Status:** Completed
**Estimated Effort:** L
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #57
**Blocker:** None

**Implementation Steps:**

1. Tests first: the design's decision table, one row at a time, with boundary values.
2. `src/policy/decide.ts`: vulnerability, trust and could-not-verify rules; downgrades; ignores; ordering; `applyOverride`.
3. Exhaustive code-to-severity maps typed as `Record<DiagnosticCode, …>` and `Record<SourceDiagnosticCode, …>`.

**Acceptance Criteria:**

- [x] M4-AC2.1 to M4-AC2.10, M4-AC3.1 to M4-AC3.7, M4-AC4.1 to M4-AC4.7, M4-AC5.1 to M4-AC5.9

**Files to Modify:** `src/policy/decide.ts`, `test/policy/decide.test.ts`

**Tests Required:** inputs deep-frozen to prove purity; ignore on the last valid and first expired UTC day.

### Task 7: Authenticated GitHub request

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 1
**Priority:** High
**IssueID:** #58
**Blocker:** None

**Implementation Steps:**

1. Tests first: token sent to `api.github.com` only, every redirect status refused, token absent from debug lines and errors, existing methods never send it.
2. `getGitHubJson` in `src/sources/http.ts`; `api.github.com` in `ALLOWED_HOSTS`.
3. README egress row in the same commit, because `test/readme-egress.test.ts` compares both lists.

**Acceptance Criteria:**

- [x] M4-AC6.6, M4-AC6.7

**Files to Modify:** `src/sources/http.ts`, `README.md`, `test/sources/http.test.ts`

**Tests Required:** one per redirect status, same-host redirect included.

### Task 8: Label override

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 2, Task 3, Task 6, Task 7
**Priority:** High
**IssueID:** #59
**Blocker:** None

**Implementation Steps:**

1. Tests first: applied; absent; removed; re-added by someone else; events out of order; equal timestamps; 403, 404 and 5xx; over 10 pages; no matching event; hostile login.
2. `src/policy/overrides.ts`: zod schemas, paging, `OverrideResult`.

**Acceptance Criteria:**

- [x] M4-AC6.1 to M4-AC6.5, API half of M4-AC8.7

**Files to Modify:** `src/policy/overrides.ts`, `test/policy/overrides.test.ts`

**Tests Required:** every failure leaves the block in place.

### Task 9: Orchestration, logging and outputs

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 4, Task 5, Task 6, Task 8
**Priority:** High
**IssueID:** #60
**Blocker:** None

**Implementation Steps:**

1. Tests first: the six SPEC §15 cases through `run()`.
2. `src/main.ts` wiring and `src/policy/log.ts`. Replace the "still allow" assertions from M1 to M3 with M4's behaviour, keeping their ids in the titles.

**Acceptance Criteria:**

- [x] M4-AC1.10, M4-AC4.8, M4-AC4.9, M4-AC7.1 to M4-AC7.6, M4-AC8.1 to M4-AC8.6

**Files to Modify:** `src/main.ts`, `src/policy/log.ts`, `test/main.test.ts`

**Tests Required:** no GitHub request when nothing blocks.

### Task 10: Coverage gate, dist smoke and live test

**Status:** Completed
**Estimated Effort:** S
**Dependencies:** Task 9
**Priority:** Medium
**IssueID:** #61
**Blocker:** None

**Implementation Steps:**

1. 85 % gate on `src/policy/**`; M4 block in `test/spec-coverage.test.ts`.
2. `scripts/smoke-dist.mjs`: an `enforce` run that blocks and exits 1.
3. `npm run bundle`, then `npm run all`.

**Acceptance Criteria:**

- [x] M4-AC8.8, M4-AC8.9; `npm run all` passes

**Files to Modify:** `vitest.config.ts`, `test/spec-coverage.test.ts`, `scripts/smoke-dist.mjs`, `scripts/smoke-fetch-stub.mjs`, `dist/` (by `npm run bundle` only)

**Tests Required:** as above.

### Task 11: README and documentation

**Status:** Completed
**Estimated Effort:** M
**Dependencies:** Task 9
**Priority:** High
**IssueID:** #62
**Blocker:** None

**Implementation Steps:**

1. README: status line; new "Policy" section (config reference, what blocks, ignores, label override, broken-config recovery); egress text. The sentence "Nothing about your repository is sent" must change, since GitHub receives the repository name, PR number and token.
2. Update the README assertions that require "only logs".
3. `.specops/steering/structure.md`: `policy/` is built.
4. Documentation Review table in `implementation.md`.

**Acceptance Criteria:**

- [x] M4-AC8.10, M4-AC8.11

**Files to Modify:** `README.md`, `.specops/steering/structure.md`, `.specops/m4-policy/implementation.md`, `test/readme-egress.test.ts`

**Tests Required:** README names M4, the config keys, the label and the two label caveats.
