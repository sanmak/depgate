# Evaluation: m1-lockfile-diff

## Spec Evaluation — Iteration 1 (2026-12-12)

Evaluator: fresh-context sub-agent

| Dimension | Score | Pass (>=7) |
| --- | --- | --- |
| Criteria Testability | 6 | No |
| Criteria Completeness | 5 | No |
| Design Coherence | 6 | No |
| Task Coverage | 7 | Yes |

Checked against SPEC.md §3, §9, §11, §14, §15, CLAUDE.md, src/types.ts, eslint.config.mjs, vitest.config.ts and package.json. Two technical claims were checked locally: `JSON.parse` on 100 000-deep nesting, and `@actions/core` depending on `@actions/exec`.

---

### Criteria Testability — Evidence

- Most ACs are EARS with a concrete observable. Examples are AC1.6 (100 cap, `too-many-lockfiles`), AC2.3 (50 MiB and 5 MiB), AC5.7 (`Object.prototype` check) and AC6.3 (200 chars, no leading `::`).
- AC5.3: "IF a lockfile nests deeper than the parser can handle (e.g. 100 000 levels), THEN ... emit a `malformed` diagnostic". Task 2 repeats this for "100 000-deep YAML **and JSON** ... → `malformed`".
- I ran `JSON.parse` on 100 000-deep nested arrays in Node 24. It succeeds without error, because V8's parser is not recursive.
- AC4.2 / design `compareLoose`: "loose numeric-segment comparator (`compareLoose`), only for choosing which base version to show". No cases are given for prerelease or PEP 440 forms (`1.0.0-rc.1` vs `1.0.0`, `1.0rc1`, `1.0.post1`).
- AC5.8 accepts either outcome: "either reject the file as `malformed` ... or de-duplicate". The parenthetical lists formats, but the assertion is not stated per format.
- AC3.8: "uv/poetry with an unknown major" and "pnpm < 6". The set of supported versions is not enumerated for poetry (`lock-version`), uv (`version`) or yarn berry (`__metadata.version`).
- AC3.4: "`direct=true` unless a pip-compile `# via` annotation names only other packages". The `# via` forms are not specified. These include the multi-line `# via` block and `# via -r requirements.in`, which means direct.
- AC6.1: "finish in under 3 seconds (measured end-to-end on a real temporary git repo in tests)". Design Testing Strategy says `test/main.test.ts` runs `run()`, so Node startup and bundle load are excluded.
- AC4.5: "sorted by lockfile path, name, version". The collation is not stated, although the NFR demands locale independence.
- Success Metrics: "All AC above have at least one passing test that names the AC id". This is mechanically checkable but there is no check for it. Task 16 does not include one.

### Criteria Testability — Findings

- **CT-1 (HIGH, 0.85)**: AC5.3 and Task 2 demand a `malformed` diagnostic for 100 000-deep JSON, but V8 `JSON.parse` accepts it. The test as written would fail. If the deep array sits under an ignored key, no diagnostic is emitted at all, so the stated outcome is unobservable. Remediation: split the AC by format. JSON: parse succeeds and the walker must be iterative or depth-capped, with the cap emitting `malformed`. YAML: use flow-style `[[[[…` for the generated fixture, since 100 000 block levels would need ~5 GB of indentation. Specify the depth cap (for example 1 000 levels) rather than "deeper than the parser can handle".
- **CT-2 (MODERATE, 0.75)**: `compareLoose` is unspecified for prereleases and PEP 440. `previousVersion` feeds M3's `provenance-regression` ("previous version had an attestation"), so a wrong pick changes decisions. Remediation: define ordering for npm (semver incl. prerelease) and PyPI (PEP 440 release segments, pre/post/dev), with a table of at least 6 cases.
- **CT-3 (MODERATE, 0.70)**: AC5.8 is disjunctive. State exactly which formats reject and which dedupe, and the expected package count for each.
- **CT-4 (MODERATE, 0.70)**: AC3.8 does not enumerate accepted versions for poetry, uv and berry, so "unknown major" cannot be asserted. Remediation: list them (for example uv `version = 1`; poetry `lock-version` 1.x/2.x).
- **CT-5 (MODERATE, 0.65)**: AC3.4's `# via` grammar is undefined. Remediation: add fixture-driven examples for single-line, multi-line and `-r file` forms.
- **CT-6 (MODERATE, 0.65)**: AC6.1 should be asserted against the bundled `dist` entry or a subprocess, or the AC should say it measures `run()` only. Pick a CI-safe threshold such as 1.5 s measured, with 3 s as a hard bound.
- **CT-7 [Advisory] (LOW, 0.45)**: Add a mechanical check (grep or script) that every AC id appears in some test title, since Success Metrics relies on it.

**Score: 6.** Most criteria are binary, but AC5.3 is wrong against real V8 behaviour and several others (AC4.2, AC5.8, AC3.8, AC3.4) leave the oracle open.

---

### Criteria Completeness — Evidence

