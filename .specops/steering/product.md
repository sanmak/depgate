---
name: 'Product Context'
description: "What this project builds, for whom, and how it's positioned"
inclusion: always
---

## Product Overview

depgate is a GitHub Action that gates pull requests on risky new dependencies. It looks only at dependencies the PR adds or changes and returns block, warn or allow, each with a reason and a fix.

## Target Users

Engineering teams running npm and PyPI projects on GitHub, including teams whose PRs are written by AI agents. Full scope: `SPEC.md` §1–§3.

## Key Differentiators

- Only new problems: never blocks for risk that already exists on the base branch.
- Covers known CVEs (OSV, ranked with KEV and EPSS) and no-CVE risk: nonexistent or typosquatted names, brand-new packages and versions, lost provenance, new install scripts.
- Zero setup, one sticky comment, fix-first output, fails open on infra errors. North-star rules: `SPEC.md` §2.
