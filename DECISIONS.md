# Decisions

Deviations from SPEC.md and facts verified against current sources. Newest first.

## 2026-12-12 — Conventional Commits

- Conventional Commits 1.0 for PR titles, enforced by `.github/workflows/pr-title.yml` (plain bash regex, no third-party action). Squash-merge only, so the PR title is the commit on `main`; release-please can generate changelogs from it in M7.
- Branch names `type/short-desc`. Not enforced by CI (branch names don't reach `main`); documented in CONTRIBUTING.md.
- No commitlint/husky: it would add dev dependencies and local hooks for a check CI already does on the only commit that matters.

## 2026-12-12 — M0 scaffold

- **Name `depgate` is available** on npm (404) and as a Marketplace action slug (404). A GitHub user/org named `depgate` exists; it doesn't block a Marketplace listing under `sanmak/depgate`.
- **TypeScript pinned to `~6.0.3`, not 7.x.** TypeScript 7.0.2 is the npm `latest`, but `typescript-eslint@8.75` supports `>=4.8.4 <6.1.0`. Revisit when typescript-eslint supports 7.
- **`@types/node@24`** to match the `node24` Actions runtime, so Node 26-only APIs fail typecheck.
- **First-party actions are now v7** (`actions/checkout@v7.0.1`, `actions/setup-node@v7.2.0`). SPEC.md examples said v6; workflows use v7, pinned by commit SHA:
  - actions/checkout v7.0.1 → `3d3c42e5aac5ba805825da76410c181273ba90b1`
  - actions/setup-node v7.2.0 → `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`
  - github/codeql-action v4.39.6 → `819595899d1cfe1cc8699600736abce75d59edb3`
  - zizmorcore/zizmor-action v0.9.2 → `1b4550e929643b8b26a62303c6bd64814271a4f1`
- **actionlint deferred.** No official pinned action found yet; CodeQL `actions` analysis plus zizmor cover the security side. Add actionlint in M6 (pinned binary or container digest), never via `curl | bash`.
- **Workflow lockfile (`.github/workflows/actions.lock`) not generated yet.** It needs `gh` with the `gh-actions-lock` extension, which isn't available in the build environment. Maintainer to generate it before enabling "Require lockfile".
- **`.claude/settings.json` shipped as `setup/claude-settings.json`.** The scaffolding tool can't write into `.claude/`; the maintainer moves it into place.
- **Bundler:** Rollup ESM single file + `dist/licenses.txt` for third-party notices.