- AC4.6: "IF the base version of a lockfile cannot be parsed, THEN ... emit a diagnostic and report no changes for that lockfile (fail open ...)". AC3.8: an `unsupported-version` file returns "no packages for that file". Together, a base lockfile at package-lock v1 or pnpm 5 plus a valid v3/v9 head yields zero changes, even though the PR may add a malicious package. Migrating v1→v3 and pnpm 5→9 are common PRs.
- AC1.3: "WHEN a lockfile is renamed or moved ... diff the new path against the old path's base content". It does not require the old path to be a lockfile of the same format. The design's `selectLockfiles` returns `{ path, oldPath?, format, status }` with no stated check.
- Glossary: "Git and URL packages are reported with `origin: git | url`". AC3.1, AC3.2 and AC3.3 say "every registry package" and never state how git or URL packages (npm `git+ssh` resolved, pnpm `resolution.tarball` / `type: git`, berry git resolutions) map to `origin`. AC3.6 and AC3.7 do mention git/url.
- AC3.6: poetry "registry or git/url source". `[package.source] type = "legacy"` (private index) is not addressed. Neither are npm `resolved` URLs pointing at a non-public registry, or uv `source = { registry = "https://private…" }`.
- AC1.6 skips lockfiles beyond 100 in path order, with only a diagnostic. There is no aggregate byte or time cap. The limits are 50 MiB per blob and 10 s per parse, per file, over up to 100 lockfiles and two sides.
- AC3.3 and AC3.6: `direct` comes from a "sibling `package.json`" / `pyproject.toml". There is no AC for a missing, malformed or oversized (5 MiB) manifest. The default `direct` value is not stated, and the table says only "else unknown" for scope.
- AC5.6: invalid-name entries are "dropped" with one diagnostic per file. Nothing says what a head-side `invalid-entry` means downstream. A dropped package is silently absent from the gate unless M4 treats it as "could not verify".
- AC3.5: `unpinned` is emitted for non-exact lines. `name==1.0.*` and `--index-url` / `--extra-index-url` / `--find-links` lines (dependency-confusion vector) are not addressed.
- AC2.4: `pull_request_target` is "ignored and logged" in the design's `context.ts`, but no AC covers it.
- AC1.2 and the design's mode check cover the head side. The base side of a rename or modification (a base blob that is a symlink) is not covered.
- Edge cases per requirement: Story 1 has 6 ACs, Story 4 has 7, and Story 5 has 8. Stories 3 and 6 have thin failure coverage (see above).
- SPEC §8 comment example: "lodash 4.17.15 (transitive via `foo`)". No requirement captures a parent or `via` relationship.

### Criteria Completeness — Findings

- **CC-1 (HIGH, 0.85)**: A gate bypass through AC3.8 and AC4.6. A PR that migrates a base `package-lock` v1 (or pnpm 5.x, an old poetry lock) to a supported format while adding a malicious package reports no changes, and the only trace is a base-side diagnostic. The spec says base failures are "fail open", but it does not say the diagnostic must reach the user as a warning. This hits SPEC §2 ("Fails open on infra errors ... warn") and §15. Remediation: add an AC that base-side `unsupported-version` (and any base-side diagnostic with a parseable head) emits a `side: base` diagnostic that M4 must surface as a "could not verify" warning. Alternatively, treat an unsupported base as empty and report all head packages as `added` with a flag. State the choice explicitly and test it.
- **CC-2 (HIGH, 0.80)**: Rename handling has no format check. If the old path is not a same-format lockfile (for example `fixtures/x.json.bak` renamed to `package-lock.json`), the base content is parsed as if it were a lockfile. It is either `malformed` (so zero changes, by AC4.6) or an equal package set (so everything is hidden). Remediation: add an AC that a rename counts only when the old path maps to the same `LockfileFormat`; otherwise base is empty (AC1.4). Add a git integration test.
- **CC-3 (HIGH, 0.80)**: Private or custom registries are not represented. `ResolvedPackage.origin` is only `registry | git | url`. A package from Artifactory or a poetry `legacy` source is `registry`, so M2/M3 would look it up on public npm or PyPI and `not-found` would **block** it (SPEC §6). Remediation: add an AC and a field (`registryUrl` or `origin: 'custom-registry'`). Define M1's rule for default vs non-default registry for npm (`resolved` host), poetry (`source.type = "legacy"`), uv (`registry` URL), pnpm (`resolution.tarball`), and berry.
- **CC-4 (MODERATE, 0.75)**: git/URL origin mapping is missing for npm, pnpm and yarn (see Evidence). Add ACs, or reword AC3.1–3.3 so "every package that is not first-party".
- **CC-5 (MODERATE, 0.70)**: No aggregate budget. Worst case is 100 files × 2 sides × 50 MiB reads and 10 s parses (~33 min, 10 GB). That conflicts with SPEC §2 and §9. Remediation: add a total byte cap and total parse budget with a diagnostic (`budget-exhausted`), and require files to be processed smallest-first or in path order with a stated skip rule.
- **CC-6 (MODERATE, 0.70)**: Head-side `invalid-entry`, `too-many-entries`, `parse-timeout` and `too-many-lockfiles` all silently drop what the gate would otherwise evaluate. Only AC4.7 says "marked `side: head`" and only for parse failure. Specify the `side` for every diagnostic and require the head ones to be M4-visible. Also note that AC1.6's path-order cut lets an attacker place the malicious lockfile at position 101.
- **CC-7 (MODERATE, 0.65)**: Missing manifest and manifest-too-large behaviour (see Evidence). Add ACs.
- **CC-8 (MODERATE, 0.60)**: No requirement for the `via`/parent relationship that SPEC §8's comment shows ("transitive via `foo`"). If it is deferred, say so in Out of Scope. Otherwise `ResolvedPackage` will need reshaping, and all six parsers reworked, in M5.
- **CC-9 [Advisory] (LOW, 0.50)**: `--extra-index-url` in requirements, `type` change (`T`) and copy (`C`) status in `git diff --raw`, and git `safe.directory` errors in containers.

**Score: 5.** The happy paths and hostile-input list are well covered. The base-side bypass, rename validation and private-registry gaps are real failure modes that lack acceptance criteria.

---

### Design Coherence — Evidence

- D3 / AC2.1 use `git merge-base base head` and read the base from `<diff_base_sha>`. SPEC §9: "Read the base version of files with `git show <base_sha>:<path>`". CLAUDE.md: "Read base files with `git show <base_sha>:<path>`". The requirements header says SPEC.md wins and must be fixed first. Task 16 updates SPEC.md only for `npm-shrinkwrap.json` (D7) and logs "D1, D2, D4, D7" in DECISIONS.md. D3 is in neither.
- SPEC §11 layout lists `src/context.ts` but no `src/git.ts`. It lists `lockfiles/{detect,npm,pnpm,yarn,pip,poetry,uv,diff}.ts` and no `limits`, `safe-parse`, `names`, `guards` or `index`. Task 16 updates `.specops/steering/structure.md` only.
- D1 / Task 3: "`eslint.config.mjs`: restrict `@actions/exec` except in `src/git.ts`". The current config uses a single `no-restricted-imports` entry with `paths`. In flat config, a later block that sets the same rule replaces the options rather than merging them. A `src/git.ts` override that omits `@actions/exec` would also drop the `child_process` and `vm` bans in that file unless it repeats them. Task 15's control checks only the `@actions/exec` import in `src/git.ts`.
- `@actions/core` 3.x depends on `@actions/exec ^3.0.0` (verified in `node_modules/@actions/core/package.json`), so the dependency claim holds.
- Dependency Decisions: a full table covers `yaml`, `smol-toml` and `@actions/exec`, with build-vs-install notes and the "Built, not installed" list. This meets the project's dependency-proposal rule. The release-date and version claims ("release 2026-09/10", "^2.9.1", "^1.9.1") are plausible but cannot be verified here.
- D4: the parse cap is cooperative, with the size cap bounding library parse time. The design admits "Synchronous JS can only be interrupted from another thread". AC5.5 promises "stop, emit `parse-timeout`" but a single `yaml.parseDocument` or `smol-toml` call on 50 MiB is not interruptible. The decision is honest but weakens SPEC §9's "cap ... parse time".
- `LockfileParser.ecosystem: EcosystemId` is reused from `src/types.ts`. `ResolvedPackage` overlaps with the existing `PackageRef` (which has `ecosystem`). Design says only "`Ecosystem` interface is replaced" and `DependencyChange` "gains origin"; the mapping `ResolvedPackage → DependencyChange.pkg` is not shown.
- D9: `sanitizeForLog` strips `\p{Cc}`, `\p{Cf}`, truncates, and prefixes a space if the result starts with `::`. The runner also honours the legacy `##[command]` form.
- Coverage: vitest thresholds are scoped to `src/lockfiles/**`. SPEC §11 also names `report/sanitize`, and the design creates `sanitizeForLog` in M1. `src/git.ts` and `src/context.ts` fall outside any threshold despite being the security boundary.
- D2: `git diff --raw -z -M --no-abbrev --no-ext-diff --no-textconv` is valid. In `-z` mode, renames emit `R<score>\0old\0new\0`. `git cat-file -s <sha>:<path>` and `git show --no-textconv` are valid. `yaml.parseDocument` options (`schema: 'core'`, `customTags`, `merge`, `maxAliasCount`, `uniqueKeys`, `prettyErrors`) exist. `maxAliasCount: 0` fails on the first alias at `toJS` time. This is consistent with the design's "rejects ... any node carries a tag" and its Task 2 verification step.
- Every requirement does map to a design element (Story 1→detect, 2→git, 3→parsers, 4→diff, 5→safe-parse/limits/names, 6→main/sanitize, 7→lint test). Rationale is given in D1–D9.

### Design Coherence — Findings

- **DC-1 (HIGH, 0.85)**: D3 and AC2.1 contradict SPEC §9 and CLAUDE.md, and the plan does not fix SPEC.md or log D3 in DECISIONS.md. The spec's own rule ("SPEC.md wins ... fix SPEC.md first and log it") is violated. The merge-base approach is defensible, because `base.sha` can move ahead of the fork point, but it must be recorded. Remediation: add a SPEC §9/§11 edit and a DECISIONS entry for D3 (and for the new `git.ts` and lockfiles helper files) to Task 16, or better to Task 3 so they land with the code.
- **DC-2 (HIGH, 0.75)**: The ESLint override design likely strips the `child_process` and `vm` bans from `src/git.ts` (flat-config rule replacement). The CLAUDE.md non-negotiable is "never execute anything". Remediation: specify that the override re-declares the full `paths` list minus `@actions/exec`, or use a separate `patterns`/`paths` entry scoped by `files`. Extend Task 15's control: `node:child_process` in `src/git.ts` must still fail.
- **DC-3 (MODERATE, 0.75)**: `ResolvedPackage` has no registry-source or parent (`via`) information (see CC-3 and CC-8). This is a design hole that later milestones need.
- **DC-4 (MODERATE, 0.70)**: D9 / AC6.3 guarantee only `::` at line start. Also strip or neutralise `##[`. Test both.
- **DC-5 (MODERATE, 0.65)**: D4 accepts a single library call that cannot be interrupted, so AC5.5 holds only for the entry loops. Make AC5.5 say so, and add a measured test that the largest allowed `yaml`/`smol-toml` input finishes within the budget on CI. The design mentions such a test but no task or AC owns it.
- **DC-6 (LOW-MODERATE, 0.60)**: Rename detection (`-M`) depends on the user's `diff.renames` config being absent or overridden. The explicit `-M` flag overrides it, so this is fine. Do state the similarity threshold. A rename with edits below 50% similarity shows as delete plus add, which is safe (everything reported as added).
- **DC-7 (LOW-MODERATE, 0.60)**: Add `report/sanitize` (and ideally `git.ts`) to the coverage thresholds per SPEC §11.
- **DC-8 (LOW, 0.55)**: Reconcile `ResolvedPackage` with the existing `PackageRef` in `types.ts` (extend or compose) to avoid two overlapping types.
- **DC-9 [Advisory] (LOW, 0.45)**: pnpm `lockfileVersion` exact match on `6.0`/`9.0` may reject `6.1` or a future `9.x`. Match by major version, with the AC saying so.

**Score: 6.** The architecture is clean and the dependency section is complete and well reasoned. The SPEC conflict is unreconciled, the lint override has a likely defect, and the data model omits fields that later milestones need.

---

### Task Coverage — Evidence

- Dependencies form a DAG: T1→{T2,T3,T5,T9}; T3→T4,T15; T2→T6,T7,T8,T10,T11; T6–T11→T12; {T3,T4,T5,T6–T11}→T13; T13→T14; T1–T15→T16. No cycles, and the Implementation Order matches the declared dependencies.
- Every design component has an owning task: `types/limits/names/guards/sanitize` (T1), `safe-parse` (T2), `git.ts` and `context.ts` (T3), `detect` (T4), `diff` (T5), six parsers (T6–T11), `index.ts` (T13), `main.ts` (T14), lint test (T15), coverage and docs (T16). Tests-first steps are present in each parser task.
- T12 lists AC5.5 (parse-timeout) but no step produces one end to end. T1 covers `ParseBudget.tick()` with a fake clock only.
- T13 AC list omits AC2.2's "SHA validated before exec for `collectChanges`" (covered in T3) and does not include a test for manifests that are too large, missing or malformed.
- T8 (yarn) AC lists AC3.3, AC3.9, AC5.2 and AC5.8. AC3.8 (unknown berry `__metadata.version`) has no task coverage. T9 has no AC5.x beyond AC5.8.
- T16 omits D3 in the DECISIONS list and has no SPEC §11 edit (see DC-1). T16 includes `dist/*` rebuilt and committed, which matches `npm run bundle` as the only producer.
- Estimated effort: T8 is rated L. T6 to T11 are M each and may be tight given the direct/scope reachability logic in pnpm (reachability through `snapshots`).
- Implementation journal records "Decomposition recommended by the gate; maintainer default is one spec with ordered tasks". Sixteen tasks are in one PR, as CLAUDE.md requires.

### Task Coverage — Findings

