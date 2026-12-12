---
name: 'Documentation'
description: 'Every milestone keeps README.md and the project docs current'
inclusion: always
---

## Rule

Every milestone updates README.md in the same PR. The README is what users read first, so it must match what the action does on that commit, not what the plan says it will do.

- Update the status line: which milestones are built, and what the action does today.
- Document any new user-visible behaviour, config, egress host or data sent.
- Never describe a later milestone as working. Mark planned features as planned.

## Required in every milestone spec

1. **Requirement.** `requirements.md` has an EARS requirement for the README changes, for example: "WHEN milestone MN is complete THE SYSTEM SHALL describe MN in the README status line and list every new egress host and the data sent to it."
2. **Task.** `tasks.md` has a task with `README.md` in Files to Modify. Its acceptance criteria name the README sections that change.
3. **Phase 4 Documentation Review.** `implementation.md` has a `## Documentation Review` section with this table:

   | File           | Status                            | Notes |
   | -------------- | --------------------------------- | ----- |
   | `README.md`    | up-to-date \| updated \| flagged | …     |
   | `CLAUDE.md`    | up-to-date \| updated \| flagged | …     |
   | `SPEC.md`      | up-to-date \| updated \| flagged | …     |
   | `DECISIONS.md` | up-to-date \| updated \| flagged | …     |
   | `docs/`        | up-to-date \| updated \| flagged | …     |

   `flagged` means a known gap with a reason and the milestone that closes it.

## Enforcement

`test/spec-docs.test.ts` runs in `npm run all`. For every completed `mN-*` spec it checks:

- `implementation.md` has a `## Documentation Review` section that names `README.md`;
- for N ≥ 1, the README status paragraph mentions `MN`.
