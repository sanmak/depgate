# Spec Evaluation: M3 — Trust checks

- Spec: `.specops/m3-trust-checks/` (requirements, design, tasks; Revision 1)
- Iteration: 1
- Date: 2026-12-12
- Evaluator model: Claude Sonnet 5.5 (adversarial, different model from the spec author)
- Grounding read: SPEC.md §4, §5, §6, §9, §11, §14, §15; `src/types.ts`, `src/sources/http.ts`, `src/sources/cache.ts`, `src/lockfiles/names.ts`; DECISIONS.md (M2).

## Scores

| Dimension | Score | Pass (>= 7) |
| --- | --- | --- |
| Criteria Testability | 6 | no |
| Criteria Completeness | 6 | no |
| Design Coherence | 6 | no |
| Task Coverage | 7 | yes |

**Verdict:** fail

Overall: the spec is strong on structure (62 criteria, a criteria-to-task map, fail-safe direction stated). The safety property "only a clean 404 yields not-found" is well argued in D5, but its decisive condition (the body signature) is left undefined, and several type and contract gaps would make parallel implementation diverge.

## 1. Criteria Testability — 6

### Evidence

- requirements.md Glossary "Clean 404": "...matches the endpoint's recorded not-found signature (design D5)". design.md D5(5): "Signatures are set from the Task 2 recordings", and "when the recorded 404 is not JSON, an exact content-type prefix plus a length bound".
- AC5.2: "THE SYSTEM SHALL ... `unknown` (cause from M2: `osv`)". `src/types.ts` `SourceCause` has no `osv`; M2's entry shape is `status: 'checked' | 'unknown'` with no cause field.
- AC6.4: "below 1 % of the top target's recorded downloads". design D8: "the target's downloads".
- AC6.9: "under 50 ms per candidate" vs "1 000 random candidates in under 10 s" (10 ms each).
- AC7.4: "short evidence: suggestions, targets, ages, script names, download counts" with no format.
- AC6.6 maps to Task 7, whose test list has only `popular.test.ts` and `popular-data.test.ts`.

### Findings