- **TC-1 (MODERATE, 0.75)**: No task or test produces a `parse-timeout` diagnostic from a real parser path (AC5.5). Remediation: in T12, inject a fake clock into `ParseBudget` through `collectChanges` and assert the diagnostic code, plus an assertion that other lockfiles are still processed.
- **TC-2 (MODERATE, 0.70)**: The tasks for the fixes above are absent: base-side warning policy (CC-1), rename format check (CC-2), registry-source field (CC-3), aggregate budget (CC-5). Each needs an owner among T3/T4/T13 and an AC.
- **TC-3 (MODERATE, 0.65)**: T16 should add D3, SPEC §9/§11 edits, and the `report/sanitize` coverage threshold. T3 should own the ESLint negative control for `child_process` in `src/git.ts`.
- **TC-4 (LOW-MODERATE, 0.60)**: T8 lacks AC3.8 for berry. T6 to T11 lack `__proto__` package-name coverage at parser level (only in T12, acceptable).
- **TC-5 [Advisory] (LOW, 0.45)**: Consider splitting T8 (L) into v1 and berry sub-tasks, and add a pass in T16 that greps test titles for every AC id.

**Score: 7.** The task graph is a valid DAG, every design component is owned, and tests-first is built in. The remaining gaps mostly follow from missing requirements, not from structure.

---

### Verdict: fail

Three dimensions are below 7 (Testability 6, Completeness 5, Design Coherence 6). Revise and re-evaluate. The failures are fixable with spec edits, with no redesign needed.

### Top remediation items (ordered)

1. **CC-1**: Close the base-unsupported or unparseable bypass. State how a `side: base` diagnostic surfaces as a "could not verify" warning, or treat an unsupported base as empty. Add an AC and a Task 13 test (v1→v3, pnpm 5→9).
2. **DC-1**: Reconcile D3 and AC2.1 (merge-base) with SPEC §9 and CLAUDE.md. Edit SPEC.md §9/§11 (and note `git.ts` and the lockfiles helper files), log D3 in DECISIONS.md, and add this to Task 3 or 16.
3. **CT-1**: Rewrite AC5.3 and Task 2. V8 `JSON.parse` accepts 100 000-deep JSON, so require a depth cap in the walker and a flow-style YAML fixture. State the cap value.
4. **CC-3 / DC-3**: Add registry-source information to `ResolvedPackage` (private registry, poetry `legacy`, uv non-PyPI registry) so M3 does not issue `not-found` blocks. Add the AC and per-format rules.
5. **CC-2**: Require rename old path to map to the same format, otherwise base is empty. Add a git integration test.
6. **DC-2**: Specify the ESLint override so `src/git.ts` keeps the `child_process` and `vm` bans, and add the negative control to Task 15.
7. **CC-5 / CC-6**: Add aggregate byte and time budgets, and define the `side` of every diagnostic plus its M4 meaning (head-side `invalid-entry`, `parse-timeout`, `too-many-lockfiles`).
8. **CC-4**: Add git and URL `origin` ACs for npm, pnpm and yarn. **CC-7**: add manifest missing, malformed and too-large ACs.
9. **CT-2 / CT-3 / CT-4 / CT-5**: Pin down the version comparator (semver and PEP 440), per-format duplicate handling, supported-version sets, and the `# via` grammar.
10. **DC-4 / DC-5 / DC-7 / TC-1**: Neutralise `##[` in `sanitizeForLog`. Own an end-to-end `parse-timeout` test and a library-step timing test. Add `report/sanitize` to the coverage thresholds.

---

## Spec Evaluation — Iteration 2 (2026-12-12)

Evaluator: fresh-context sub-agent

| Dimension | Score | Pass (>=7) |
| --- | --- | --- |
| Criteria Testability | 8 | Yes |
| Criteria Completeness | 7 | Yes |
| Design Coherence | 7 | Yes |
| Task Coverage | 8 | Yes |

requirements.md, design.md and tasks.md ("Revision 2") were re-read in full. No HIGH findings remain. The Moderate findings below should be fixed during implementation or with small spec edits.

### Status of iteration-1 findings

| Id | Status | Evidence |
| --- | --- | --- |
| CT-1 | Resolved | AC5.3 now says no throw, no package from inside the nested value, `malformed` only if anything, and states that V8 `JSON.parse` accepts the input. It uses flow-style YAML and TOML inline arrays, with generators in Task 2. |
| CT-2 | Partially | D10 adds a 7-row table. Residual: the `2.0` vs `2.0.0` row says "equal (then code units: `2.0` < `2.0.0`)", which is self-contradictory. The tokenisation of `1.0rc1` ("split on `.` `-` `+`") does not yield a `rc` marker. Numeric pre-release ids (`rc.2` vs `rc.10`) are unspecified. |
| CT-3 | Resolved | AC5.8 is per format. It introduces a new contradiction (see CT-8). |
| CT-4 | Resolved | AC3.8 enumerates the supported sets for every format, plus "neither marker" for yarn. Residual: a missing `lock-version` in poetry is unspecified. |
| CT-5 | Resolved | AC3.4 defines the `# via` grammar (single-line, multi-line, `-r`). Fixtures are listed in Task 9. |
| CT-6 | Resolved | AC6.1 is scoped to in-process `run()` under 1.5 s, with two git calls and an explicit note on the Node start-up exclusion. |
| CT-7 | Resolved | `test/spec-coverage.test.ts` is added (Task 16). It checks title mentions only. |
| CC-1 | Resolved | AC4.6: a base `unverified` failure with a parsed head makes all head packages `added` with `baselineUnavailable`. Task 13 tests v1→v3 migration with real git. |
| CC-2 | Resolved | AC1.4: rename only if same family, else base empty. Task 13 tests `notes.json.bak` → `package-lock.json`. |
| CC-3 | Partially | `registry` is added with per-format rules (D6). Residual: berry is `registry: null` always (a documented limitation, `.yarnrc.yml` is not read). See CC-10. |
| CC-4 | Resolved | D6 table gives git/url/registry rules for all formats. |
| CC-5 | Resolved | AC5.9 (200 MiB, 30 s) and `budget-exhausted`. See CC-12 on ordering. |
| CC-6 | Resolved | The diagnostic catalogue defines side and impact for every code, and AC4.7 defines the head-side behaviour. |
| CC-7 | Resolved | AC3.10 and `manifest-unavailable` (degraded). |
| CC-8 | Resolved | `via?` is reserved on `DependencyChange` and "transitive via" is explicitly deferred to M5 in Out of Scope, with a cross-spec blocker. |
| CC-9 | Resolved | `extra-index-url` diagnostic, `T` status in AC1.1, and AC2.5 `safe.directory` hint. |
| DC-1 | Resolved | D3 now edits SPEC §9 and CLAUDE.md in Task 3 with DECISIONS.md. Task 16 adds SPEC §11. |
| DC-2 | Resolved | D1 uses a shared `RESTRICTED_PATHS` array, an override that re-declares all bans except `@actions/exec`, and AC7.2 controls for `node:child_process` and `node:vm` in `src/git.ts`. |
| DC-3 | Resolved | `registry` is added to the data model, and `via?` is reserved. |
| DC-4 | Resolved | AC6.3 handles `::` and `##[`. See DC-10 on the space-insertion technique. |
| DC-5 | Partially | AC5.5 admits the limit and adds a throughput test. See CT-9, which says the test is benign-input only. |
| DC-6 | Resolved | AC1.4 states the 50% similarity and the safe direction. |
| DC-7 | Resolved | Thresholds now include `report/sanitize`, `git.ts` and `context.ts`. |
| DC-8 | Resolved | `ResolvedPackage` is documented as the internal parser output, mapped to `DependencyChange.pkg`. |
| DC-9 | Resolved | pnpm matches by major and accepts 6.1 (Task 7). |
| TC-1 | Resolved | Task 13 has end-to-end `parse-timeout` and `budget-exhausted` with a fake clock. |
| TC-2 | Resolved | Owners for the new ACs exist (Tasks 3, 4, 5, 13). |
| TC-3 | Resolved | D3, SPEC §9/§11 and the coverage thresholds are in Tasks 3 and 16. |
| TC-4 | Resolved | Task 8 covers berry AC3.8. |
| TC-5 | Partially | The AC-id check is added. Task 8 (L) is still not split. This is advisory. |

---

### Criteria Testability — Evidence

- AC5.3, AC6.1, AC3.8 and AC4.2 now have concrete oracles. AC2.5 lists three stderr-to-hint mappings. AC6.3 lists exact character classes and prefixes. The D10 table gives seven comparator cases.
- AC5.8 lists the outcome per format. The requirements.md catalogue row `invalid-entry` says "entry dropped: invalid name, overlong field, conflicting pins". AC5.8 says conflicting pins give "both reported plus `invalid-entry`".
- D10 row: "`2.0` | `2.0.0` | equal (then code units: `2.0` < `2.0.0`)".
- AC5.5: "5 MiB YAML and TOML each parse in < 1 s on CI" is the stated evidence that the 50 MiB cap bounds the library call to about 10 s. Task 12 runs this on benign synthetic input.
- AC5.6: "one `invalid-entry` diagnostic per file with the count and the first offending name". AC5.4 and AC5.8 also emit `invalid-entry` from other causes. The grouping of causes into one diagnostic is not stated.

### Criteria Testability — Findings

