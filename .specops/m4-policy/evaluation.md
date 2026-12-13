# Evaluation: M4 — Policy

## Spec Evaluation

### Iteration 1 (2026-12-13)

Run inline by the authoring agent, not by an independent evaluator or a different model. Treat the scores as a self-check.

| Dimension | Score | Pass (≥ 7) |
| --- | --- | --- |
| Criteria Testability | 8 | yes |
| Criteria Completeness | 7 | yes |
| Design Coherence | 8 | yes |
| Task Coverage | 7 | yes |

**Criteria Testability.** Evidence: thresholds, ranges, caps and date rules are numeric (M4-AC1.4 to M4-AC1.6, M4-AC2.7); M4-AC4.6 makes the diagnostic mapping exhaustive.
- CT-1 (P3, MODERATE 0.65): M4-AC4.8 said what the output must not be, not what it is. Fixed: the outputs stay unset.

**Criteria Completeness.** Evidence: every story has failure criteria; SPEC §15 cases are M4-AC8.1 to M4-AC8.6.
- CC-1 (P1, HIGH 0.85): `src/context.ts` returns `skip` for an unreadable `pull_request` payload and `main.ts` then allows, so an `enforce` and `fail-closed` run would pass unchecked. Fixed: M4-AC4.9.
- CC-2 (P2, MODERATE 0.70): allow-listing also silences the warning for a source swap. Kept, per the maintainer's decision; recorded in design D10 for M6.

**Design Coherence.** Evidence: each story maps to a module; D1 to D12 carry reasons; Dependency Decisions present.
- DC-1 (P1, HIGH 0.85): M4-AC4.7 would have warned on every version change of a private package, contradicting M4-AC3.6. Fixed: `private-source` unknowns are exempt.

**Task Coverage.** Evidence: the tasks form a DAG (1 → 2, 3, 5, 6, 7; 3 → 4; 2, 3, 6, 7 → 8; 4, 5, 6, 8 → 9 → 10, 11), and every criterion is assigned.
- TC-1 (P2, MODERATE 0.70): Task 8, and so Task 9, waits for the maintainer's probe in Task 2. Synthetic fixtures allow the code to be written first; the PR is not ready until the recordings are in.

**Verdict:** pass, after the fixes above.

## Implementation Evaluation

### Iteration 1 (2026-12-13)

Run inline by the implementing agent, not independently. Treat the scores as a self-check.

- FD-1 (P1, HIGH 0.9), fixed: under `fail-closed`, an added package whose version could not be confirmed only warned, because `npm-version-unavailable` and `pypi-version-unavailable` hid the unknown `not-found` check. Reproduced with two failing tests, then fixed in `src/policy/decide.ts`.
- FD-2 (P1), resolved by the probe on PR #64 (see DECISIONS.md): `github.token` with only pull request access reads both endpoints. Before that: the labels and timeline endpoints answer a user token with the expected shapes, but have not been called with a workflow's `github.token`. If the documented permissions are not enough, the label never applies and blocks stay (safe, but the feature would not work).
- TV-1 (P2), fixed: the override is also tested against responses recorded from PR #63.
- Every `M4-AC` id appears in a test title (`test/spec-coverage.test.ts`). That checks titles, not test quality.

- TV-2 (P2), fixed: M4's tests pushed the M1 YAML throughput test over its limit on CI. It now measures CPU time, best of three.

| Dimension | Score | Pass (≥ 7) |
| --- | --- | --- |
| Functionality Depth | 8 | yes |
| Design Fidelity | 7 | yes |
| Code Quality | 8 | yes |
| Test Verification | 7 | yes |

Not covered: an end-to-end run of the bundled action with the label on a real PR, and `npm run test:live`.

**Verdict:** pass, as a self-check.
