# depgate

> **Status: pre-release (M0 scaffold).** Not ready for use yet. Follow progress in [SPEC.md](SPEC.md).

A GitHub Action that looks only at the dependencies a pull request **adds or changes**, and decides **block**, **warn** or **allow** — with the reason and the exact fix.

It catches:

- **Known vulnerabilities** ranked by real risk: known exploited (CISA KEV), likely to be exploited (EPSS), severity, and whether a fix exists.
- **Risky packages with no CVE yet**: names that don't exist on the registry (often hallucinated by AI agents), typosquats, brand-new packages and versions, dropped provenance, and new install scripts.

Design goals: zero setup, under 30 seconds, never blocks you for problems already on `main`, one PR comment updated in place, no telemetry.

## Quickstart (once v0.1.0 ships)

```yaml
name: depgate
on: pull_request
permissions: { contents: read, pull-requests: write }
jobs:
  depgate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha> # v7.x
        with: { fetch-depth: 0, persist-credentials: false }
      - uses: sanmak/depgate@<sha> # v0.1.0
```

## License

MIT