- **CT-8 (MODERATE, 0.80)**: The catalogue says conflicting pins are dropped. AC5.8 says both are reported. The test oracle is ambiguous. Remediation: pick one (reporting both is the safer gate behaviour) and fix the catalogue row.
- **CT-9 (MODERATE, 0.65)**: The AC5.5 throughput test uses benign 5 MiB input and extrapolates linearly to 50 MiB (about 10 s). A hostile shape (millions of tiny nodes, long flow sequences, TOML with many tables) can be super-linear, and one library call is not interruptible. 50 MiB at under 3 MB/s would already break the per-file 10 s and the aggregate 30 s budgets. Remediation: run the throughput test on adversarial shapes. Consider a lower cap for YAML/TOML (for example 10 MiB) than for JSON, as SPEC §9 only says "e.g. 50 MB".
- **CT-10 (LOW-MODERATE, 0.60)**: D10: fix the self-contradictory `2.0` vs `2.0.0` row. Define tokenisation for `1.0rc1`, and numeric pre-release identifier comparison. Wrong picks only affect `previousVersion`, so severity is low.
- **CT-11 [Advisory] (LOW, 0.45)**: `spec-coverage.test.ts` checks that an AC id appears in a title, not that the test asserts it. It is a useful guard against omissions but weak evidence of coverage.

**Score: 8.** Almost every AC has a binary, fixture-checkable outcome. The remaining issues are two internal contradictions and one unproven performance assumption.

---

### Criteria Completeness — Evidence

- Base failures are now covered by AC4.6, with a rationale. Head failures are covered by AC4.7 (whole-file vs entry-level). AC4.6 lists five base-side codes. The catalogue also lists `git-error` (side both) and `not-regular-file` for base.
- AC1.3: a non-regular base blob is treated as empty without `baselineUnavailable`. AC1.5 does the same for an added file.
- AC3.6 (poetry): scope comes from the manifest groups for direct names, with `category` as a fallback when the manifest is unavailable. Nothing specifies scope for transitive packages when the manifest is available.
- D6: berry `npm:` → `registry: null`, "registry lives in `.yarnrc.yml`". Requirements Constraints repeats this as a documented limitation.
- D6: `origin` and `registry` are derived from fields inside the PR's lockfile. Design Security: "Private registries surfaced (`registry`) so M3 never looks up a private package on the public registry". The design says in D6 that git/url packages are reported "so M3 skips registry lookups for them".
- AC5.9: lockfiles are processed "in path order" under aggregate budgets (200 MiB, 30 s). After exhaustion, the rest get one `budget-exhausted` (head, unverified).
- AC3.5: `unpinned` is `unverified`. Hand-written requirements files with ranges will produce this diagnostic on every change.
- AC3.2: pnpm "major is 6 or 9".

### Criteria Completeness — Findings

- **CC-10 (MODERATE, 0.70)**: yarn berry users with private registries get `registry: null` and so would be looked up on the public registry, which can trigger `not-found` blocks (SPEC §6). The limitation is documented, but nothing prevents it. Remediation: read the base-ref `.yarnrc.yml` (`npmRegistryServer`, `npmScopes`) as a sibling manifest, or emit a `degraded`/`unverified` signal when a berry lock has `npm:` resolutions and a `.yarnrc.yml` exists. Alternatively add an explicit M3 contract note.
- **CC-11 (MODERATE, 0.70)**: `origin` and `registry` are PR-controlled values that tell later milestones to skip lookups (git/url/custom registry). An attacker can edit `resolved` to claim `git+https://…` or a custom registry for a hallucinated or malicious name and possibly dodge `not-found`. The spec does not say that non-default origin still gets OSV `malicious` checks, or that M4 should warn. Remediation: add an AC or interface note, and an entry in `docs/threat-model.md`, saying that non-registry and custom-registry packages are still reported and checked against OSV, and that M3/M4 must not treat them as trusted.
- **CC-12 (LOW-MODERATE, 0.60)**: Aggregate budget processing order is path order, which an attacker controls. A PR adding large lockfiles at early paths pushes the real change into `budget-exhausted`. This is surfaced as `unverified` (so safe in `fail-closed`), but in default warn mode the effect is a warning only. Remediation: process smallest-first, or reserve budget per file. Document the choice.
- **CC-13 (LOW-MODERATE, 0.60)**: AC4.6 omits a base-side `git-error` (blob read failure) and `budget-exhausted` from its trigger list, and AC1.3's empty-base rule for a symlink base differs from `baselineUnavailable`. State the intended behaviour for each.
- **CC-14 (LOW-MODERATE, 0.55)**: Transitive scope is unspecified for poetry (manifest present) and for yarn berry beyond `unknown`. Affects only `dev-deps-warn-only`. A poetry lock with `lock-version` missing is also unspecified.
- **CC-15 [Advisory] (LOW, 0.45)**: `unpinned` being `unverified` will make M4 warn on every PR touching a range-pinned requirements file. This is intended, but consider `degraded` for bare-name lines.

**Score: 7.** The earlier bypasses are closed and each requirement now has several edge cases. The remaining gaps are mostly cross-milestone trust questions and a few unspecified corners.

---

### Design Coherence — Evidence

- D1 now spells out flat-config replacement semantics and a shared array. D3 gives a worked example of why the merge base is correct (a package removed on `main` after branching). The SPEC §9, SPEC §3, SPEC §11 and CLAUDE.md edits are assigned to Tasks 3 and 16 with DECISIONS.md entries.
- D4 states aggregate budgets and the throughput check. D5 ties diagnostics to `impact`. D6 gives per-format origin and registry rules. D10 gives a comparator table.
- Dependency Decisions table is intact. It adds `npm audit` after install and replaces release-date claims with `time.modified`.
- AC6.3 / D9: "inserts a space before any leading `::` or `##[`".
- `eslint.config.mjs` `no-restricted-imports` uses exact `paths`. D1 does not mention subpath imports such as `@actions/exec/lib/exec`.
- Each requirement still maps to a design component.

### Design Coherence — Findings

- **DC-10 (MODERATE, 0.55)**: Inserting a leading space may not neutralise a workflow command. I recall the runner trimming leading whitespace before checking for `::`, but I could not verify it here. The AC leaves the technique to the implementer. Remediation: require every logged line to start with fixed, non-PR text (for example `  + `, `depgate: `), which is robust either way, and assert it in Task 14 with the `\n::error::` and `##[` fixtures. Keep the space rule only as defence in depth.
- **DC-11 (LOW-MODERATE, 0.60)**: The no-restricted-imports confinement matches exact module names. Subpath imports of `@actions/exec` would bypass it. Add `patterns` (for example `@actions/exec/*`) and a Task 15 sample.
- **DC-12 (LOW-MODERATE, 0.55)**: D4's claim that library steps are bounded by the size cap depends on CT-9. Until measured on adversarial input, "cap parse time" in SPEC §9 is only partly met. M6 owns the worker-thread fallback; make sure the M1 DECISIONS entry says so plainly.
- **DC-13 [Advisory] (LOW, 0.45)**: Task 3 edits CLAUDE.md, a project instruction file, alongside code. This is stated in the spec header and needs maintainer approval, so call it out in the PR description.

**Score: 7.** The earlier conflict with SPEC is reconciled with a clear rationale, and the dependency section remains complete. Remaining issues are about the robustness of the log-injection technique, lint confinement edges and the unproven parse-time bound.

---

### Task Coverage — Evidence

- DAG check: T1→{T2,T3,T5,T9}; T3→{T4,T15}; T2→{T6,T7,T8,T10,T11}; T6–T11→T12; {T3,T4,T5,T6–T11}→T13; T13→T14; all→T16. No cycles, and the Implementation Order matches.
- New components all have owners: `classifyNpmResolved`/`classifyPypiIndex` and `AggregateBudget` (T1), `hintFor` (T3), `compareVersions` (T5), `spec-coverage` (T16), SPEC/CLAUDE.md edits (T3, T16).
- Task 13 lists AC1.3–AC1.6, AC2.1, AC2.3, AC2.5, AC3.10, AC4.3, AC4.6, AC4.7, AC5.5 and AC5.9. Its test steps cover base-unparseable, rename cases, merge base ≠ base tip and v1→v3 migration. The AC list does not include AC1.7 (covered in Task 4) or a base-symlink case.
- Task 12 covers AC5.2–AC5.8. AC5.4 per-parser entry counting is tested only through the hostile corpus.
- Task 13 effort is raised to L. Task 8 is still L as one unit.

### Task Coverage — Findings

- **TC-6 (LOW-MODERATE, 0.60)**: Task 13 has no step for a base-side symlink or non-regular blob (AC1.3 second sentence), and none for base-side `git-error` (CC-13). Add them once the behaviour is decided.
- **TC-7 (LOW-MODERATE, 0.55)**: Task 3 mixes code, lint config and three documentation edits (SPEC, CLAUDE.md, DECISIONS) at effort M. The doc edits are cheap but approval-sensitive. Consider a separate checklist item so they are not forgotten if code lands first.
- **TC-8 [Advisory] (LOW, 0.45)**: Task 8 (yarn v1 and berry, L) could be split in two for review size. No dependency problem results either way.

**Score: 8.** The graph is valid, every design component and new AC has an owner, and the iteration-1 task gaps are closed. Remaining items are small.

---

### Verdict: pass

All four dimensions are at or above 7 (8 / 7 / 7 / 8). Scores are not identical. No HIGH findings. Of the iteration-1 findings, 26 are resolved, 4 are partial, 0 unresolved.

### Top remediation items (ordered)