- **CT-1 (P0, HIGH 0.85)** The not-found signature is not a testable criterion. AC1.3, AC1.4 and D5(5) all hinge on a "recorded signature" that does not exist until a maintainer runs Task 2. The npm example `{error: string}` matches almost any JSON error body (including a proxy's), so by itself it is not a signature. For a non-JSON PyPI 404, "content-type prefix plus a length bound" would accept any small HTML 404 from the host, such as a CDN error page for a wrong path. The property that blocks in M4 therefore has no binary observable. Consequence: Task 3 tests cannot be written first, and the written signature may be too permissive.
- **CT-2 (P1, HIGH 0.85)** AC5.2 specifies cause `osv`, which is not a `SourceCause`, and the M2 entry carries no cause. `TrustCheck.unknown` requires `cause: SourceCause`. The criterion cannot be asserted as written.
- **CT-3 (P2, MODERATE 0.7)** AC6.4 is ambiguous with multiple targets. "The top target" is not the same as "each target", and it is unclear which target's downloads are the denominator. Boundary tests (exactly 1 %) cannot be written. Also unspecified: whether the comparison is strict `<`, and how it behaves for a 0-download denominator.
- **CT-4 (P3, MODERATE 0.65)** AC6.9 is internally inconsistent (50 ms vs 10 ms) and is a wall-clock test on shared CI runners across Node 24 and 26. This is a flakiness risk, not a binary outcome. Prefer a comparison-count or work-bound assertion.
- **CT-5 (P3, MODERATE 0.6)** AC7.4 "short evidence" and "capped at 500 check lines" give no truncation marker, so the overflow behaviour is untestable.
- **CT-6 (P2, MODERATE 0.7)** AC6.6 (top-5 000 cut, normalisation, deterministic output, schema reuse) has no offline test. The script would be fetch-bound with no exported pure transform.

### Remediation (required, score < 7)

1. In D5/AC1.3, require the signature to be a named constant per endpoint (npm packument, npm version, PyPI project, PyPI release, integrity) with an exact key set and literal message where the registry sends one, for example `{error: "Not found"}` as a `z.strictObject` with a literal. For non-JSON bodies, require an exact content-type and an exact body-text match, not a length bound. State the rule that if no endpoint-specific signature can be recorded in Task 2, that endpoint can never produce `not-found` (the status stays `unknown`).
2. Change AC5.2: add a defined cause (for example `osv-unavailable`) or map M2 `unknown` to a named existing cause, and update the `SourceCause` additions in design Types.
3. Rewrite AC6.4 to say which target's downloads, strict or non-strict inequality, and the zero case.
4. Replace the wall-clock assertion in AC6.9 with a bound on comparisons/DP cells plus a loose timing guard.
5. Specify the log truncation line and a format string for AC7.4.
6. Require `update-popular` to export a pure `buildLists(inputs)` function with offline tests for AC6.6.

## 2. Criteria Completeness — 6

### Evidence

- design D5 / AC1.4 enumerate the failure modes well (5xx, 429, redirect-then-404, oversized, etc.).
- `src/lockfiles/names.ts`: `NPM_NAME = /^...$/i` (uppercase allowed); requirements Glossary: "Normalised name: npm: lowercase".
- AC1.7: "one registry lookup per distinct `(ecosystem, normalised name)`".
- AC4.2 / D7: private-source checks are `unknown`; D7 itself calls `registry` "a PR-controlled field".
- AC5.12 lists skipped checks for `not-found`; AC4.2's "registry-based checks" list excludes `typosquat`.
- AC2.5: "typosquat download condition unknown".

### Findings

- **CC-1 (P0, HIGH 0.8)** Case handling of npm names can manufacture a false `not-found`. M1 accepts mixed-case npm names (the regex is case-insensitive), and legacy packages with uppercase letters exist (for example `JSONStream`). Requirements normalise npm to lowercase and key the lookup on it, but never say whether the request URL uses the original or the lowercased name, nor what AC2.1's "name equal to the requested name" compares. If a lowercased request 404s, a real package becomes `not-found` and blocks in M4. Add the case to the Task 2 probe list and to AC1.4/AC2.1.
- **CC-2 (P1, MODERATE 0.75)** The private-source skip is the PR-controlled bypass the prompt flags. M3 leaves the decision to M4 but emits no signal M4 needs to separate "organisation's long-standing private registry" from "registry newly introduced by this PR for a hallucinated name". `change.registry` and `previousSource` exist, but no requirement or test pins what M3 exposes (for example whether the same registry already hosts a base-lockfile package). Without it, M4 must either warn on all private packages (noisy) or none (bypassable). Add an AC that `ChangeTrust` carries a `registryIsNew`-style field or document that M4 derives it from M1 data, with a test.
- **CC-3 (P2, MODERATE 0.7)** `not-found` is flagged on `added` changes, but the typosquat/suggestion path for a `not-found` package is unspecified: is `typosquat` evaluated, skipped (reason `not-found`), or flagged beside `not-found` with `candidateDownloads: null`? AC5.12 and AC4.2 are silent on `typosquat` and `malicious` in this state.
- **CC-4 (P2, MODERATE 0.7)** No criterion covers what happens if Task 2 shows the 404 cannot be told apart from a transient error. D5 has no fallback and the task only says "stop and revise the spec". The spec should say the safe default (never `not-found`).
- **CC-5 (P2, MODERATE 0.65)** Request amplification is unbounded. The cap is 2 000 lookups, but one PyPI changed lookup can issue up to 20 files for the new version plus the previous version's files, plus version confirmations. The NFR ("at most 2 requests per added npm package plus 1 per changed") ignores PyPI provenance and the fallbacks. Only the 120 s deadline bounds it. Add a total-request cap or state the worst case.
- **CC-6 (P3, MODERATE 0.6)** Projection size is unbounded. D10 caches "the fields every rule needs for every version", but AC2.6 bounds strings only for the kept fields, not the number of versions. A hostile 20 MiB packument could yield a very large projection that is JSON-stringified into the cache and re-validated on every hit. Cap versions kept (needed versions only, plus the previous) or cap projection bytes.
- **CC-7 (P3, MODERATE 0.6)** Edge cases not covered: a clock-skew timestamp inside the +5 minute window gives a negative `ageHours`; PyPI versions with local segments (`1.0+local`) in PEP 440 matching; npm versions with build metadata (`+`) in the `/{name}/{version}` path; PyPI files all deleted (empty file list) for the resolved version, which AC3.4 treats as present.
- **CC-8 (P3, MODERATE 0.6)** AC2.2 forbids `not-found` on the too-large path, so a hallucinated version of a huge package is `unknown` even when the per-version manifest returns a clean 404. This contradicts the intent of D6 and AC2.3. State it as a deliberate trade-off.

### Remediation (required, score < 7)

- Resolve CC-1 explicitly: define the request name as the lockfile name as written (case preserved) for npm and the dedupe key as the lowercased name only if the probe confirms equivalence; otherwise dedupe on the exact name. Add an AC and a recorded-fixture probe for a mixed-case package.
- Add the criteria described in CC-2 through CC-6, each with a test title. At minimum: private-source exposure for M4 (CC-2), `typosquat`/`malicious` status on a `not-found` change (CC-3), the safe default if signatures cannot be recorded (CC-4), a total request budget (CC-5), a projection size cap (CC-6).

## 3. Design Coherence — 6

### Evidence

- design D5 is the strongest section: hop-0 rule, no caching of 404, no cache variant for not-found.
- design "Architecture Overview": `evaluateTrust(changes, vulnReport, facts, popular, opts, now)` and `fetchRegistryFacts(...) -> RegistryFacts`; Types section defines `TrustCheck`, `TrustEvidence` etc. but no `RegistryFacts`, `NpmFacts`, `PypiFacts` or projection types. Task 5: "`fetchNpm(key, needs, http, cache)` → facts or typed failure"; testing strategy: "rule tests feed facts directly".
- design D12: "`__proto__`/`constructor` ... plain data" and AC8.1 hostile prototype keys.
- design D10 vs `src/sources/cache.ts`: `Cache.get/set` take a zod schema and enforce `key` and `storedAt`.
- requirements AC1.1: "No new network call site SHALL exist"; design Files: "`eslint.config.mjs` (`scripts/update-popular.ts` may use `fetch`)".
- SPEC §4 lists no `hugovk.dev` or ecosyste.ms; CLAUDE.md: "Outbound network only to hosts listed in SPEC.md §4 + GitHub API."
- SPEC §5 `provenance-regression` default action "warn (npm)"; requirements Constraints: "M3 also evaluates PyPI ... because the maintainer asked for it."

### Findings

- **DC-1 (P1, HIGH 0.85)** The central data contract, `RegistryFacts` (per-ecosystem facts and the projection shapes), is never defined in the spec. Rule authors (Task 9, depends only on Task 1), the npm/PyPI source authors (Tasks 5, 6) and the projection schema (Task 4) all need it. The risk is divergent shapes and rework; "Types (additive, `src/types.ts`)" is the natural place and it is missing there.
- **DC-2 (P1, HIGH 0.85)** The `osv` cause is not a `SourceCause` and the M2 entry has no cause (see CT-2). The design's types and the M2 code disagree, and no design element maps M2 `unknown` to an M3 cause.
- **DC-3 (P1, HIGH 0.8)** D5 puts the "clean 404" decision in the HTTP client but defers the signature to Task 2 and to `src/sources/registry/schemas.ts`. The current client reads the body only through `send` and does not distinguish 404 bodies. The design does not say how the client receives the per-endpoint matcher (a function? a zod schema?), how "hop" is threaded through `attemptOnce` (which currently returns before knowing hop on error attempts), or how it interacts with the per-host circuit breaker (404 on hop 0 does not count; stated nowhere). These are the exact places the safety property can leak.
- **DC-4 (P2, MODERATE 0.7)** Contradiction with project rules: AC1.1 says no new network call site, but `update-popular` is one, contacting hosts that SPEC §4 does not list. AC6.8 handles `ALLOWED_HOSTS`, yet the SPEC edits (four listed) include no §4/§9 note that maintainer-time hosts exist. Either add a fifth SPEC edit or state the scope of "outbound" in CLAUDE.md/SPEC.
- **DC-5 (P2, MODERATE 0.65)** PyPI provenance in M3 extends SPEC §5 ("warn (npm)") without a SPEC §5 edit; only §4 is edited. SPEC wins, so the §5 row needs the same treatment as the typosquat row.
- **DC-6 (P3, MODERATE 0.6)** D10 caches projections, but `Cache.set` validates the payload with a schema the caller passes, so the projection schema must be the single source for read and write. The design says so, but the identity for `pypiprov` includes the file name, which the registry controls. Hostile file names are only constrained by "sanitised"; define a max length and charset for path-encoded file names.
- **DC-7 (P3, MODERATE 0.6)** D8 flags a typosquat when candidate downloads are unknown, but D2 says downloads are fetched only for added non-allow-scoped npm changes. For a `not-found` package the downloads request is skipped or 404s, so every near-miss hallucinated name carries both `not-found` and `typosquat` unless D8 says otherwise.

### Remediation (required, score < 7)

1. Add the `RegistryFacts` family and projection types to design Types and to Task 1's file list; make Tasks 4, 5, 6, 9 depend on them.
2. Replace the `osv` cause with a defined `SourceCause` addition and map M2 `unknown` to it.
3. Specify the `getJsonOrNotFound` signature (matcher type), where `hop` is tracked, and that a hop-0 404 is neither retried nor counted by the breaker. Add the error-path return shape to `Attempt`.
4. Add SPEC edits for maintainer-time hosts (§4/§9 note) and for §5 `provenance-regression` PyPI. Log both in DECISIONS.md.
5. Define file-name constraints for the integrity URL and the interaction of typosquat with `not-found`.

## 4. Task Coverage — 7

### Evidence

- tasks.md "Criteria → task map": every M3-AC1.1 through AC8.8 appears at least once (checked against the 62 criteria; AC5.3 mapped to Task 8; AC4.3 to Tasks 8 and 10).
- Task dependencies: 1 → 2 → {3, 4, 7}; {3, 4} → {5, 6}; 7 → 8; 1 → 9; {5, 6, 8, 9} → 10; 10 → {11, 12, 13, 14}. This is a valid DAG with no cycles.
- Task 2: "Blocker: The agent sandbox has no route to the registries; the maintainer runs the recorder." Task 7: "The maintainer runs `npm run update-popular`."
- Task 9 dependencies: "Task 1" only; its files consume registry facts.
- Task 4 dependencies: "Task 2" only, but it edits `src/sources/cache.ts` types added in Task 1 (transitively satisfied).
- Task 7 tests assert the committed `data/*.json` (AC6.1, AC6.7) which exist only after the maintainer run.

### Findings

- **TC-1 (P1, HIGH 0.8)** Task 9 (eight pure rules, effort L) depends only on Task 1, yet it needs `RegistryFacts` and the projection types (see DC-1), which no task defines. Either Task 1 must define them or Task 9 must depend on Tasks 4–6. As written, parallel work would diverge.
- **TC-2 (P1, MODERATE 0.75)** Task 2 is a hard serial gate on a maintainer action outside the sandbox and blocks Tasks 3, 4, 7 (and transitively almost everything). There is no stated offline fallback (for example hand-built fixtures marked provisional) so implementation can proceed before the probe, and no rule for when Task 3's signature work is revisited after recordings land.
- **TC-3 (P2, MODERATE 0.7)** AC6.6 (`update-popular`) has no test task (see CT-6); Task 7 "Tests Required" omits it.
- **TC-4 (P2, MODERATE 0.65)** Task 7 tests need data files produced by the maintainer; the build is red until then. Add a bootstrap sub-step (a small committed seed list with its own SHA) or order the maintainer run before the test commit.
- **TC-5 (P3, MODERATE 0.6)** Task 11 lists a 20 MiB hostile packument (AC8.1) with no statement that it is generated in-test rather than committed.
- **TC-6 (P3, MODERATE 0.6)** Task 12's dist smoke relies on `scripts/smoke-fetch-stub.mjs` serving recorded fixtures, but AC8.4's "one that is not found" requires the stub to reproduce the exact 404 signature, which again comes from Task 2.

### Remediation

Not required (score >= 7), but fix TC-1 before implementation: move the facts/projection type definitions into Task 1, or add Tasks 4, 5, 6 as dependencies of Task 9. Address TC-2 by defining provisional fixtures.

## Mapping notes

- Every M3-AC is mapped to a task. Offline testability: AC8.2 (recorded fixtures) needs the maintainer run; AC8.5 is opt-in live by design; AC6.6 lacks an offline test (CT-6); the remaining criteria are testable offline once the type contract (DC-1) and signature (CT-1) are fixed.
- Numbers are consistent between requirements, design and tasks: 2 000 lookups, 120 s deadline, 20 files, 24 h TTL, 5 minute skew, 1 000-character caps, 500 log lines, 8 concurrency. The one numeric mismatch is AC6.9 (50 ms vs 10 s per 1 000).

## Finding index (HIGH and MODERATE)

HIGH: CT-1, CT-2, CC-1, DC-1, DC-2, DC-3, TC-1.
MODERATE: CT-3, CT-4, CT-5, CT-6, CC-2, CC-3, CC-4, CC-5, CC-6, CC-7, CC-8, DC-4, DC-5, DC-6, DC-7, TC-2, TC-3, TC-4, TC-5, TC-6.

**Verdict:** fail


---

## Iteration 2

- Spec: revision 2 of requirements, design and tasks (63 criteria: 10+7+6+4+14+9+5+8).
- Date: 2026-12-12
- Evaluator model: Claude Sonnet 5.5 (adversarial; different model from the spec author)
- Grounding read: SPEC.md §4, §5, §11, §15 (and §9 egress lines); `.specops/steering/docs.md`; `src/types.ts` (`SourceCause` already has `limit` and `key-mismatch`); `src/sources/http.ts` (404 is non-retryable and `countsForBreaker` is false for it; the redirect loop tracks `hop`); `src/sources/cache.ts`, `src/sources/diagnostics.ts` (`cache-rejected` causes `schema|stale|key-mismatch`).

### Resolution of iteration-1 findings

| Id | Status | Note |
| --- | --- | --- |
| CT-1 not-found signature undefined | Resolved | D5: a single-key JSON object with a fixed string value, hop 0, 4 KiB, `application/json`; `null` signature never matches (safe default). Glossary and AC1.3 state it. Residual: the PyPI signature values are still unrecorded (Task 2), which is acceptable because the null default is fail-safe. |
| CT-2 `osv` cause | Resolved | `osv-unknown` added to `SourceCause` additions. |
| CT-3 AC6.4 ambiguity | Resolved | Per-target 1 % rule; "below" is strict; unknown downloads makes every in-limit name a target. The zero-download denominator and an exact-1 % boundary test are still not named (see CT2-3). |
| CT-4 AC6.9 | Resolved | 10 s bound, stated as generous. Still wall-clock but flake risk is low. |
| CT-5 AC7.4 | Resolved | Format strings and the `… N more` truncation line are given. |
| CT-6 AC6.6 offline test | Resolved | `buildPopular` exported with an injected fetch; `update-popular.test.ts` in Task 7. |
| CC-1 npm case | Resolved | "Lookup name" keeps npm case; AC1.7 `JSONStream` URL test. |
| CC-2 private-source bypass | Partial | D7 now lists the signals that pass through and defers "new private registry" to M4, but no AC or test pins what M3 exposes, and the hallucinated-name dodge stays `unknown` with no escalation signal (see CC2-1). |
| CC-3 typosquat on not-found | Resolved | AC5.12 and D8: skipped (`not-found`). |
| CC-4 no-signature fallback | Resolved | Glossary "Safe default" plus D5 `null`. |
| CC-5 request amplification | Resolved | NFR upper bounds, 200 integrity-request cap, 2 000 lookups, 120 s deadline. |
| CC-6 projection size | Partial | Projection holds only needed versions (D10, NFR). A test for "needed versions only" is not named, and the packument is still fully parsed (memory is accepted up to 20 MiB). |
| CC-7 edge cases | Partial | Clock skew and `+` encoding are covered. PyPI local-version matching and a PyPI version whose file list is empty are only partly covered (AC5.5 covers empty files for `fresh-version`; AC3.4 does not). |
| CC-8 too-large trade-off | Resolved | AC2.2 and D6 state it. |
| DC-1 `RegistryFacts` undefined | Resolved | Defined in design Types and created in Task 1 (`facts.ts`). |
| DC-2 `osv` cause | Resolved | See CT-2. |
| DC-3 client contract | Resolved | `getJsonOrNotFound` signature, hop on the attempt result, breaker unchanged (checked against `http.ts`). |
| DC-4 maintainer-time hosts | Partial | AC6.8 and SPEC edit 5 now exist, but Task 1 lists only four edits (see DC2-1). |
| DC-5 SPEC §5 PyPI provenance | Partial | Requirements edit 3 now covers it, but Task 1 omits it (see DC2-1). |
| DC-6 file-name constraints | Resolved | Regex and 20-file cap in D4/AC3.5. |
| DC-7 typosquat vs not-found | Resolved | See CC-3. |
| TC-1 Task 9 needs facts | Resolved | `facts.ts` is created in Task 1. |
| TC-2 Task 2 serial gate | Resolved | Task 2 now runs in parallel on synthetic fixtures; the PR waits for the recordings. |
| TC-3 AC6.6 test task | Resolved | Task 7. |
| TC-4 data files red build | Partial | Acknowledged ("tests stay red") but not fixed (see TC2-2). |
| TC-5 hostile packument generated | Resolved | Task 11 and the design testing strategy. |
| TC-6 stub needs signature | Resolved | Task 12 now depends on Task 2. |

### Scores

| Dimension | Score | Pass (>= 7) |
| --- | --- | --- |
| Criteria Testability | 7 | yes |
| Criteria Completeness | 7 | yes |
| Design Coherence | 7 | yes |
| Task Coverage | 6 | no |

**Verdict:** fail

Overall: iteration 1's blocking issues are fixed. The safety property now has a binary, fail-safe definition. What remains is a task graph with a hidden edge, a build that cannot compile before the data files exist, and a SPEC-edit count that disagrees between files. All are cheap to fix.

### 1. Criteria Testability — 7

#### Evidence

- Glossary "Clean 404" and D5 give five conjunctive conditions; AC1.3 lists eight negative cases and AC1.4 requires "One test per listed failure".
- AC1.5: "A cache store that holds a well-formed entry claiming not-found SHALL NOT produce `not-found`". D10: the projection holds "the list of needed versions found absent". Task 4: "no cached form can express not-found".
- AC2.7: "path-encode each segment with `encodeURIComponent` ... except that the scoped-name slash is sent as `%2f`". `encodeURIComponent('@scope')` yields `%40scope`.
- AC6.4: "below 1 % of that name's recorded downloads".
- AC8.6: "M3 SHALL define more than 50 criteria"; the file has 63.

#### Findings

- **CT2-1 (P2, MODERATE 0.7)** AC1.5 and Task 4 say no cached form can express not-found, but the D10 projection does store "needed versions found absent". The design never states that a cached absent-version entry must still be confirmed by a live clean 404 before the status becomes version-level `not-found`. A poisoned or stale projection could therefore be read as already confirmed. Add an explicit criterion and a test: a cached `absent` list yields a live version request, never `not-found` by itself.
- **CT2-2 (P2, MODERATE 0.65)** AC2.7 is ambiguous about the exact URL: is `@` percent-encoded (`%40scope%2fname`, what `encodeURIComponent` produces) or literal (`@scope%2fname`, what the Verified-endpoints table says), and is the slash `%2f` or `%2F`? AC1.7 and AC1.2 assert exact URLs in tests, so the expected string must be given for at least one scoped example on both hosts.
- **CT2-3 (P3, MODERATE 0.6)** AC6.4 leaves the integer or float form of the 1 % comparison unspecified (`candidate * 100 < target` avoids rounding) and names no exactly-1 % boundary or zero-download case (candidate 0 downloads against a target with 0 recorded downloads is never below 1 %).
- **CT2-4 (P3, MODERATE 0.6)** AC6.9 and AC8.6's ">50" are fine but AC6.9 remains a wall-clock assertion; prefer a comparison-count bound in addition to the 10 s guard.

#### Remediation

None required (score >= 7). Fix CT2-1 and CT2-2 before implementation because both feed exact-string and safety assertions.

### 2. Criteria Completeness — 7

#### Evidence

- Story 1 enumerates failure modes (AC1.4), poisoned cache (AC1.5), cache revalidation (AC1.6), cap and deadline (AC1.8, AC1.9), no-request case (AC1.10).
- AC4.2: private-source checks are `unknown`, "never `passed`". D7: "This is a PR-controlled field ... M4 will decide whether `unknown (private-source)` warns by default".
- AC4.4: a private-source change is not looked up even when a public change shares the name.
- AC3.4: "Version matching SHALL compare PEP 440-normalised versions".

#### Findings

- **CC2-1 (P2, MODERATE 0.7)** Private-source skip, residual. With the default, an `added` hallucinated name pointed at an attacker-chosen `registry` or git or URL source gets `not-found: unknown (private-source)`, `typosquat` name-only, and `malicious` from OSV. M3 correctly never produces `passed`, but there is no criterion and no test that pins the exposed signals M4 needs (`origin`, `registry` host, `previousSource`), and D7 openly defers "a registry newly introduced by this PR" to M4 without a task or DECISIONS entry for M4. Add one AC: `ChangeTrust` for a not-looked-up change exposes the registry host (sanitised at render time) and the log line says `not looked up (private-source)`, plus a DECISIONS item logged for M4 so it is not lost. This is the highest-value remaining safety gap, but it is a deferral, not a defect in M3's own direction (fail-safe).
- **CC2-2 (P3, MODERATE 0.65)** AC3.4 does not cover a PyPI version whose `releases` entry exists with an empty file list: it counts as present for existence but has no publish time. AC5.5 covers `fresh-version` only; `new-package` and AC3.2 ("ignored for first publish") are consistent, but the registry status for such a version (`found`) is not stated. State it.
- **CC2-3 (P3, MODERATE 0.6)** AC1.6 lists "future-dated" among rejected cache hits, while `cache-rejected` allows only `schema`, `stale`, `key-mismatch`. Name the cause for the future-dated case (M2 behaviour: check) so the diagnostic test is deterministic.
- **CC2-4 (P3, MODERATE 0.6)** Cached positive integrity result `{hasProvenance: true}` (D10) could hide a `provenance-regression` if poisoned. The cache is per-run and in-memory until M6, so the exposure is nil today; note it for M6's persistent cache. `[Advisory]`

#### Remediation

None required. Address CC2-1 (a pinned signal AC plus the M4 note) and CC2-3.

### 3. Design Coherence — 7

#### Evidence

- D5 is now specific and consistent with `http.ts` (hop is already tracked in the redirect loop, a 404 is non-retryable and `countsForBreaker` is false for it).
- design "Architecture Overview": `Promise.all([lookupVulnerabilities, fetchRegistryFacts])` then `evaluateTrust(...)`; the next paragraph: "`trust/index.ts` exports `checkTrust(changes, vulnReport, deps)` = fetch + evaluate with a last-resort catch (AC7.5)". Task 10: "`main.ts` ... `RunDeps.trust`".
- Requirements top: "This spec proposes five SPEC.md edits"; tasks.md Task 1 step 1: "the four edits listed at the top of requirements.md (§4 npm row, §4 PyPI row, §5 typosquat row, §11 layout)".
- design Files, "New:" does not list `src/sources/registry/facts.ts`; Types section says it is created in Task 1.
- design Testing strategy: `test/fixtures/registry-synthetic/`; no task lists it in Files to Modify.

#### Findings

- **DC2-1 (P1, HIGH 0.85)** The SPEC edit count and content disagree across files. Requirements: five edits (the §5 `provenance-regression` PyPI wording is inside edit 3, and a §4 maintainer-time-hosts note is edit 5). Task 1: "the four edits", naming only §4 npm, §4 PyPI, §5 typosquat and §11. Neither the §5 provenance wording nor the maintainer-time-hosts note is assigned to a task step, and AC6.8 and the `readme-egress` test depend on the latter. CLAUDE.md says "SPEC.md wins", so an unapplied edit leaves the implementation contradicting SPEC §5 ("warn (npm)") and §4 ("Outbound network only to hosts in SPEC.md §4"). Consequence: the Task 1 acceptance box "SPEC.md and DECISIONS.md updated before any `src/trust` code" can be ticked with two edits missing. Fix: change Task 1 to five edits, naming all five.
- **DC2-2 (P2, MODERATE 0.7)** The orchestration shape is incoherent. Architecture shows main running `lookupVulnerabilities` and `fetchRegistryFacts` concurrently and only then `evaluateTrust`, but `checkTrust(changes, vulnReport, deps)` takes the finished `vulnReport`, so using it would serialise M3's I/O after M2. Where the AC7.5 last-resort catch lives for the concurrent path (around `fetchRegistryFacts` and around `evaluateTrust` separately in main, or inside a different wrapper) is not stated. Define the wrapper (for example `checkTrust(changes, vulnPromise, deps)`) or say main wraps both calls.
- **DC2-3 (P3, MODERATE 0.65)** `facts.ts` is missing from the design's "Files" list and `test/fixtures/registry-synthetic/` is missing from every task, so the Task 1/3-6 file lists and the design disagree.
- **DC2-4 (P3, MODERATE 0.6)** D10 caches a projection whose identity includes the sorted needed versions. A second run with a different version set (for example after a rebase) never reuses it. That is correct (fail-safe) but the reuse rationale is not stated. `[Advisory]`

#### Remediation

None required (score >= 7), but DC2-1 is HIGH and must be fixed before approval because it defeats "SPEC.md wins".

### 4. Task Coverage — 6

#### Evidence

- Dependencies as written: 1 → {2, 3, 4, 7, 9}; {3, 4} → {5, 6}; 7 → 8; {5, 6, 8, 9} → 10; 10 → {11, 13, 14}; {10, 2} → 12. This is acyclic.
- Task 9 acceptance: "M3-AC5.1" (`not-found` with suggestions); AC6.5: "suggestions: the popular names within the limit"; Task 8: "`src/trust/typosquat.ts` (also exports `suggest`)". Task 9 "Dependencies: Task 1".
- Task 7: "the data-file tests stay red until then"; step 2 loads data by static import (`import npmList from '../../data/popular-npm.json'`). Task 7 step 1 uses "small recorded samples" and "the source chosen in Task 2"; "Dependencies: Task 1".
- Criteria → task map: every AC1.1 to AC8.8 appears.

#### Findings

- **TC2-1 (P1, HIGH 0.8)** Hidden dependency: `notFound.ts` (Task 9) must call `suggest` from `typosquat.ts` (Task 8) to fill `suggestions` (AC5.1, AC6.5), but Task 9 depends only on Task 1 and Task 8 on Task 7. Parallel implementation would stub or duplicate the logic. Add Task 8 to Task 9's dependencies (or move `notFound` into Task 8) and update the map (AC5.1 appears under Task 9 only).
- **TC2-2 (P2, MODERATE 0.75)** Data files and the build: `src/trust/popular.ts` statically imports `data/popular-*.json`, which are only produced by the maintainer-run script after Task 7. Until then `tsc`, Rollup and every test that imports `trust/index.ts` (Tasks 8, 10 to 13, `main.test.ts`) fail to compile, not merely "stay red". The task says only the data-file tests are red. Fix: commit a tiny schema-valid placeholder with a clearly marked seed (the loader's 1 000-name minimum would need a `seed` flag, or the real range check should live in the data test, not the schema), or order the maintainer run first, and say which.
- **TC2-3 (P2, MODERATE 0.65)** Task 7 consumes recordings and the npm list source chosen by Task 2 ("recorded samples", "source chosen in Task 2") but lists only Task 1 as a dependency; the design's D9 even says Task 2 may stop the work. Add Task 2 as a soft dependency for the npm half, or state that the synthetic sample is used until then.
- **TC2-4 (P3, MODERATE 0.6)** Task 1 and Task 4 both modify `src/sources/cache.ts` and Task 3 and Task 4 both read the signature constants. The order is fine through Task 1, but the signature constants live in `schemas.ts` (Task 4) while Task 3's tests need them; say they are injected as arguments in Task 3's tests, or move the constants to Task 3.

#### Remediation (score < 7)

1. Make Task 9 depend on Task 8 (or relocate `notFound.ts` into Task 8), and update the criteria-to-task map.
2. Resolve the data-file ordering: placeholder data committed in Task 7 step 2, with the real files replacing it in the maintainer run; state that `npm run typecheck` and `npm run bundle` pass before the real data lands.
3. Add Task 2 to Task 7's dependencies for the npm source, or document the synthetic fallback.
4. Update Task 1 step 1 to five SPEC edits (DC2-1).

## Iteration 2 finding index (HIGH and MODERATE)

HIGH: DC2-1, TC2-1.
MODERATE: CT2-1, CT2-2, CT2-3, CC2-1, CC2-2, CC2-3, DC2-2, DC2-3, TC2-2, TC2-3, TC2-4.
Advisory (LOW, not scored): CC2-4, DC2-4, CT2-4.

**Verdict:** fail

## Implementation Evaluation — Iteration 1

**Date:** 2026-12-13 · **Evaluator:** Sonnet 5.5 (`claude-sonnet-5-5`), adversarial, read-only (only this file was edited).

### Test command output

- `npx vitest run`: 53 files passed, 1 failed (`test/sources/transport.loopback.test.ts`, `listen EPERM`, a sandbox limit); 1 183 tests passed, 2 skipped (the loopback tests). Matches the maintainer's `npm run all` (54 files, 1 185 tests).
- `npx tsc --noEmit`: no output (clean).
- Not re-run here: coverage, bundle, `check-dist`, dist smoke (the maintainer reports them green).

### Scores

| Dimension           | Score | Summary |
| ------------------- | ----- | ------- |
| Functionality Depth | 7 | All 64 criteria have code; the not-found path is tight. Gaps: AC1.6 reporting not wired, AC3.5 "request every file" not done, npm manifest identity unchecked. |
| Design Fidelity     | 7 | D1–D13 reflected. D12 changed (own-property reads instead of null-prototype copies) and AC3.5 differ without a Deviations row. |
| Code Quality        | 7 | Small focused rules and shared gates. `trust/index.ts` mixes five concerns; duplicated signature-override plumbing; dead `diagnostics` field. |
| Test Verification   | 7 | 1 183 pass; per-failure `getJsonOrNotFound` tests are strong. Weak spots: AC1.9 and AC1.5 tests are partly tautological; no pipeline test for cache-rejected; no dot-segment version test. |

### Safety properties (verified by reading code and tests)

1. **Only a clean 404 yields `not-found`.** `attemptOnce` sets `notFoundBody` only when `status === 404 && hop === 0 && body <= 4096` (`src/sources/http.ts:~238-250`); `request()` returns `notFound` only after `matchesNotFound` (JSON type, ≤ 4 KiB, exact one-key/one-string signature) (`http.ts:~296-302`). `getJson`/`postJson` pass `null` and `plain()` turns a stray `notFound` into `internal`. 5xx, 429, 403, 410, redirect (hop > 0), too-large (a 404 body over 20 MiB gives `too-large`, over 4 KiB gives `http-404`), the deadline and the circuit open all give typed causes. The `catch` paths in `fetchRegistryFacts` and `evaluateTrust` give `unknown (internal)`. Cache entries cannot express it: `npmProjectionSchema` and `pypiProjectionSchema` have no such field; `provenanceCacheSchema` is `hasProvenance: z.literal(true)`; a version absent from a cached projection re-requests live (`npm.ts:fetchNpm`). The recorded bodies match the signatures (`schemas.test.ts` "signatures match the bodies recorded"). No path found that violates this property.
2. **Private, git and URL changes never reach the registries.** `isPublic` requires `origin === 'registry' && registry === null` (`src/trust/index.ts:~87`); `needs` is built only from public changes, so a same-name private change is not looked up (AC4.4). `evaluateTrust` downgrades any registry-based `passed` to `unknown(private-source)` (`index.ts:~340`). `typosquat` still runs name-only (AC4.3, intended).
3. **Every cache hit is revalidated** (`cache.ts:get`: envelope, key, TTL, schema; the projection `name` is compared on read). Exception: the rejection is not reported (FD-1).
4. **Registry text in logs.** `describeEvidence` never prints script commands or messages (`deprecated` prints the literal `deprecated`); `TRUST_MESSAGES` are fixed text plus counts; names go through `sanitizeForLog`. Residual (advisory): `Object.keys(e.scripts)` is unsanitised (`src/trust/log.ts:27`), safe only because `npmVersionEntrySchema` fixes the three key names; the `core.debug` stack dumps in `trust/index.ts` print raw `error.stack`.

### Functionality Depth

- **FD-1 (P2, MODERATE 0.8)** AC1.6 says a rejected cache hit is "refetched and reported as `cache-rejected`". `fetchRegistryFacts` builds the cache with `onRejected = () => undefined` (`src/trust/index.ts:165`), `RegistryFacts.diagnostics` is always `[]` (`index.ts:156,194,200`), and `TRUST_MESSAGES` has no `cache-rejected`. Consequence: a rejected entry is dropped silently in the real pipeline; only the cache-level unit tests see the callback. Fix (gated): forward the callback into `facts.diagnostics`, add a `cache-rejected` message, add a `fetchRegistryFacts` test with a poisoned `MemoryStore`.
- **FD-2 (P2, MODERATE 0.7)** The npm per-version manifest is not identity-checked: `npmManifestSchema = plainObject` (`src/sources/registry/schemas.ts:173`) and `fetchVersion` (`npm.ts:89-100`) accept any 200 object. Lockfile versions allow any printable ASCII (`src/lockfiles/names.ts:10`, so `..` and dist-tags such as `latest` are valid). `encodeURIComponent('..')` is `..`, so `https://registry.npmjs.org/x/..` resolves to the registry root (verified with `new URL`), whose JSON object projects to `ok: true` with no scripts, no provenance and no deprecation, and the version is "found". `latest` would return another version's manifest. Consequence: checks `passed` on data that is not for the requested version (AC1.2 and AC2.7 intend only name and version path segments). PyPI `/pypi/x/../json` resolves to `/pypi/json`, which fails the release schema (safe). Fix (gated): require `manifest.name === name` and `manifest.version === version` in `npmManifestSchema`/`fetchVersion`; reject `.` and `..` segments in `npmPackumentUrl`/`pypiProjectUrl` (`npm.ts`, `pypi.ts`, `schemas.ts`); add tests.
- **FD-3 (P3, MODERATE 0.65)** AC3.5: "For the new version it SHALL request every file; no provenance only if every file returns a clean 404; any non-200/non-clean-404 response makes it unknown." `provenanceOf` (`src/sources/registry/pypi.ts:~118-142`) returns `has: true` at the first 200 for both versions, so a later 403 or 5xx on another file of the new version is never seen. Direction is lenient (a regression is more likely `passed`), and the budget saved is minor. Either change the code or amend AC3.5 and log it in Deviations.

### Design Fidelity

- **DF-1 (P3, MODERATE 0.65)** Two undocumented deviations. D12 says records are read "on null-prototype copies"; the code reads own properties without copying (`own()`, `schemas.ts`). Safe and arguably simpler, but `implementation.md` → Deviations lists only the AC6.6 download change. AC3.5 (FD-3) is also missing. Add rows.
- **DF-2 (P3, MODERATE 0.6)** Test-only `SignatureOverrides` (`FetchDeps.signatures`, `fetchNpm`/`fetchPypi` parameters) is part of the production API: a caller can pass a broader signature or one that never matches. `main.ts` does not use it, so there is no runtime exposure, but the safety property then rests on convention. Consider keeping it on a test-only seam.
- Verified as built: D1 (too-large fallback), D3, D4 (budget 200, 20 files, filename regex), D5 (hop 0, 4 KiB, exact signature, null never matches), D6, D7, D8 (limit, list exclusion, per-target 1 %, downloads only after `found`), D9 (static import), D10, D11 (own client, 120 s), D13 (skew 5 min). No new runtime dependency (`package.json` unchanged for dependencies).

### Code Quality

- **CQ-1 (P3, MODERATE 0.65)** `src/trust/index.ts` (407 lines) holds option validation, applicability tables, the fetch orchestrator, message catalogue, the diagnostics sink, per-change `diagnose` and the evaluator. Split into `options.ts`, `fetch.ts`, `evaluate.ts`; no behaviour change.
- **CQ-2 (P3, MODERATE 0.6)** The `x === undefined ? DEFAULT : x` override pattern is repeated for 5 signatures (`npm.ts:140-143`, `pypi.ts:150-158`); `RegistryFacts.diagnostics` is dead (always `[]`); `fetchRegistryFacts`'s catch overwrites lookups that already succeeded with `unknown (internal)` (conservative, but loses data for one thrown lookup).
- Positives: rule gates (`packageGate`/`versionGate`) are shared, so no rule can report `passed` on missing data; rules are 15-30 lines each.

### Test Verification

- **TV-1 (P3, MODERATE 0.7)** `M3-AC1.9` (`test/trust/index.test.ts:259`) uses a hand-made `HttpClient` whose `abortAll` resolves a promise and whose requests answer `deadline`; it proves the 120 s timer calls `abortAll`, not that the real client then fails requests with `deadline` (that is covered separately by `http-notfound.test.ts` "the run deadline"). `M3-AC1.5` "poisoned cache" tests an entry that omits a version, not an entry claiming not-found (which no schema can express; the schema test covers this). Adequate, but the titles over-claim.
- **TV-2 (P3, MODERATE 0.65)** No test for the AC1.6 `cache-rejected` report through `fetchRegistryFacts` (FD-1), none for dot-segment or dist-tag versions (FD-2), none for AC3.5's "every file" rule (FD-3).
- Strengths: `M3-AC1.4` has one `it.each` row per listed failure (500, 502, 429, 408, 403 with the signature body, 410, network, off-list redirect, over 20 MiB for 200 and 404, HTML, invalid JSON, schema) plus timeout, open circuit and deadline, each asserting `notFound` is absent; the recorded-fixture signature test; the log test with bidi, `::error::` and secret text. The spec-coverage test enforces titles only, but a spot check of AC1.3-AC1.5, AC4.1, AC4.4, AC5.12, AC7.4 and AC7.5 found titled tests that exercise the criterion.

## Multi-Persona Review

**Security** (SPEC §9, threat model)

- P2, MODERATE 0.7, gated_fix: unvalidated npm manifest identity plus `..` and dist-tag versions (FD-2): wrong-version data reported as that version's facts; `src/sources/registry/schemas.ts:173`, `src/sources/registry/npm.ts:89`.
- P3, LOW 0.5, [Advisory], auto_fix: `Object.keys(e.scripts)` logged without `sanitizeForLog` (`src/trust/log.ts:27`); `core.debug` of raw `error.stack` (`src/trust/index.ts:~190,~380`).
- No P0 or P1: egress hosts match SPEC §4 (`ALLOWED_HOSTS`), maintainer-only hosts are not allowlisted, private changes make no request, no dynamic code.

**Reliability**

- P2, MODERATE 0.8, gated_fix: rejected cache entries never reported (FD-1; `src/trust/index.ts:165`).
- P3, MODERATE 0.6, manual: one thrown lookup marks every lookup `unknown (internal)` (`index.ts:~196-200`), losing already-found data; acceptable fail-safe but coarse.
- P3, MODERATE 0.65, gated_fix: AC3.5 leniency (FD-3; `src/sources/registry/pypi.ts:~132`).
- Fail-open semantics hold: every failure is `unknown`, never `passed` or `not-found`; the deadline, the breaker and the 200-request budget are in place.

**Maintainer**

- P3, MODERATE 0.65, manual: split `trust/index.ts` (CQ-1).
- P3, MODERATE 0.65, auto_fix: add Deviations rows for D12 and AC3.5 (DF-1); `docs/threat-model.md` is flagged for M6 in the Documentation Review (accepted).
- README status line and egress table match the code (spot check; `test/readme-egress.test.ts` enforces hosts).

### Finding index (HIGH and MODERATE)

HIGH: none.
MODERATE: FD-1, FD-2, FD-3, DF-1, DF-2, CQ-1, CQ-2, TV-1, TV-2.
Advisory (LOW, not scored): unsanitised `Object.keys(e.scripts)`, raw stack in `core.debug`.
P0/P1 persona findings: none.

### Remediation (all dimensions are 7, none below)

1. FD-1: forward the cache `onRejected` into `RegistryFacts.diagnostics` (`src/trust/index.ts`), add a `cache-rejected` message, add a test.
2. FD-2: check manifest `name` and `version`, reject dot-segment path parts (`src/sources/registry/schemas.ts`, `npm.ts`, `pypi.ts`) with tests.
3. FD-3/DF-1: align `provenanceOf` with AC3.5 or amend AC3.5; add Deviations rows (`implementation.md`).

Scores: Functionality Depth 7, Design Fidelity 7, Code Quality 7, Test Verification 7. All four are identical, so they were re-evaluated: FD stays at 7 because the safety-critical not-found path has no defect found and the gaps are P2/P3; DF would be 8 without the undocumented deviations; TV would be 8 without the weak titles; CQ stays at 7 because of the single oversized module. The identical scores follow from the evidence, not from anchoring.

**Verdict:** pass

### Remediation after iteration 1 (2026-12-13, implementer)

Iteration 1 passed. These findings were still fixed, each with tests, in commits `826bf00` and `c7430d6`:

- **FD-2:**
  - `.`/`..` versions are never requested.
  - The npm per-version manifest must name the requested package and version.
  - The PyPI release `info.version` must be PEP 440-equal to the requested version.
- **FD-1:** rejected cache hits become `cache-rejected` diagnostics. This is tested with a poisoned "not found" entry.
- **CQ-2:** lookups settle independently.
- **TV-1:** added a deadline test with the real HTTP client, plus an explicit poisoned not-found cache test.
- **FD-3 / DF-1:** the AC3.5 wording is amended (rev 3c), and Deviations rows were added for D12, AC3.5, the identity check and the test-only signature hook (DF-2).
- **Advisory:** script names are sanitised in the log.
- **Also:** `data/` is now Prettier-ignored and has `-text` set (byte-exact, SHA-pinned).

Deferred: CQ-1 (`src/trust/index.ts` size) is left as is; it is cohesive orchestration. The Prettier-ignore change is outside the evaluated diff and aligns with learning L-m1-lockfile-diff-3.

After the fixes, `npm run all` (maintainer environment) passes: 54 files and 1 195 tests, coverage `src/trust` at 96.2 / 91.1 / 96.6 / 97.5, and every dist smoke check ok, including M3. `npm run test:live` (maintainer) passes 8 of 8.

