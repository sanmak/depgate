# Feature: M4 — Policy

Source: SPEC.md §6 (decision engine, overrides), §7 (configuration), §9 (base-ref reads, token handling, egress), §2 (fails open, safe rollout), §11 (`src/policy`, 85 % coverage), §14 (M4), and the decision side of §15. If this file and SPEC.md disagree, SPEC.md wins. This spec proposes the SPEC.md edits below, applied in **Task 1** before any code. Approving the spec approves them:

1. §7, §9: lockfiles are read at the merge base; `.github/depgate.yml` is read at the **base branch tip** (the event's `pull_request.base.sha`), so an old branch cannot keep an outdated policy. CLAUDE.md's non-negotiable gets the same wording.
2. §6: `dev-deps-warn-only` downgrades **vulnerability** blocks only (KEV included). `malicious` and `not-found` always block.
3. §6: `not-found` blocks for a missing package and for a missing exact version of an existing package.
4. §6: an unchecked private-registry, git or URL package gets one warning, silenced by `trust.allow-scopes` / `trust.allow-packages`, and never blocks under `fail-closed`.
5. §6: the rules for could-not-verify results, unreadable base lockfiles and unscored advisories (D4, D6, D7), and the limits of `ignore` and of the label (D8, D9).
6. §7: `trust.allow-packages` semantics (D10), and the effective defaults when neither input nor config sets a value: `mode: warn`, `fail-closed: false`.
7. §4: a GitHub API row (labels and timeline of the PR).

Initiative: `depgate-v0.1`, wave 4. Criterion ids carry an `M4-` prefix in test titles.

## Overview

M1 to M3 produce typed facts: changes, advisories, trust checks and diagnostics. M4 turns them into findings and one decision, `block`, `warn` or `allow`. It adds the policy file, ignores with expiry, the `depgate:accept-risk` label, and a failing check in `enforce` mode.

The critical safety property: **nothing in the pull request can loosen the policy applied to it.** Config comes from the base tip and the label from the GitHub API. Every failure to read an override leaves the block in place.

Out of M4: the PR comment, Markdown rendering, full job summary and SARIF (M5); persistent cache, perf budget, `docs/threat-model.md` and e2e self-test (M6).

## Verified facts (2026-12-13)

- GitHub REST `GET /repos/{owner}/{repo}/issues/{n}/labels` and `/issues/{n}/timeline`: `per_page` max 100, `page` from 1; current `X-GitHub-Api-Version` is `2026-03-10`. Timeline `labeled` / `unlabeled` events carry `id`, `actor`, `created_at` and `label.name`, and are supported for pull requests ([timeline](https://docs.github.com/en/rest/issues/timeline), [labels](https://docs.github.com/en/rest/issues/labels), [event types](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types)).
- **Not stated in those docs:** event order, and the token permission needed. D9 does not rely on order; Task 2 probes the permission.
- `action.yml` currently sets input defaults `mode: warn` and `fail-closed: 'false'`. Inputs beat config, so with those defaults the config file could never change either value.

## Glossary

- **Base tip:** `pull_request.base.sha` from the event payload.
- **Severity:** `block`, `warn` or `allow`. A finding is only created for `block` or `warn`.
- **Run-level finding:** a finding with no dependency change (for example OSV unavailable, expired ignore).
- **Private-source change:** `origin !== 'registry'` or `registry !== null` (M1, M3 D7).
- **Could-not-verify finding:** rule `could-not-verify`, source `infra`.
- **Downgrade:** a `block` turned into `warn`, with the reason recorded on the finding.

## User stories and acceptance criteria

### Story 1: Configuration (SPEC §7)

**As a** maintainer **I want** a validated policy file read from my base branch **so that** a PR cannot change its own rules.

- M4-AC1.1 THE SYSTEM SHALL read `.github/depgate.yml` only with `src/git.ts` at the base tip. WHEN the file does not exist there, THE SYSTEM SHALL use the defaults.
- M4-AC1.2 THE SYSTEM SHALL resolve `mode` and `fail-closed` as action input > config > default (`warn`, `false`). An empty or missing input counts as unset, and `action.yml` SHALL declare no default for either.
- M4-AC1.3 THE SYSTEM SHALL validate the config with a strict zod schema covering exactly the SPEC §7 keys. IF a key is unknown, has the wrong type or is out of range, THEN THE SYSTEM SHALL fail the run with a message naming the file and the full key path (for example `thresholds.epss-block`).
- M4-AC1.4 Ranges: `cvss-block` and `epss-cvss-floor` 0 to 10; `epss-block` 0 to 1; `new-package-days`, `fresh-version-days` and `low-adoption-weekly` finite and ≥ 0; `allow-scopes` entries match M3's scope pattern; `allow-packages` entries are non-empty strings of at most 214 characters; at most 1 000 entries per list.
- M4-AC1.5 Every `ignore` entry SHALL require a non-empty `id`, a non-empty `reason` (at most 500 characters) and `expires`, a real calendar date in `YYYY-MM-DD` form. `2027-02-30` SHALL be rejected.
- M4-AC1.6 IF the config is over 64 KiB, is not a regular file, is not valid YAML, or uses tags, anchors, aliases, merge keys or duplicate keys, THEN THE SYSTEM SHALL fail the run with a message that names the file. An empty file SHALL mean defaults.
- M4-AC1.7 IF git cannot read the config for any reason other than the file being absent, THEN THE SYSTEM SHALL fail the run, and SHALL NOT fall back to the defaults. This includes a base commit that is missing from the checkout.
- M4-AC1.8 WHEN the PR adds, changes, renames or deletes `.github/depgate.yml`, THE SYSTEM SHALL say so in the log, and the base version SHALL still apply.
- M4-AC1.9 WHEN the PR's version of `.github/depgate.yml` is invalid, THE SYSTEM SHALL add one run-level warning naming the key, because merging it would fail every later PR. The PR's version SHALL have no other effect.
- M4-AC1.10 THE SYSTEM SHALL load the config before any network request, and SHALL pass the thresholds, scopes and packages to M3 through `TrustOptions`.
- M4-AC1.11 Config error messages SHALL pass values through `sanitizeForLog`.

### Story 2: Vulnerability rules (SPEC §6)

- M4-AC2.1 WHEN an advisory's KEV status is `listed`, THE SYSTEM SHALL block (rule `kev`), with or without a fix.
- M4-AC2.2 WHEN CVSS ≥ `cvss-block` and the advisory has a fixed version, THE SYSTEM SHALL block (rule `cvss`).
- M4-AC2.3 WHEN EPSS ≥ `epss-block`, CVSS ≥ `epss-cvss-floor` and the advisory has a fixed version, THE SYSTEM SHALL block (rule `epss`).
- M4-AC2.4 WHEN no block rule matches and CVSS ≥ 4.0, THE SYSTEM SHALL warn (rule `vulnerability`). WHEN CVSS is below 4.0, THE SYSTEM SHALL create no finding.
- M4-AC2.5 WHEN an advisory has details but no CVSS score, THE SYSTEM SHALL warn, unless its severity label is `LOW`, in which case it SHALL create no finding.
- M4-AC2.6 THE SYSTEM SHALL create one finding per advisory group and change. The rule shown SHALL be the first match in the order `kev`, `cvss`, `epss`, and the reason SHALL name every block rule that matched.
- M4-AC2.7 Threshold comparisons SHALL be inclusive, with tests at, just below and just above each default and one custom value.
- M4-AC2.8 `Finding.fix` SHALL be the advisory's own fixed version. WHEN `fixAll` differs, the reason SHALL mention it.
- M4-AC2.9 A malicious advisory group SHALL produce only the `malicious` finding (Story 3), not a second vulnerability finding.
- M4-AC2.10 WHEN `basis` is `claimed-version`, the same rules SHALL apply and the reason SHALL say that the version is the lockfile's claim.

### Story 3: Trust rules (SPEC §5, §6)

- M4-AC3.1 THE SYSTEM SHALL block on a flagged `malicious` check.
- M4-AC3.2 THE SYSTEM SHALL block on a flagged `not-found` check at level `package` and at level `version`.
- M4-AC3.3 THE SYSTEM SHALL warn on each other flagged check, with the rule id as the finding's rule.
- M4-AC3.4 WHEN a `changed` change has registry status `not-found`, THE SYSTEM SHALL warn (rule `not-found`), because SPEC §5 blocks only new packages.
- M4-AC3.5 WHEN `not-found` has suggestions, the fix SHALL name the closest one; otherwise it SHALL say to remove the package or correct the version.
- M4-AC3.6 WHEN a private-source change is `added`, or has `previousSource`, THE SYSTEM SHALL create exactly one warning (rule `private-source`). Its other checks that are `unknown` with cause `private-source` SHALL create no finding.
- M4-AC3.7 THE SYSTEM SHALL create no `private-source` warning for a change whose npm scope is in `allow-scopes` or whose name is in `allow-packages`.
- M4-AC3.8 `allow-packages` SHALL mark `typosquat` and `low-adoption` `skipped` (reason `allow-package`), for npm and PyPI, comparing PyPI names after PEP 503 normalisation and npm names exactly. It SHALL NOT affect `malicious`, `not-found`, any other check or any vulnerability.

### Story 4: Could not verify (SPEC §2, §6)

- M4-AC4.1 WHEN a head-side or run-level lockfile diagnostic, or a source diagnostic, has impact `unverified`, THE SYSTEM SHALL create one could-not-verify finding per diagnostic: `warn`, or `block` under `fail-closed`.
- M4-AC4.2 WHEN a `degraded` source diagnostic can hide a block rule (`osv-record-unavailable`, `osv-record-mismatch`, `too-many-advisories`, `kev-unavailable`, `epss-unavailable`, `epss-incomplete`, `cvss-unparseable`, `version-unorderable`), THE SYSTEM SHALL treat it as in M4-AC4.1.
- M4-AC4.3 WHEN any other source diagnostic is `degraded`, THE SYSTEM SHALL warn, and SHALL NOT block under `fail-closed`. `info` diagnostics SHALL create no finding.
- M4-AC4.4 `not-looked-up` SHALL create no could-not-verify finding (Story 3 covers it).
- M4-AC4.5 Base-side lockfile diagnostics SHALL at most warn. `baseline-unavailable` SHALL warn once per lockfile. `degraded` lockfile diagnostics SHALL create no finding, except `extra-index-url`, which SHALL warn.
- M4-AC4.6 A test SHALL map every `DiagnosticCode` and `SourceDiagnosticCode` to an expected severity for both `fail-closed` values, so a new code cannot be left unmapped.
- M4-AC4.7 WHEN a check or vulnerability status is `unknown` and no diagnostic or finding covers its change, THE SYSTEM SHALL create a could-not-verify finding for that change, so no unknown is silent. Under `fail-closed`, an unknown `not-found` check is covered only by a diagnostic that itself blocks. Unknown checks with cause `private-source` are exempt: M4-AC3.6 decides when those warn, and a plain version change of a private package creates no warning.
- M4-AC4.8 IF an unexpected error stops the run, THEN THE SYSTEM SHALL fail the run and SHALL leave the `decision`, `blocked-count` and `warned-count` outputs unset.
- M4-AC4.9 IF the event is `pull_request` but its payload cannot be read or has no valid SHAs, THEN THE SYSTEM SHALL create a run-level could-not-verify finding, judged with the inputs and defaults because the base config cannot be located: `warn`, or `block` under `fail-closed`.

### Story 5: Downgrades, ignores and the decision (SPEC §6)

- M4-AC5.1 WHERE `dev-deps-warn-only` is true, THE SYSTEM SHALL downgrade `kev`, `cvss` and `epss` blocks on changes whose scope is `development`. Scope `unknown` SHALL NOT be downgraded, and neither SHALL `malicious` or `not-found`.
- M4-AC5.2 WHEN a change has `baselineUnavailable`, THE SYSTEM SHALL downgrade `kev`, `cvss` and `epss` blocks, because the PR may not have introduced the package. `malicious` and `not-found` SHALL still block.
- M4-AC5.3 WHEN a package appears in several lockfiles, each change SHALL be judged on its own, so a runtime use still blocks.
- M4-AC5.4 WHEN an unexpired ignore's `id` equals, case-insensitively, any id or alias of an advisory group, THE SYSTEM SHALL move its finding to the ignored list with the reason and expiry, and SHALL NOT count it.
- M4-AC5.5 An ignore SHALL apply through the end of its `expires` day in UTC. After that, THE SYSTEM SHALL stop applying it and add one run-level warning naming the id and date.
- M4-AC5.6 An ignore SHALL NOT suppress a malicious advisory group, whichever of its ids it names.
- M4-AC5.7 The order SHALL be: rules, then scope and baseline downgrades, then ignores, then the label override, then the worst severity as the decision. No findings means `allow`.
- M4-AC5.8 Findings SHALL be ordered deterministically: blocks first, then warnings, then by lockfile, package name, version and rule.
- M4-AC5.9 `decide` SHALL be pure: no I/O, no clock except an injected `now`, no mutation of its inputs.

### Story 6: Label override (SPEC §6)

**As a** reviewer **I want** to accept a risk with a label **so that** an urgent PR can merge, with a record of who decided.

- M4-AC6.1 WHEN at least one finding blocks, THE SYSTEM SHALL read the PR's labels from the GitHub API. WHEN nothing blocks, it SHALL make no GitHub API request. It SHALL never use labels from the event payload.
- M4-AC6.2 WHEN the PR carries `depgate:accept-risk` and the timeline shows who applied it, THE SYSTEM SHALL downgrade every block, `fail-closed` blocks included, and record the actor's login and the time.
- M4-AC6.3 The actor SHALL come from the `labeled` event for that label with the latest `created_at` (ties broken by highest `id`), read from the complete timeline. IF an `unlabeled` event for it is newer, THEN the override SHALL NOT apply.
- M4-AC6.4 IF the labels or timeline cannot be read (any HTTP, schema or network failure, or more than 10 pages of either), or no matching `labeled` event exists, THEN every block SHALL stay and THE SYSTEM SHALL add one run-level warning saying the override could not be verified.
- M4-AC6.5 A missing token, an invalid repository or PR number, or an API URL other than `https://api.github.com` SHALL behave as in M4-AC6.4 without sending a request.
- M4-AC6.6 THE SYSTEM SHALL send the token only to `api.github.com`, only as an `Authorization` header, and SHALL refuse every redirect on a request that carries it. The token SHALL never appear in a log, debug line, error, finding or output.
- M4-AC6.7 Requests SHALL use M2's client limits (timeout, retries, size cap, concurrency) and validate responses with zod. Responses SHALL NOT be cached.

### Story 7: Outcome, outputs and logging

- M4-AC7.1 THE SYSTEM SHALL set `decision`, `blocked-count` and `warned-count` from the final findings.
- M4-AC7.2 THE SYSTEM SHALL fail the check only when the mode is `enforce` and the decision is `block`. In `warn` mode the `decision` output SHALL still be `block`.
- M4-AC7.3 THE SYSTEM SHALL log a group `depgate: decision` with the effective mode and `fail-closed`, where the config came from, the counts, one line per finding (capped at 500), one per ignored finding, and the override's actor. Every line SHALL start with `depgate: ` and pass PR, registry, config and API strings through `sanitizeForLog`.
- M4-AC7.4 The job summary SHALL contain only fixed text and counts, and SHALL NOT say that no risk was found when there are findings. The full report is M5.
- M4-AC7.5 WHEN no supported lockfile changed, THE SYSTEM SHALL decide `allow`, unless M4-AC1.9, M4-AC5.5 or a diagnostic applies, and SHALL make no network request.
- M4-AC7.6 A non-pull-request event (and the refused `pull_request_target`) SHALL keep M1's behaviour: one log line and `allow`.

### Story 8: SPEC §15 cases, tests and documentation

- M4-AC8.1 Adding `lodash@4.17.15` SHALL be blocked with fix `4.17.21`, from recorded fixtures, through `run()`.
- M4-AC8.2 Adding a nonexistent package SHALL be blocked with a suggestion when one exists.
- M4-AC8.3 A vulnerable package already on base SHALL NOT be blocked.
- M4-AC8.4 A PR that edits `.github/depgate.yml` to ignore its own finding SHALL still be blocked, including when its branch started from an older commit with a looser config.
- M4-AC8.5 OSV unreachable SHALL pass with a could-not-verify warning, and SHALL fail the check with `fail-closed: true` in `enforce` mode.
- M4-AC8.6 `depgate:accept-risk` SHALL turn a failing check into a passing one and record who applied it.
- M4-AC8.7 Hostile tests SHALL cover config (prototype keys, oversize, deep nesting, aliases, tags, control characters in keys and reasons) and API responses (hostile login and label strings, wrong types, redirect to another host, endless pages).
- M4-AC8.8 `vitest.config.ts` SHALL enforce 85 % coverage on `src/policy/**`, and `test/spec-coverage.test.ts` SHALL require every `M4-AC` id in a test title.
- M4-AC8.9 `scripts/smoke-dist.mjs` SHALL run the bundled action to a blocked, failing result in `enforce` mode on the fetch stub.
- M4-AC8.10 WHEN M4 is complete THE SYSTEM SHALL describe M4 in the README status line; document the config file, what blocks, ignores and the label override; list `api.github.com` in the egress table with the data sent (token, repository name, PR number, to GitHub only); and state that adding the label needs a re-run unless the workflow also triggers on `labeled`, and that the label keeps applying after new pushes until removed. It SHALL say that the PR comment is not built yet.
- M4-AC8.11 `implementation.md` SHALL have a `## Documentation Review` section covering `README.md`, `CLAUDE.md`, `SPEC.md`, `DECISIONS.md` and `docs/`.

## Non-functional requirements

- **Performance:** no added network request unless something blocks; then at most 20 (10 pages per endpoint). Config loading adds at most four blob reads (base and PR version) plus one commit check, one merge-base and one diff.
- **Security:** no new dependency, no new network call site, no dynamic code. Nothing from the PR is executed.
- **Fail-safe direction:** an override that cannot be verified does not apply; a config that cannot be read fails the run.

## Team conventions

Tests first for config and decisions. Conventional Commits. One branch and one PR (`feat/m4-policy`). SPEC.md edits land before code.

## Cross-spec blockers

| Blocker | Resolution in M4 |
| --- | --- |
| M1: map `impact` and `baselineUnavailable` to decisions | Story 4, M4-AC5.2 |
| M2: map `unverified`, `degraded` and `unknown`; weigh `claimed-version`; choose `fix` or `fixAll` | Story 4, M4-AC2.8, M4-AC2.10 |
| M3: private-source and version-level `not-found` | M4-AC3.2, M4-AC3.6, M4-AC3.7 |
| M5: render findings, ignored list and override actor | interface defined in design.md |
| M6: threat model must cover stale labels, self-applied labels and the private-source dodge | open, m6-hardening |