1. **CC-11**: State that git/URL/custom-registry packages are still reported and OSV-checked, and add the PR-controlled-origin risk to the threat model.
2. **CT-8**: Reconcile the catalogue row with AC5.8 on conflicting pins.
3. **CT-9 / DC-12**: Test throughput on adversarial YAML/TOML shapes, and consider a lower YAML/TOML size cap than 50 MiB.
4. **DC-10**: Require a fixed non-PR prefix on every log line, and test `::` and `##[` injection through the real log call.
5. **CC-10**: Handle yarn berry private registries (read base `.yarnrc.yml`, or emit a signal).
6. **CC-13 / TC-6**: Define and test base-side `git-error` and symlink-base behaviour.
7. **CT-10**: Fix the `2.0` vs `2.0.0` row and define `rc`/PEP 440 tokenisation and numeric pre-release comparison.
8. **CC-12 / DC-11 / CC-14**: Budget processing order, `@actions/exec` subpath lint pattern, and transitive scope for poetry/berry.


## Implementation Evaluation — M1a, Iteration 1 (2026-12-12)

Evaluator: fresh-context sub-agent. Scope: Tasks 1–8, 12 (npm family), 13–16. Python (Tasks 9–11, AC3.4–AC3.7) deferred to M1b and not penalised; Python lockfiles are confirmed not silently skipped (`src/lockfiles/index.ts:146-155`, test `collect.test.ts:339`).

| Dimension | Score | Pass |
| --- | --- | --- |
| functionalityDepth | 6 | No |
| designFidelity | 8 | Yes |
| codeQuality | 8 | Yes |
| testVerification | 7 | Yes |

### functionalityDepth — 6

Evidence
- Core flow works: merge-base diff, renames, symlink/submodule, AC4.6 baseline fallback, budgets and yarn/pnpm/npm parsers behave as specified; `npm test` 372/372.
- Probe against the shipped `dist/parse-worker.js` (read-only script in scratchpad) showed two ways a PR can add a registry package that the diff never reports:
  - yarn v1 header `"evil@^1.0.0", "evil@file:./x":` with a registry `resolved` returned `packages: []` and only a `manifest-unavailable` (degraded) diagnostic. Cause: `src/lockfiles/yarn.ts:175` `if (entry.descriptors.some((d) => /@(?:file|link):/.test(d))) continue;` skips the whole entry if ANY descriptor is local, ignoring `resolved`.
  - npm `node_modules/evil: {name:"lodash", version:"4.17.21", resolved:".../evil/-/evil-1.0.0.tgz"}` is reported as `lodash@4.17.21 registry`, which exists on base, so nothing is reported (`src/lockfiles/npm.ts:57-60`: name/version are trusted and never cross-checked against `resolved`; `names.ts:70-78` only derives a registry prefix from the tarball URL).
- AC4.3 by design suppresses any name@version already on base even if origin changes registry → git/url (`diff.ts:86`).

Findings
- F1 (HIGH, 0.90) yarn v1 `some()` skip hides a package; consequence: new dependency invisible to every later check, and no unverified diagnostic.
- F2 (MODERATE, 0.70) npm/pnpm/berry name+version are lockfile-asserted and not tied to `resolved`/tarball name (classic lockfile injection); consequence: gate bypass by relabelling.
- F3 (MODERATE, 0.60) Same name@version moving from registry to `git`/`url` origin is dropped (AC4.3, spec-conformant but a hide vector; spec says integrity-only is M3, origin change is not integrity-only).
- F4 (LOW, 0.5) `readSide` catch labels any thrown error (including worker spawn failure) as `git-error` (`index.ts:134-136`).
- F5 [Advisory] `pnpm.ts:104,102` `push(...bigArray)` can throw RangeError on very large importer maps; fails safe to `malformed`.

### designFidelity — 8

Evidence
- Git only via `src/git.ts` with arg arrays, `silent: true`, SHA validation (`git.ts:7,38-44,98-101`); base read at the merge base (`index.ts:80-81,171`); `--no-textconv`, `--no-ext-diff`; paths cannot inject options because they follow `sha:`.
- YAML core schema, tags/anchors/aliases/merge/duplicates rejected, linear duplicate check, pre-pass depth caps (`safe-parse.ts:21-85`); probes with 100k compact `- - -`, `? ?`, `a: a:` inputs returned `malformed` in under 0.4 s.
- Worker with hard terminate and 1 GiB heap cap; fresh worker after kill (`worker-host.ts:44-97`); all logging prefixed `depgate: ` and sanitised (`main.ts:12,15-28`).
- Recorded deviations (worker thread, berry 4–10, `uniqueKeys:false`, direct = root or workspace) are justified in `implementation.md`.

Findings
- F6 (MODERATE, 0.65) Base-side diagnostics stay `impact: 'unverified'` (`index.ts:176`), but the catalogue says base-side impact is carried by `baseline-unavailable` (`requirements.md` catalogue note). M4 reading `impact` literally would block on a base problem.
- F7 (LOW, 0.5) `docs/threat-model.md` referenced by CLAUDE.md does not exist yet, so the F2/F3 risks are unrecorded (M6 item).
- F8 (LOW, 0.5) Python families reuse code `unsupported-version` with a free-text "M1b" message (`index.ts:150`), which M4 cannot distinguish from a real version problem; acceptable as a transitional measure.

### codeQuality — 8

Evidence
- Small modules with clear boundaries; parsers pure; `PackageCollector` and `runParser` centralise validation and exception to diagnostic conversion (`collector.ts:39-125`); prototype-safe guards (`guards.ts`); strict types, lint and typecheck clean.
- Worker host settles once, removes listeners, `kill()` nulls `worker` synchronously so no double-terminate race (`worker-host.ts:44-48,56-65`).

Findings
- F9 (MODERATE, 0.6) The lint ban is bypassable: `await import('node:child_process')` and `createRequire(import.meta.url)('node:child_process')` both pass `npx eslint --stdin --stdin-filename src/x.ts` (verified). `eslint.config.mjs:36-41` only bans non-literal `ImportExpression`.
- F10 (LOW, 0.5) No `error` listener between parses: a worker error while idle would be an unhandled `error` event on the main thread (`worker-host.ts:90-92`); very unlikely.
- F11 (LOW, 0.5) `logDiff` emits one line per change with no cap (`main.ts:40`); up to millions of lines for hostile lockfiles. Bounded by the 200 MiB budget but noisy.
- F12 [Advisory] `sanitizeForLog` can return 201 chars after the leading-space fix (`sanitize.ts:21`); `setFailed(error.message)` in `main.ts:98` is unsanitised (runner escapes it, so only cosmetic).

### testVerification — 7

Evidence
- Suite run: 19 files, 372 tests pass. Real-git integration tests (`lockfiles.git.test.ts`, `main.test.ts:100-130`), real-world pinned fixtures, a hostile corpus with prototype-pollution `afterEach`, stand-in workers for terminate/crash/exit, and lint-ban tests via the ESLint API.
- Tests assert exact outputs (package lists, diagnostic codes/sides/impact), so they would fail on wrong behaviour in most areas.

Findings
- F13 (HIGH, 0.85) No test covers a yarn v1 header mixing a `file:`/`link:` descriptor with a registry range, nor an npm entry whose `name`/`version` disagree with `resolved`; the F1 and F2 bugs are untested.
- F14 (MODERATE, 0.7) `test/spec-coverage.test.ts:32-38` only checks that an AC id appears in some test title; `hostile.test.ts` tags every row with AC5.2/5.6/5.7/5.8, so coverage is nominal.
- F15 (MODERATE, 0.6) `hostile.test.ts` AC5.3 YAML tests are tolerant (`every(...)` over a possibly empty list, "malformed if anything"), so they pass vacuously if packages are empty; the real worker bundle is exercised only in `scripts/smoke-dist.mjs`, not in `npm test`.
- F16 [Advisory] The parse-timeout unit test relies on the 1000-tick check granularity (`budgetMs: -1` with 5 000 entries).

### Multi-Persona Review

| id | persona | severity | confidence | finding | file:line | remediation |
| --- | --- | --- | --- | --- | --- | --- |
| P1-1 | Security | P1 | HIGH (0.90) | yarn v1 entry with any `file:`/`link:` descriptor is skipped even when `resolved` is a registry tarball; PR hides a new dependency with no unverified diagnostic | src/lockfiles/yarn.ts:175 | Decide first-party from `resolved` only (or require every descriptor local); emit `invalid-entry` on mixed headers; add hostile fixture + test |
| P1-2 | Security | P1 | MODERATE (0.70) | Entry name/version are not validated against `resolved` tarball (`.../<name>/-/<name>-<ver>.tgz`); relabelling a new package as one already on base hides it | src/lockfiles/npm.ts:57-72, names.ts:70-78 | When the tarball URL has a `/-/` form on a registry, require its name/version to match, else `invalid-entry` (unverified) or report by tarball identity |
| P2-1 | Security | P2 | MODERATE (0.60) | Same name@version moving registry → git/url is dropped by the diff | src/lockfiles/diff.ts:86 | Treat an origin or registry change as `changed` (or add a flag M3 reads); update AC4.3 |
| P2-2 | Standards | P2 | MODERATE (0.60) | Lint ban bypass via literal dynamic import and `createRequire` | eslint.config.mjs:36-41 | Ban `ImportExpression` with banned literals and `node:module` `createRequire`; extend lint-bans tests |
| P2-3 | Correctness | P2 | MODERATE (0.65) | Base-side diagnostics keep `impact: unverified` | src/lockfiles/index.ts:176 | Downgrade base-side diagnostics to `degraded`, or document that M4 must key on `side` |
| P2-4 | Testing | P2 | HIGH (0.85) | No tests for the P1 cases | test/lockfiles/yarn.test.ts, npm.test.ts | Add tests first, then fix |
| P2-5 | Testing | P2 | MODERATE (0.70) | Spec-coverage check is title-only; AC tags on `it.each` rows overstate coverage | test/spec-coverage.test.ts:32 | Tag only the rows that assert the AC; consider an explicit AC to test map |
| P3-1 | Correctness | P3 | LOW (0.5) | Parse/worker failures are labelled `git-error` | src/lockfiles/index.ts:134-136 | Separate the catch for git and parse |
| P3-2 | Security | P3 | LOW (0.5) | Unbounded per-change log lines | src/main.ts:40 | Cap logged changes (for example 500) with a summary line |
| P3-3 | Correctness | P3 | LOW (0.5) | `push(...arr)` RangeError risk on huge maps | src/lockfiles/pnpm.ts:102,117 | Use loops |
| P3-4 | Correctness | P3 | LOW (0.45) | Idle worker `error` event unhandled | src/lockfiles/worker-host.ts:36-42 | Attach a persistent error handler |
| P3-5 | Standards | P3 | LOW (0.5) | `docs/threat-model.md` missing; pending Python reuse of `unsupported-version` | CLAUDE.md, src/lockfiles/index.ts:150 | Track for M6/M1b |

