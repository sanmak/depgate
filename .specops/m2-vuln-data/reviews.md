# M2 — Vulnerability data: reviews

## Self-Review by sanmak (Round 1)

Reviewed in Claude Code on 2026-12-12 after spec evaluation iteration 2 passed (7/7/7/8) and revision 3 folded in its moderate findings.

Decisions recorded with the approval ("approve the spec and continue", spec presented as-is):

- Approving the spec approves the runtime dependency `zod` ^4.6.7, the rejection of `@actions/cache` and of `msw` (injected native-`Response` fake instead), and the four SPEC.md edits (§4 fix sentence, §4 EPSS row, §11 layout, §11 fixture harness).
- Cache: memory store only; the optional file store / `cache-dir` input is dropped (PR-workflow poisoning). Persistent store deferred to M6.
- One spec with ordered tasks (no M2a/M2b split).
- GitHub issues created for the tasks.

Verdict: Self-approved
