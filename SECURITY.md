# Security policy

depgate runs on pull requests, often from people outside your organisation, so we treat it as security-sensitive software.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting: **Security → Report a vulnerability** on this repository. You'll get an acknowledgement within 5 working days.

## Supported versions

Only the latest release receives fixes until v1.0.0.

## What depgate guarantees

- It never executes code from the pull request (no package manager runs, no install scripts).
- It reads config, ignores and overrides only from the base branch, never from files the PR changes.
- It only contacts the hosts listed in the README and the GitHub API. No telemetry.
- Releases are immutable and ship with a build-provenance attestation you can check with `gh attestation verify`.

See `docs/threat-model.md` (added in M6) for the full threat model.