### Test run

Command: `npm test` (plus `npm run -s typecheck`, `npm run -s lint`).
Summary: 19 test files, 372 tests, all passed (about 4.7 s); typecheck and lint clean. `npm run bundle` and coverage not run (read-only evaluation). Additional read-only probes were run against `dist/parse-worker.js` and ESLint stdin (no repo files modified).

### Verdict: fail

functionalityDepth is 6 (below 7), and P1-1 is a HIGH-confidence P1 (P1-2 is a MODERATE P1).

### Remediation items (ordered)

1. P1-1: fix the yarn v1 skip rule; add a hostile fixture and tests first.
2. P1-2: cross-check name/version against the `resolved` tarball for npm, pnpm and yarn; test the mismatch.
3. P2-1: decide and implement the origin/registry-change policy (amend AC4.3 and DECISIONS.md if kept as is).
4. P2-3: settle base-side `impact` semantics.
5. P2-2: close the lint-ban bypasses and extend `lint-bans.test.ts`.
6. P2-5 / F15: tighten AC-to-test mapping and make AC5.3 YAML assertions non-vacuous.
7. P3 items.


## Implementation Evaluation — M1a, Iteration 2 (2026-12-12)

Evaluator: fresh-context sub-agent. Reviewed commits 0ee1c22 and 53acc73. Read-only; probes run against the committed `dist/parse-worker.js` and ESLint stdin.

| Dimension | Score | Pass |
| --- | --- | --- |
| functionalityDepth | 7 | Yes |
| designFidelity | 8 | Yes |
| codeQuality | 8 | Yes |
| testVerification | 7 | Yes |

### Iteration-1 findings: status

| Finding | Status | Evidence |
| --- | --- | --- |
| P1-1 / F1 yarn v1 `some()` skip | Resolved | `yarn.ts:175-187` classifies by `resolved`; probe of `"evil@^1.0.0", "evil@file:./x"` now returns `evil@1.0.0 registry`. Tests added (`yarn.test.ts`, AC3.3a x2). |
| P1-2 / F2 name/version vs tarball | Partially resolved | `collector.ts reconcile()` + `names.ts tarballIdentity()`: relabel `lodash@4.17.21` with `.../evil/-/evil-1.0.0.tgz` now yields `evil@1.0.0` plus `invalid-entry`. Fail-open gaps remain (see N1, N2). |
| P2-1 / F3 origin swap | Resolved | `diff.ts:86-103` reports `changed` with `previousSource`; AC4.3 tightened; logged in `main.ts`. |
| P2-2 / F9 lint bypass | Resolved | `eslint.config.mjs` now bans literal dynamic import of child_process/vm/module, `createRequire`, `process.binding`; the two earlier bypass snippets now fail lint; tests in `lint-bans.test.ts`. |
| P2-3 / F6 base impact | Resolved | `index.ts:176-181` downgrades base diagnostics to `degraded`; requirements catalogue updated. |
| P2-4 / F13 missing tests | Resolved for the cases fixed | New tests for both P1s; none for the gaps below. |
| P2-5 / F14 title-only AC check | Not resolved | `spec-coverage.test.ts` unchanged. Advisory-level. |
| F15 vacuous AC5.3 YAML tests | Resolved | Tests now assert `malformed` explicitly (`hostile.test.ts`). |
| P3-1 git-error label | Resolved | `index.ts:136` uses `malformed` for non-Git errors. |
| P3-2 log cap | Resolved | `main.ts` caps at 500 with a summary line; test AC6.2. |
| P3-3 spread RangeError | Resolved | loops in `pnpm.ts`, `index.ts`. |
| P3-4 idle worker error | Resolved | persistent `error` handler, `worker-host.ts:41-44`. |
| P3-5 threat model / Python code reuse | Not resolved (deferred, M6 / M1b) | Accepted. |

### functionalityDepth — 7

Evidence: both iteration-1 P1 reproductions no longer hide the package. But the tarball cross-check fails open: any URL for which `tarballIdentity` returns null is trusted.
- Probe (default host, entry `lodash@4.17.21`, which exists on base): `https://registry.npmjs.org/%65vil/-/%65vil-1.0.0.tgz` and `.../evil/-/evil-1.0.0.TGZ` and `.../lodash/-/evil-1.0.0.tgz` all reported `lodash@4.17.21` with no diagnostic. Cause: `names.ts:98-109` returns null when the file does not end in lowercase `.tgz` or the un-decoded file stem does not start with the decoded basename; `collector.ts:80` then trusts the entry. `classifyNpmResolved` (`names.ts:72`) still classes these as the default registry.
- pnpm is not reconciled at all: key `lodash@4.17.21` with `resolution.tarball` `https://registry.npmjs.org/evil/-/evil-1.0.0.tgz` reported `lodash@4.17.21` (`pnpm.ts:132-153`, `origin()` only classifies).
- `decodeURIComponent` is unguarded (`names.ts:105`): `/evil%zz/-/...` turns the whole file into `malformed` (fail-visible, head unverified).

Findings
- N1 (MODERATE, 0.60) fail-open tarball identity (above); relabel bypass remains for percent-encoded, upper-case or mismatched-file URLs. Whether npmjs serves `%65vil` was not verified, which is why confidence is MODERATE.
- N2 (MODERATE, 0.65) pnpm `resolution.tarball` not cross-checked.
- N3 (LOW, 0.5) a version with build metadata (`1.0.0+build.1`) against `foo-1.0.0.tgz` produces a false `invalid-entry` and reports `1.0.0`.
- N4 (LOW, 0.5) `decodeURIComponent` URIError makes the entire lockfile `malformed`.

### designFidelity — 8

Evidence: remediation recorded in requirements (AC4.3, AC5.10), DECISIONS.md and implementation.md; types additive (`previousSource?`); worker and git boundaries unchanged; sanitised logging preserved (`s(prev.registry)`, `main.ts`).
Findings: N5 (LOW, 0.5) berry has no URL in the lockfile so AC5.10 cannot apply; AC5.10 text says "npm-family" but pnpm is not implemented, a spec/implementation mismatch.

### codeQuality — 8

Evidence: `reconcile()` is small and centralised in the collector; `diff.ts` change is minimal and clear; lint selectors are specific.
Findings: N6 (LOW, 0.5) `tarballIdentity` mixes a decoded tail with an undecoded file name (`names.ts:105-110`), the root of N1; it should decode once and compare, and return a "suspicious" marker instead of null when `/-/` is present but unparseable.

### testVerification — 7

Evidence: `npm test` 19 files, 388 tests, all pass; typecheck and lint clean. New tests are behavioural (exact packages and diagnostics).
Findings: N7 (MODERATE, 0.7) no tests for tarballIdentity edge cases (percent-encoding, case, file mismatch, malformed escapes, build metadata) and none for pnpm tarballs; this is why N1/N2 survived. N8 (LOW, 0.5) title-only AC coverage check unchanged.

### Multi-Persona Review

| id | persona | severity | confidence | finding | file:line | remediation |
| --- | --- | --- | --- | --- | --- | --- |
| N1 | Security | P1 | MODERATE (0.60) | Tarball cross-check fails open for percent-encoded, upper-case `.TGZ` or mismatched-file URLs on the default host; relabel bypass persists | src/lockfiles/names.ts:98-109, collector.ts:80 | Decode path segments once, compare case-insensitively, and treat a `/-/` URL whose identity cannot be parsed as an `invalid-entry` (unverified) or report by URL-derived identity |
| N2 | Security | P1 | MODERATE (0.65) | pnpm `resolution.tarball` is not reconciled with the key's name/version | src/lockfiles/pnpm.ts:132-153 | Call `reconcile` for pnpm entries with a tarball; add test |
| N7 | Testing | P2 | MODERATE (0.70) | No tests for tarballIdentity edge cases or pnpm tarballs | test/lockfiles/names.test.ts, pnpm.test.ts | Add the probes used here as tests first |
| N4 | Correctness | P3 | LOW (0.5) | Unguarded `decodeURIComponent` throws | src/lockfiles/names.ts:105 | try/catch, return null or flag |
| N3 | Correctness | P3 | LOW (0.5) | Build-metadata versions give a false mismatch | src/lockfiles/collector.ts:78-90 | Strip `+build` before comparing |
| N5 | Standards | P3 | LOW (0.5) | AC5.10 wording covers pnpm but code does not | requirements.md AC5.10 | Implement or narrow the AC |
| N8 | Testing | P3 | LOW (0.5) | Title-only AC coverage check | test/spec-coverage.test.ts:32 | Optional |

