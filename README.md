# depgate

> **Status: pre-release, not ready for use.** Two milestones are built: the lockfile diff (M1) and vulnerability data (M2). depgate finds the dependencies a pull request adds or changes and looks them up in OSV, CISA KEV and EPSS, then logs the results. It does not block, warn or comment yet; decisions arrive in M4 and the PR comment in M5. Follow progress in [SPEC.md](SPEC.md).

A GitHub Action that looks only at the dependencies a pull request **adds or changes**, and decides **block**, **warn** or **allow** — with the reason and the exact fix.

It is designed to catch:

- **Known vulnerabilities** ranked by real risk: known exploited (CISA KEV), likely to be exploited (EPSS), severity, and whether a fix exists.
- **Risky packages with no CVE yet**: names that don't exist on the registry (often hallucinated by AI agents), typosquats, brand-new packages and versions, dropped provenance, and new install scripts. _(Planned for M3.)_

Design goals: zero setup, under 30 seconds, never blocks you for problems already on `main`, one PR comment updated in place, no telemetry.

## Supported lockfiles

depgate reads lockfiles as text only. It never runs a package manager or anything from the PR.

| Ecosystem | Lockfiles                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| npm       | `package-lock.json` and `npm-shrinkwrap.json` (lockfileVersion 2 and 3), `pnpm-lock.yaml` (v6 and v9), `yarn.lock` (v1 and berry) |
| PyPI      | `requirements*.txt` (exact `==` pins only), `poetry.lock`, `uv.lock`                                                              |

Every supported lockfile the PR touches is checked, wherever it lives in the repository. The base version is read at the merge base, so packages already on your base branch are never reported as new.

## Network access

<!-- egress-hosts:start -->

depgate contacts only these hosts, over HTTPS, so you can allow exactly them in an egress firewall. A test keeps this list identical to the allowlist in the code.

| Host            | Used for                                                     | What depgate sends                                                                                 |
| --------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `api.osv.dev`   | Known vulnerabilities and malicious-package (`MAL-`) records | Ecosystem, package names and versions of the dependencies the PR adds or changes, and advisory ids |
| `www.cisa.gov`  | CISA Known Exploited Vulnerabilities feed                    | Nothing: a plain download of the public feed                                                       |
| `api.first.org` | EPSS exploit-probability scores                              | CVE ids only                                                                                       |

Nothing about your repository is sent: no repository or organisation name, file paths, workflow details or tokens. Requests carry a fixed `User-Agent: depgate` and no credentials, redirects are followed only to the hosts above, and any other host is refused.

Every changed package is looked up on OSV, including packages from private registries and git or URL sources. **Package names from private registries therefore reach `api.osv.dev`.** If that is not acceptable for your organisation, do not run depgate on those repositories until an opt-out exists.

Caching: responses are cached in memory for the duration of one run only (OSV 6 hours, KEV and EPSS 24 hours, keys per source and UTC day), and every cached entry is validated as strictly as a live response. Nothing is written to disk and nothing is shared between runs.

No telemetry, ever. depgate reports nothing about you or your code to anyone.

<!-- egress-hosts:end -->

When GitHub's API is used for comments and labels (M4–M5), it will be listed here too.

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

## Development Process

This project uses [SpecOps](https://github.com/sanmak/specops) for spec-driven development. Requirements, designs and task breakdowns for each milestone live in `.specops/`.

## License

MIT
