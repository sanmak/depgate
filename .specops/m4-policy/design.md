# Design: M4 — Policy

## Architecture

```
readInputs ─┐
readPullRequest ─► loadPolicy (git @ base tip) ─► Policy
                                                    │ TrustOptions
collectChanges ─► lookup + registry ─► evaluateTrust │
        │               │                   │        │
        └───────────────┴──── decide() ◄────┴────────┘   pure: rules → downgrades → ignores
                                 │ any block?
                                 ▼
                        readOverride (GitHub API) ─► applyOverride()   pure
                                 ▼
                     outputs · log · setFailed
```

| File | Responsibility |
| --- | --- |
| `src/policy/config.ts` | zod schema, safe YAML, precedence, PR-side check |
| `src/policy/decide.ts` | `decide` and `applyOverride`, both pure |
| `src/policy/overrides.ts` | labels + timeline → `OverrideResult`; never throws |
| `src/policy/log.ts` | the `depgate: decision` group |
| `src/sources/http.ts` | new `getGitHubJson`; `api.github.com` in `ALLOWED_HOSTS` |
| `src/context.ts` | adds `repository` and `number` to the `pr` context |
| `src/inputs.ts`, `action.yml` | unset-able inputs, `githubToken` |
| `src/trust/rule.ts`, `src/trust/index.ts` | `allowPackages` |
| `src/main.ts` | orchestration |

`src/policy/log.ts` is an addition to the SPEC §11 list, like `trust/log.ts`.

## Types

```ts
interface Policy {
  mode: Mode;
  failClosed: boolean;
  devDepsWarnOnly: boolean;
  thresholds: { cvssBlock: number; epssBlock: number; epssCvssFloor: number };
  trust: TrustOptions;              // + allowPackages: readonly string[]
  ignore: readonly IgnoreEntry[];   // { id, reason, expires }
  source: 'default' | 'base';
}

interface Finding {
  change: DependencyChange | null;  // was required; null = run-level
  // source, rule, severity, reason, fix?, advisoryIds?, reachability? unchanged
  downgraded?: 'dev-dependency' | 'baseline-unavailable' | 'accept-risk';
}

interface PolicyResult {
  decision: Decision;
  findings: Finding[];
  ignored: { finding: Finding; reason: string; expires: string }[];
  override: { actor: string; at: string } | null;
}

type OverrideResult =
  | { status: 'applied'; actor: string; at: string }
  | { status: 'absent' }
  | { status: 'unverified'; cause: string };
```

`RunResult` becomes `PolicyResult`. `reason` and `fix` stay raw; they are sanitised when logged (M4) or rendered (M5).

## Decisions

### D1: Config from the base tip

`pr.baseSha`, not the merge base. With the merge base, a branch cut before a policy was tightened would keep the loose policy. Chosen by the maintainer. `baseSha` is the base branch at the time of the event, so a re-run of an old event uses that commit; a new push refreshes it.

### D2: A config that cannot be read fails the run

SPEC §7 requires it for bad config. A git error is treated the same way: falling back to defaults could drop a stricter policy without anyone noticing. Only "path absent at that commit" means defaults, which `git.blobSize` reports as `null`. A symlink would be read as its target path text; it fails the schema, and M4-AC1.6 rejects it.

A broken config on the base branch fails every PR, including the one that fixes it. M4-AC1.9 warns before that happens; recovering needs a maintainer to merge past the failed check. README says so.

### D3: No input defaults in `action.yml`

`core.getInput` cannot tell a default from a user's value. Removing the defaults makes "unset" visible, and the effective default is unchanged.

### D4: Severity of could-not-verify results

The test is whether the gap could hide a block. `unverified` always could. Of the `degraded` source codes, the ones in M4-AC4.2 feed a block rule. The rest (npm downloads, publish times, PyPI provenance, popular list, per-version manifest) only feed warnings, so blocking on them under `fail-closed` would be stricter than the rule they serve.

One exception, found during implementation: a failed per-version lookup can also leave `not-found` unknown for an added package, which could hide a block. M4-AC4.7 handles that per change, so a failed lookup that only affects warnings still does not block.

`unpinned` requirements lines are `unverified`, so `fail-closed` blocks a PR that touches an unpinned requirements file. This follows M1's catalogue and is documented in the README.

### D5: One finding per diagnostic, not per package

An OSV outage on a 500-package PR is one problem. The finding is run-level and carries the diagnostic's count. M4-AC4.7 is the safety net for an `unknown` no diagnostic explains.