### Test run

Command: `npm test` (also `npm run -s typecheck`, `npm run -s lint`). Summary: 19 files, 388 tests passed; typecheck and lint clean. Bundle and coverage not run.

### Verdict: fail

All dimensions are at or above 7, but N1 and N2 are P1 (MODERATE) relabel-bypass findings, the same class as iteration 1's P1-2.

### Remediation items (ordered)

1. N7 then N1: add tests for percent-encoded, upper-case, mismatched-file and malformed-escape tarball URLs; make `tarballIdentity` decode once, compare case-insensitively, and fail closed (diagnostic) when a `/-/` URL cannot be parsed.
2. N2: reconcile pnpm `resolution.tarball`.
3. N3/N4: build-metadata and URIError handling.
4. N5: align AC5.10 text with the implementation.


## Implementation Evaluation — M1a, Iteration 3 (2026-12-12)

Evaluator: fresh-context sub-agent. Reviewed commit 3c2aef5 (`names.ts`, `collector.ts`, `pnpm.ts`, new tests, AC5.10). Read-only; probes run against the committed `dist/parse-worker.js`.

| Dimension | Score | Pass |
| --- | --- | --- |
| functionalityDepth | 8 | Yes |
| designFidelity | 8 | Yes |
| codeQuality | 8 | Yes |
| testVerification | 7 | Yes |

### Iteration-2 findings: status

| Finding | Status | Evidence |
| --- | --- | --- |
| N1 fail-open tarball identity | Resolved | `names.ts:99-122` decodes once, accepts `.tgz` case-insensitively, and returns `'unparseable'` for any `/-/` URL it cannot read; `collector.ts:80-87` flags it as `invalid-entry` (unverified). Re-run probes: `%65vil` and `.TGZ` now report `evil@1.0.0` + mismatch diagnostic; `/lodash/-/evil-1.0.0.tgz` and `%zz` report `lodash@4.17.21` + "cannot be parsed; entry not verified" diagnostic. |
| N2 pnpm tarball unreconciled | Resolved | `pnpm.ts:146-159` calls `reconcile` for registry-origin entries with a tarball. Probe: key `lodash@4.17.21` with an `evil-1.0.0.tgz` tarball now reports `evil@1.0.0` + mismatch diagnostic. |
| N3 build-metadata false mismatch | Resolved | `collector.ts:88-90` ignores `+build`; probe `foo@1.0.0+build.1` against `foo-1.0.0.tgz` reports it with no diagnostic. |
| N4 unguarded decodeURIComponent | Resolved | wrapped in try/catch, returns `'unparseable'` (per-entry diagnostic, no whole-file failure). |
| N5 AC5.10 wording vs pnpm | Resolved | AC5.10 names package-lock, yarn v1 and pnpm and states the unparseable-URL rule; berry has no URL, so out of scope. |
| N6 mixed decode / null on unparseable | Resolved | single decode, tri-state return. |
| N7 missing tests | Resolved | new cases in `names.test.ts`, `npm.test.ts`, `pnpm.test.ts` (+97 lines) covering the probe shapes. |
| N8 title-only AC check | Not resolved (Advisory) | `spec-coverage.test.ts` unchanged. |

### functionalityDepth — 8
Evidence: all iteration-1 and iteration-2 bypass probes (yarn mixed descriptors, npm relabel, percent-encoded, upper-case, mismatched file, malformed escape, pnpm tarball) now either re-identify the package from the tarball or emit an unverified diagnostic; real-world fixtures still produce no diagnostics (suite green).
Findings
- R1 (LOW, 0.5) On `unparseable` the entry keeps its claimed identity (`collector.ts:81-85`), so the package stays hidden if it equals one on base; it is flagged `unverified`, so M4 must treat that as a gate signal. Acceptable fail-safe but depends on M4.
- R2 (LOW, 0.4) Marker detection uses the raw pathname (`names.ts:99`), so `/%2D/` evades `tarballIdentity`; `classifyNpmResolved` then classes it `origin: url`, and AC4.3 reports a source swap against a registry base, so no hide.

### designFidelity — 8
Evidence: requirements (AC5.10), DECISIONS.md and implementation.md updated; types unchanged; boundaries unchanged. Finding R3 (LOW, 0.4): `docs/threat-model.md` still absent (M6).

### codeQuality — 8
Evidence: `reconcile`/`flagTarball` are small and single-purpose; tri-state return type is explicit. Finding R4 (LOW, 0.4): one diagnostic per file means a later real mismatch is hidden behind an earlier "unparseable" message (the package substitution still happens).

### testVerification — 7
Evidence: `npm test` 19 files, 408 tests pass; typecheck and lint clean; tests assert exact packages and diagnostics. Finding R5 (MODERATE, 0.55) the title-only AC mapping (N8) and the real worker bundle is only exercised by `scripts/smoke-dist.mjs`, not `npm test`; R6 (LOW, 0.4) no test for `+build` inside the tarball filename itself (`foo-1.0.0+build.1.tgz` would be flagged).

### Multi-Persona Review

| id | persona | severity | confidence | finding | file:line | remediation |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | Security | P3 | LOW (0.5) | Unparseable tarball keeps claimed identity; relies on M4 treating unverified as gate signal | src/lockfiles/collector.ts:81-85 | Document in M4 spec; keep |
| R2 | Security | P3 | LOW (0.4) | Raw-path `/-/` marker; encoded marker handled only via origin swap | src/lockfiles/names.ts:99 | Optionally decode before marker search |
| R4 | Correctness | P3 | LOW (0.4) | Single diagnostic per file masks later mismatch messages | src/lockfiles/collector.ts:99-102 | Count and append total |
| R5 | Testing | P3 | MODERATE (0.55) | Title-only AC coverage; worker bundle only in smoke script | test/spec-coverage.test.ts:32 | Optional |
| R6 | Testing | P3 | LOW (0.4) | No test for build metadata in tarball filename | test/lockfiles/names.test.ts | Add case |
| R3 | Standards | P3 | LOW (0.4) | Threat model doc missing | CLAUDE.md | M6 |

No P0 or P1 findings.

### Test run

Command: `npm test` (also `npm run -s typecheck`, `npm run -s lint`). Summary: 19 files, 408 tests passed; typecheck and lint clean. Bundle and coverage not run.

### Verdict: pass

All dimensions at or above 7 (8 / 8 / 8 / 7), scores not identical, no P0/P1 findings.

### Remediation items (ordered)

1. Optional: R6 test and R4 diagnostic count.
2. Carry R1 into M4 (unverified `invalid-entry` must gate under fail-closed) and R3 into M6.
3. M1b: Python parsers (Tasks 9–11).


## Implementation Evaluation — M1b + full spec, Iteration 1 (2026-12-12)

Evaluator: fresh-context sub-agent. Branch `feat/m1b-lockfile-python`, commits 6d212aa and 29ccb9c. Read-only; probes run against the committed `dist/parse-worker.js` (`pip.ts`, `poetry.ts`, `uv.ts`, `safe-parse.ts`, `registry.ts`, `index.ts`).

| Dimension | Score | Pass |
| --- | --- | --- |
| functionalityDepth | 6 | No |
| designFidelity | 8 | Yes |
| codeQuality | 8 | Yes |
| testVerification | 7 | Yes |

### Whole-spec check
`PENDING_M1B` is empty (`test/spec-coverage.test.ts:11`), every AC id (AC1.1–AC7.2, AC5.10) appears in a test title, all six families are wired in `index.ts`, `registry.ts` and the worker, and the Python families are no longer reported as unsupported. AC3.4, AC3.6 and AC3.7 are met for the shapes tested. AC3.5 is not met as written (F1).

### functionalityDepth — 6
Evidence (probes via the shipped worker):
- `-ihttps://evil.example/simple\nevil==1.0` and `-fhttps://evil.example/\nevil==1.0` → `registry: null`, no diagnostic. `pip.ts:12-13,91` only match `-i`/`-f` followed by whitespace or `=`; the attached short-option form falls into the "unknown option, skip" branch (`pip.ts:91`), silently.
- `evil==1.0\n--index-url https://evil.example/simple` → `registry: null`. `registry` is assigned while iterating (`pip.ts:70,83-85,116`), so only later lines get it, contradicting AC3.5 ("registry of every package"). A PR can therefore point installs at an attacker index, reuse a name@version that exists on base, and nothing is reported (AC4.3 compares origin and registry, both unchanged).
- uv: a `[[package]]` with no `source`, or an unrecognised source kind (`source = { newkind = "x" }`), is skipped silently as "first-party" (`uv.ts:131-133`); no diagnostic.
- uv/poetry duplicates keep the first entry per name@version and drop the rest regardless of source (`uv.ts:138-139`, `poetry.ts:121-122`): registry entry first, git entry second reports registry only (probe confirmed for both).
- Probed and fine: markers, `\` continuation with `--hash`, comment-continuation, `==1.0.*`, bare names, `-e`, `-r` are counted as `unpinned` (unverified); homoglyph names become `invalid-entry`; poetry `directory`/`file` skip is by design.
Findings
- F1 (MODERATE-HIGH, 0.75) registry/index-url handling (above): order-dependent and attached short options ignored.
- F2 (MODERATE, 0.5) uv unknown/missing `source` silently dropped.
- F3 (LOW-MODERATE, 0.4) first-wins dedupe hides a second source for the same name@version (uv, poetry).
- F4 (LOW, 0.5) `# via` annotations are PR-controlled, so `direct` can be spoofed to transitive (`pip.ts:115`); metadata only.
- F5 [Advisory] `requirements/*.txt` layouts and `constraints.txt` are not matched by AC1.1 (spec-defined).

