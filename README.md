# depgate

> **Status: pre-release, not ready for use.** Three milestones are built: the lockfile diff (M1), vulnerability data (M2) and trust checks (M3). depgate finds the dependencies a pull request adds or changes, looks them up in OSV, CISA KEV and EPSS, runs the nine trust checks below against the npm and PyPI registries, and logs the results. It still only logs: it does not block, warn or comment yet. Decisions arrive in M4 and the PR comment in M5. Follow progress in [SPEC.md](SPEC.md).

A GitHub Action that looks only at the dependencies a pull request **adds or changes**, and decides **block**, **warn** or **allow** — with the reason and the exact fix.

It is designed to catch:

- **Known vulnerabilities** ranked by real risk: known exploited (CISA KEV), likely to be exploited (EPSS), severity, and whether a fix exists.
- **Risky packages with no CVE yet**: names that don't exist on the registry (often hallucinated by AI agents), typosquats, brand-new packages and versions, dropped provenance, and new install scripts.

Design goals: zero setup, under 30 seconds, never blocks you for problems already on `main`, one PR comment updated in place, no telemetry.

## Supported lockfiles

depgate reads lockfiles as text only. It never runs a package manager or anything from the PR.

| Ecosystem | Lockfiles                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| npm       | `package-lock.json` and `npm-shrinkwrap.json` (lockfileVersion 2 and 3), `pnpm-lock.yaml` (v6 and v9), `yarn.lock` (v1 and berry) |
| PyPI      | `requirements*.txt` (exact `==` pins only), `poetry.lock`, `uv.lock`                                                              |

Every supported lockfile the PR touches is checked, wherever it lives in the repository. The base version is read at the merge base, so packages already on your base branch are never reported as new.

## Trust checks

Each package the PR adds or changes gets a result for every check: flagged, passed, could not verify, skipped or not applicable. Today the results are logged only. M4 turns them into block, warn or allow.

| Check                   | Applies to              | Flags when                                                                                                                                                                                                                          |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-found`             | added                   | The registry answers that the package (or the resolved version) does not exist. When a popular package has a similar name, depgate suggests it ("did you mean `requests`?").                                                        |
| `malicious`             | added and changed       | OSV lists a malicious-package (`MAL-`) record for it.                                                                                                                                                                               |
| `typosquat`             | added                   | The name is one or two edits away from one of the 5 000 most-downloaded packages in the same ecosystem (one edit for names of four characters or fewer). On npm it must also have less than 1 % of that package's weekly downloads. |
| `new-package`           | added                   | First published less than 30 days ago.                                                                                                                                                                                              |
| `fresh-version`         | added and changed       | The resolved version was published less than 3 days ago.                                                                                                                                                                            |
| `provenance-regression` | changed                 | The previous version had a provenance attestation (npm, or PEP 740 on PyPI) and the new one does not.                                                                                                                               |
| `install-scripts`       | added and changed (npm) | The version declares `preinstall`, `install` or `postinstall`. depgate also says whether the PR introduced them.                                                                                                                    |
| `low-adoption`          | added (npm)             | Fewer than 100 weekly downloads.                                                                                                                                                                                                    |
| `deprecated`            | added and changed (npm) | The version is marked deprecated.                                                                                                                                                                                                   |

**Provenance proves where a package was built, not that it is safe.** A legitimate pipeline can still publish a malicious version, so a package that keeps its attestation is not vouched for. depgate only reports when an attestation disappears.

`not-found` comes only from a clear "does not exist" answer from the registry. A timeout, rate limit, server error, unexpected redirect or malformed response is reported as "could not verify", never as `not-found`.

## Network access

<!-- egress-hosts:start -->

depgate contacts only these hosts, over HTTPS, so you can allow exactly them in an egress firewall. A test keeps this list identical to the allowlist in the code.

| Host                 | Used for                                                                                 | What depgate sends                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `api.osv.dev`        | Known vulnerabilities and malicious-package (`MAL-`) records                             | Ecosystem, package names and versions of the dependencies the PR adds or changes, and advisory ids            |
| `www.cisa.gov`       | CISA Known Exploited Vulnerabilities feed                                                | Nothing: a plain download of the public feed                                                                  |
| `api.first.org`      | EPSS exploit-probability scores                                                          | CVE ids only                                                                                                  |
| `registry.npmjs.org` | npm package metadata: existence, publish times, install scripts, provenance, deprecation | Names and versions of the npm packages the PR adds or changes                                                 |
| `api.npmjs.org`      | npm weekly download counts                                                               | Names of the npm packages the PR adds                                                                         |
| `pypi.org`           | PyPI project metadata, release times and PEP 740 provenance                              | Names and versions of the PyPI packages the PR adds or changes, and file names taken from PyPI's own response |

Nothing about your repository is sent: no repository or organisation name, file paths, workflow details or tokens. Requests carry a fixed `User-Agent: depgate` and no credentials, redirects are followed only to the hosts above, and any other host is refused.

Packages from private registries, git or URL sources are **never** sent to `registry.npmjs.org`, `api.npmjs.org` or `pypi.org`. Their registry checks are reported as "could not verify". The `malicious` check and the name-only `typosquat` check still run for them.

Every changed package is still looked up on OSV, including packages from private registries and git or URL sources. **Package names from private registries therefore reach `api.osv.dev`.** If that is not acceptable for your organisation, do not run depgate on those repositories until an opt-out exists.

The lists of popular packages behind `typosquat` and "did you mean" are bundled with the action. A maintainer refreshes them with `npm run update-popular`, which contacts `hugovk.dev`, `packages.ecosyste.ms` and `api.npmjs.org`. The action itself never contacts the list sources.

Caching: responses are cached in memory for the duration of one run only (OSV 6 hours; KEV, EPSS and registry data 24 hours; keys per source and UTC day), and every cached entry is validated as strictly as a live response. Nothing is written to disk and nothing is shared between runs.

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