### D6: Unreadable base lockfile

Every head package appears as added, so the PR cannot be shown to have introduced a vulnerability ("only new problems", SPEC §2). Vulnerability blocks become warnings. `malicious` and `not-found` still block: neither should be installed whoever introduced it.

### D7: Advisories without a CVSS score

Warn. Blocking on a missing score would punish new advisories; staying silent would hide them. KEV still blocks.

### D8: Ignores cover vulnerabilities only

Ids match any id or alias of the group, so a CVE id works for a GHSA record. `MAL-` groups cannot be ignored: there is no safe reason to install known malware, and a wrongly flagged package can still pass with the label, which records a person.

### D9: Label and timeline

- The current label list decides **whether** the override applies. The timeline supplies **who**. An override nobody can be named for is not auditable, so it does not apply.
- GitHub does not document event order, so the code reads every page and compares `created_at` and `id`. More than 10 pages (1 000 events) is treated as unverified, not as "use what we have".
- The label applies to the PR, not a commit. It stays in force after new pushes, as in SPEC §6. Recorded as a threat-model item for M6.
- Anyone with triage access can apply it, including a PR author with that access. GitHub's permissions decide who that is; depgate records it.
- `GITHUB_API_URL` other than `https://api.github.com` (GitHub Enterprise Server) is unsupported in v0.1: the allowlist is static and published. Blocks stay.

### D10: `allow-packages`

SPEC §7 shows the key without defining it. It matches `allow-scopes` (skips `typosquat`, `low-adoption`) and silences `private-source`. It is not a general bypass.

Trade-off: a PR that moves an allow-listed package to a different registry gets no `private-source` warning. OSV and the other checks still run. Recorded for the M6 threat model.

### D11: Authenticated requests

`getGitHubJson(path, token, schema)` builds the URL itself from a fixed origin; callers pass only a path. The shared redirect loop keeps headers on 307/308, which is safe for the current header set but would leak a token, so this method refuses all redirects. `Authorization` is added for this method only. Path segments come from a validated `owner/repo` (no `.` or `..` segments, learning L-m3-trust-checks-1) and a positive integer.

Debug lines show method, host, path and status, as today; headers are never logged.

### D12: Findings do not fail the check in `warn` mode

Documented rollout path in SPEC §2. The `decision` output still says `block`, so a workflow can act on it.

## Decision table

| Input | Severity | Under `fail-closed` | Dev or no-baseline | Ignorable |
| --- | --- | --- | --- | --- |
| `kev`, `cvss`, `epss` | block | block | warn | yes |
| `vulnerability` | warn | warn | warn | yes |
| `malicious`, `not-found` (added) | block | block | block | no |
| `not-found` (changed) and other flagged checks | warn | warn | warn | no |
| `private-source` | warn | warn | warn | no |
| `unverified`, and degraded per M4-AC4.2 | warn | block | n/a | no |
| other degraded source diagnostics | warn | warn | n/a | no |
| base-side diagnostics, expired ignore, invalid PR config, unverified override | warn | warn | n/a | no |

The label turns every block in this table into a warning.

## Security considerations

| Threat | Mitigation |
| --- | --- |
| PR edits its policy | Base tip only; PR copy is validated and reported, never applied |
| Branch from an old commit with a loose policy | D1 |
| PR marks a package as `development` to dodge a block | Vulnerabilities only; `malicious` and `not-found` still block; scope `unknown` is not downgraded |
| PR points a name at a custom registry | `private-source` warning |
| Fake label in the event payload, or label since removed | API only, plus the `unlabeled` check |
| Token leak | One host, no redirects, never logged |
| Hostile YAML | `parseYamlSafe`, 64 KiB cap |
| Workflow-command injection through config or login strings | `sanitizeForLog`, fixed prefix |

### Dependency Decisions

No new dependencies. `yaml` and `zod` are already present. Octokit was considered and rejected: two GET endpoints do not justify it, and it would bypass the egress allowlist.

## Testing strategy

Table-driven unit tests for `decide` and the config schema, written first. Integration tests use `run()` with `TempRepo`, the fake fetch and recorded fixtures. GitHub responses start as synthetic bodies built from the documented schema, and are replaced by Task 2's recordings.

## Risks

- **Permission for the labels and timeline endpoints is not documented on the pages read.** Task 2 probes it with the README's `permissions` block. If it does not work, stop and revise the spec.
- **Warning volume** for teams with many private packages. `allow-scopes` and `allow-packages` are the answer; README shows them next to the rule.