### designFidelity — 8
Evidence: parsers follow design (tables in `design.md`), smol-toml via `parseTomlSafe` with `maxDepth` aligned to the YAML guard and duplicate keys rejected; same collector, worker and budget boundaries; DECISIONS.md and fixtures documented. Finding F6 (LOW, 0.4): AC3.5 text and implementation diverge (F1) and `extra-index-url` is only `degraded` although dependency-confusion is its main use; consistent with the spec as written.

### codeQuality — 8
Evidence: parsers are small and consistent with the npm family; shared `readPyproject`; Maps used for name keys. Finding F7 (LOW, 0.5): the `-` option fallthrough (`pip.ts:91`) is a silent catch-all, the pattern behind F1; unknown options should be counted.

### testVerification — 7
Evidence: `npm test` 22 files, 466 tests pass; typecheck and lint clean; real-world fixtures (warehouse, poetry, uv) plus hostile Python corpus and a real-git test. Findings: F8 (MODERATE, 0.7) no test for `-i`/`-f` attached forms, option-after-package ordering, uv unknown/missing source or same-version dual-source entries; F9 (LOW, 0.4) `# via` tests do not cover spoofing intent.

### Multi-Persona Review

| id | persona | severity | confidence | finding | file:line | remediation |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | Security | P1 | MODERATE (0.75) | Index URL applied only to later lines and `-iURL`/`-fURL` ignored; PR can redirect all installs to an attacker index with `registry: null` and no diagnostic | src/lockfiles/pip.ts:12-13,70-91,116 | Two-pass: collect options first; accept attached short options; count unknown options as `unpinned` or add a diagnostic |
| F2 | Security | P2 | MODERATE (0.50) | uv packages with missing/unknown `source` are silently dropped | src/lockfiles/uv.ts:131-133 | Emit `invalid-entry` for missing/unknown source |
| F3 | Security | P2 | LOW-MODERATE (0.40) | Dual-source same name@version collapses to first | src/lockfiles/uv.ts:138-139, poetry.ts:121-122 | Key dedupe on origin/registry too |
| F8 | Testing | P2 | MODERATE (0.70) | Missing tests for F1-F3 shapes | test/lockfiles/pip.test.ts, uv.test.ts, poetry.test.ts | Add as tests first |
| F4 | Correctness | P3 | LOW (0.5) | `# via` spoofing flips `direct` | src/lockfiles/pip.ts:115 | Document; metadata only |
| F7 | Standards | P3 | LOW (0.5) | Silent option catch-all | src/lockfiles/pip.ts:91 | Count unknown options |
| F5 | Standards | P3 | LOW (0.4) | `requirements/` layouts not matched | src/lockfiles/detect.ts:15 | Spec decision (v0.2) |

### Test run

Command: `npm test` (also `npm run -s typecheck`, `npm run -s lint`). Summary: 22 files, 466 tests passed; typecheck and lint clean. Bundle and coverage not run.

### Verdict: fail

functionalityDepth is 6, and F1 is a P1 at MODERATE confidence (a hide path for source swaps in requirements files, and an AC3.5 non-conformance).

### Remediation items (ordered)

1. F8 then F1: add tests, then make pip option parsing order-independent and accept attached `-i`/`-f`; report unknown options.
2. F2: diagnostic for uv missing/unknown source.
3. F3: dedupe by source as well.
4. F4/F5/F7: documentation and minor.


## Implementation Evaluation — M1b + full spec, Iteration 2 (2026-12-12)

Evaluator: fresh-context sub-agent. Reviewed commit a036011 (`pip.ts`, `diff.ts`, `poetry.ts`, `uv.ts`, new tests, AC3.5 and AC4.4). Read-only; probes run against the committed `dist/parse-worker.js` (updated in a036011).

| Dimension | Score | Pass |
| --- | --- | --- |
| functionalityDepth | 8 | Yes |
| designFidelity | 8 | Yes |
| codeQuality | 8 | Yes |
| testVerification | 7 | Yes |

### Iteration-1 findings: status

| Finding | Status | Evidence |
| --- | --- | --- |
| F1 pip index order / attached short options | Resolved | `pip.ts:73-117` two passes; `INDEX`/`EXTRA_SOURCE` accept `-iURL`/`-fURL`. Probes: `evil==1.0` then `--index-url …` → registry set; `-ihttps://…` → registry set; `-fhttps://…` → `extra-index-url` degraded; `--index-url \` continuation joined; two different indexes → last registry + `extra-index-url`. |
| F2 uv missing/unknown source | Resolved | `uv.ts:131-142`: only editable/virtual/path/directory are first-party; others become `invalid-entry` (unverified). Probes for no-source and `{newkind}` both report it. |
| F3 dual-source dedupe | Resolved | `uv.ts`, `poetry.ts` dedupe on name@version+origin+registry; probes now return both `registry` and `git` entries. |
| F4 `# via` spoof | Accepted | Comment added at `pip.ts:129`; metadata only, never affects reporting. |
| F5 `requirements/` layouts | Not resolved (Advisory, spec-defined v0.2) | |
| F6 AC3.5 text | Resolved | AC3.5 now states position independence, attached options, unknown options counted. |
| F7 silent option catch-all | Resolved | unknown options are counted as `unpinned` (probes: `--extra-index=…` abbreviation, bare `-i`, mid-line `--index-url` all surface an unverified diagnostic). |
| F8 missing tests | Resolved | +52 lines `pip.test.ts`, +24 `uv.test.ts`, +11 `poetry.test.ts`, +21 `diff.test.ts`. |

### diff.ts rewrite check
`diff.ts:7-129` tracks all sources per name@version. A head source absent from base is reported once as `changed` with `previousSource` (AC4.3); same sources → not reported; base `'unavailable'` → every head entry `added` + `baselineUnavailable` (AC4.6, `baseSide === null`); new name → `added` (AC4.1); name present with other versions → `changed` with `previousVersion` (AC4.2); output remains unique per (lockfile, name, version) with merged direct/scope (AC4.4) and the sort is unchanged (AC4.5). Full suite green (22 files, 482 tests), including the npm-family and real-git tests; no regression found.

### functionalityDepth — 8
Evidence: all iteration-1 hide probes now surface a package or an unverified diagnostic; Python shapes (markers, hashes, continuations, ranges, `-e`/`-r`, homoglyphs, dual sources) behave as specified.
Findings
- G1 (LOW, 0.5) poetry source `type` outside git/url/legacy/directory/file (for example `weird`) is reported as plain `registry` with no diagnostic (`poetry.ts:114-118`); consistent with the spec but fail-open for future Poetry source kinds.
- G2 (LOW, 0.4) `--extra-index-url` is only `degraded` although it is the dependency-confusion vector; spec-defined, M4 decision.
- G3 (LOW, 0.4) The uv invalid-entry message says "invalid name or version" for an unknown source (`uv.ts:140`, via collector wording); cosmetic.

### designFidelity — 8
Evidence: requirements, DECISIONS.md and implementation notes updated; types unchanged; boundaries unchanged. Finding G4 (LOW, 0.4): `docs/threat-model.md` still absent (M6).

### codeQuality — 8
Evidence: the two-pass pip parser is clear and the option regexes are named and commented. Finding G5 (LOW, 0.4): `diffLockfile` loop variables `base` and `head` shadow the function parameters (`diff.ts:98-103`), which hurts readability.

### testVerification — 7
Evidence: 482 tests pass; typecheck and lint clean; new tests cover the probe shapes and the diff rewrite. Findings: G6 (LOW-MODERATE, 0.5) no test for an unknown poetry source type (G1) or for option abbreviations (`--extra-index=`); G7 (LOW, 0.4) the title-only AC coverage mapping is unchanged (Advisory); the worker bundle is exercised only by the smoke script.

### Multi-Persona Review

| id | persona | severity | confidence | finding | file:line | remediation |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Security | P3 | LOW (0.5) | Unknown poetry source type treated as registry silently | src/lockfiles/poetry.ts:114-118 | Flag unknown types as `invalid-entry` |
| G2 | Security | P3 | LOW (0.4) | `--extra-index-url` only degraded | src/lockfiles/pip.ts:142-147 | M4 policy |
| G6 | Testing | P3 | LOW-MODERATE (0.5) | No tests for unknown poetry type / option abbreviation | test/lockfiles/poetry.test.ts, pip.test.ts | Add |
| G5 | Standards | P3 | LOW (0.4) | Shadowed names in diff loop | src/lockfiles/diff.ts:98-103 | Rename |
| G3 | Correctness | P3 | LOW (0.4) | Misleading wording for unknown uv source | src/lockfiles/uv.ts:140 | Dedicated message |

No P0 or P1 findings.

### Test run

Command: `npm test` (also `npm run -s typecheck`, `npm run -s lint`). Summary: 22 files, 482 tests passed; typecheck and lint clean. Bundle and coverage not run.

### Verdict: pass

All dimensions at or above 7 (8 / 8 / 8 / 7), scores not identical, no P0/P1 findings. Whole spec (AC1.1–AC7.2, AC5.10) is met with `PENDING_M1B` empty.

### Remediation items (ordered)

1. Optional: G1 diagnostic for unknown poetry source types, with G6 tests.
2. G5 rename, G3 wording.
3. Carry G2 to M4 and the threat model (M6).
