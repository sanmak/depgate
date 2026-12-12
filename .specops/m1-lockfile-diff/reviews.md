# M1 — Lockfile diff: reviews

## Self-Review by sanmak (Round 1)

Reviewed in Claude Code on 2026-12-12 after spec evaluation iteration 2 passed (8/7/7/8).

Decisions recorded with the approval:

- Approving the spec approves the three runtime dependencies in `design.md` → Dependency Decisions (`yaml`, `smol-toml`, `@actions/exec`), the SPEC.md §9 merge-base edit (with the matching CLAUDE.md line), the SPEC.md §3 `npm-shrinkwrap.json` addition, and the SPEC.md §11 layout edit.
- Delivery split into two PRs: **M1a** (npm side, git layer, diff, orchestration) and **M1b** (requirements, poetry, uv). Task allocation in `tasks.md` → "Delivery split".
- No maintainer-listed real-world samples. The agent chooses commit-pinned public lockfiles for each format, records them in `test/fixtures/SOURCES.md`, and treats their content as data.

Verdict: Self-approved
