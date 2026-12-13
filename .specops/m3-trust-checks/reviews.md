# M3 — Trust checks: reviews

## Self-Review by sanmak (Round 1)

Reviewed in Claude Code on 2026-12-13 after spec evaluation (iteration 1: 6/6/6/7; iteration 2: 7/7/7/6 at max iterations; iteration-2 findings folded into revision 3).

Decisions recorded with the approval ("spec approve. go ahead", spec presented as-is):

- Approving the spec approves the five SPEC.md edits (§4 npm row, §4 PyPI row, §5 typosquat and provenance rows, §11 layout, §4 maintainer-time hosts note) and no new dependency.
- Clean-404 rule (D5), version-level not-found with confirmation (D6), full packument with per-version fallback (D1), PyPI PEP 740 via the integrity endpoint (D4), private/git/URL changes not looked up and reported `unknown` (D7), typosquat refinements (D8), ecosyste.ms as the npm popular-list source subject to the Task 2 probe (D9).
- No third spec evaluation run.
- GitHub issues #37–#50 created for the tasks.

Verdict: Self-approved
