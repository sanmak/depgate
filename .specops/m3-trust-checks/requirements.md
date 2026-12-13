# Feature: M3 — Trust checks

Source: SPEC.md §5 (all nine checks), §4 (npm registry, npm downloads and PyPI rows), §9 (egress allowlist, cache integrity, no dynamic code), §11 (`src/sources/registry`, `src/trust`, `data/`, `scripts/update-popular.ts`, 85 % coverage), §14 (M3), and the **data side** of the §15 criterion "Adding a nonexistent package is blocked with a did-you-mean suggestion when one exists" (M3 produces the `not-found` finding and the suggestion; M4 blocks, M5 renders). If this file and SPEC.md disagree, SPEC.md wins. This spec proposes five SPEC.md edits, all applied in **Task 1** before any code. Approving the spec approves them:

1. §4 npm row: add `GET https://registry.npmjs.org/{name}/{version}` (per-version manifest, used when the packument is over the size cap and to confirm a missing version). State that the abbreviated packument is not used because it has no `time` or `scripts` (D1).
2. §4 PyPI row: add `GET https://pypi.org/pypi/{name}/{version}/json` and `GET https://pypi.org/integrity/{name}/{version}/{filename}/provenance` (PEP 740), and note that the `releases` key is deprecated by PyPI (D3, D4).
3. §5 rows: `typosquat` — the distance limit is 1 when the shorter name has at most 4 characters, a candidate that is itself on the popular list is never a typosquat, and the "< 1 % of its weekly downloads" condition applies to npm only, because §4 has no PyPI download source (D8). `provenance-regression` — "warn (npm; PyPI where `pypi.org` exposes PEP 740)" (D4).
4. §11 layout: `src/sources/registry/{npm,pypi,schemas}.ts`, `src/trust/{index,notFound,malicious,typosquat,distance,popular,age,freshVersion,provenance,installScripts,adoption,deprecated,log}.ts`; `src/trust/` added to the coverage list (already in §11) and to `vitest.config.ts`.
5. §4: a note that the popular-list sources (`hugovk.dev`, the npm list source) are contacted only by the maintainer-run `npm run update-popular`, never by the action (D9).

Initiative: `depgate-v0.1`, wave 3. Revision 3 (iteration 1 failed 6/6/6/7; iteration 2 scored 7/7/7/6; findings of both folded in). Revision 3b (2026-12-13, maintainer-approved): npm popular-list downloads are estimated from ecosyste.ms monthly counts instead of being refetched from `api.npmjs.org` (AC6.6, AC6.8, SPEC edit 5).

Criterion ids carry an `M3-` prefix (`M3-AC1.1`), because M1 uses `AC1.1`… and M2 uses `M2-AC1.1`… in test titles.

## Overview

M1 lists the packages a PR adds or changes. M2 adds vulnerability data, including OSV `MAL-` records. M3 adds the nine §5 trust checks, which need no CVE:

| Check | Applies to | Needs |
| --- | --- | --- |
| `not-found` | added | registry: package (or version) does not exist |
| `malicious` | added + changed | the M2 report (`MAL-` advisory groups); no new request |
| `typosquat` | added | the bundled top-5k list; npm also weekly downloads |
| `new-package` | added | registry: first publish time |
| `fresh-version` | added + changed | registry: publish time of the resolved version |
| `provenance-regression` | changed | registry: attestation on the previous and new version |
| `install-scripts` | added + changed (npm) | registry: `scripts` of the resolved and previous version |
| `low-adoption` | added (npm) | npm weekly downloads |
| `deprecated` | added + changed (npm) | registry: `deprecated` of the resolved version |

Every change gets a typed result for **every** check: `flagged`, `passed`, `unknown` (with a cause), `skipped` (with a reason) or `not-applicable`. The decision stays `allow`: M4 turns flagged and unknown results into block/warn/allow. M3 adds no config, no blocking and no comment.

The critical safety property: **only a clean 404 from the registry produces `not-found`**, because `not-found` blocks in M4. A 5xx, 429, timeout, refused redirect, size cap, schema failure, cache entry or anything else unexpected becomes `unknown`.

Out of M3: configuration (`trust.allow-scopes`, thresholds) and decisions (M4); rendering (M5); a persistent cache (M6).

## Verified facts this spec relies on (2026-12-12)

From the current npm and PyPI docs and live GETs through a web fetch. Task 2 adds a maintainer-run probe for the facts a web fetch could not show (404 bodies, content types, redirects, abbreviated metadata, ecosyste.ms paging). Details and links: design.md → "Verified endpoints".

- **npm full packument** `GET registry.npmjs.org/{name}`: `time` maps `created`, `modified` and each version to an ISO timestamp; `versions[v]` carries `scripts`, `deprecated` (a string) and `dist`. `dist.attestations` is `{url, provenance: {predicateType}}` when present (seen on `sigstore@5.0.2`, absent on `left-pad@1.3.0`).
- **npm abbreviated packument** (`Accept: application/vnd.npm.install-v1+json`): top level `name`, `modified`, `dist-tags`, `versions`; per version it has `deprecated`, `hasInstallScript` and `dist`, but **no `time` and no `scripts`**. The docs contradict themselves on `hasInstallScript` and do not document `dist.attestations`. Not used (D1).
- **npm per-version manifest** `GET registry.npmjs.org/{name}/{version}`: one version object with `scripts`, `deprecated` and `dist.attestations`, no `time`.
- **npm unknown package:** HTTP 404 (body and content type to be recorded in Task 2).
- **npm downloads** `GET api.npmjs.org/downloads/point/last-week/{name}`: `{downloads, start, end, package}`; scoped names work unencoded on the point endpoint (`@sigstore/core` returned 200); bulk queries take at most 128 names and no scoped names. An unknown package returns 404.
- **PyPI project** `GET pypi.org/pypi/{name}/json`: `info`, `releases` (version → list of files, possibly empty), `urls`, `vulnerabilities`. Each file has `upload_time_iso_8601`, `filename` and `yanked`. PyPI marks `releases` as deprecated in favour of the Index API but still serves it. An unknown project returns 404.
- **PyPI release** `GET pypi.org/pypi/{name}/{version}/json`: that release's `urls` only.
- **PyPI PEP 740** `GET pypi.org/integrity/{project}/{version}/{filename}/provenance`: 200 with `attestation_bundles` when provenance exists; **404 "file has no provenance"**; 403 when temporarily disabled; 406 for a bad `Accept`. The JSON API and the Simple JSON API carry no provenance field.
- **Top PyPI list** (`hugovk.dev/top-pypi-packages/top-pypi-packages.min.json`): `{last_update, source, meta, rows: [{download_count, project}]}`, 15 000 projects, monthly.
- **Top npm list:** no official source. `packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads` returns npm packages ordered by downloads; paging, rate limits and data licence are unverified (Task 2).

## Glossary

- **Change key:** M2's `lockfile \0 name \0 version`.
- **Registry lookup:** the requests for one distinct `(ecosystem, name)` to the public registry, shared by every change with that name.
- **Clean 404:** a response that is the **first and only hop** (no redirect followed), from an allowlisted registry host, with status 404, a `Content-Type` of `application/json`, a body of at most 4 KiB read in full, and a body that parses to exactly the endpoint's not-found signature (design D5: a JSON object with one fixed key and one fixed string value, confirmed from the Task 2 recordings). Anything else with a 404 status is cause `http-404` and `unknown`. **Safe default:** an endpoint without a confirmed signature never yields a clean 404.
- **Public-registry change:** `origin === 'registry'` and `registry === null` (M1). Every other change is **not looked up** (D7).
- **Popular list:** the bundled top-5 000 names for an ecosystem with download counts, in `data/popular-{npm,pypi}.json`.
- **Distance:** optimal-string-alignment Damerau–Levenshtein distance (insert, delete, substitute, swap adjacent) between normalised names.
- **Lookup name:** npm: the name exactly as M1 reports it (npm names are case-sensitive for legacy packages such as `JSONStream`); PyPI: PEP 503 (`normalisePypiName`). Used in URLs, dedupe and cache identities.
- **Normalised name:** npm: lowercase; PyPI: PEP 503. Used only for distance and popular-list membership.
- **Trust status:** `flagged` (the rule matched), `passed` (data obtained, rule did not match), `unknown` (data needed for the rule is missing; carries a cause), `skipped` (deliberately not evaluated; carries a reason), `not-applicable` (the rule does not apply to this change kind or ecosystem).

## Source diagnostic catalogue (additions)

M3 reuses M2's `SourceDiagnostic` shape and its constructor, which enforces each row's allowed causes. Request causes are M2's list (`network`, `timeout`, `http-<n>`, `too-large`, `invalid-json`, `schema`, `content-type`, `redirect-refused`, `not-https`, `host-refused`, `circuit-open`, `deadline`, `internal`).

| Code | Impact | Source | Allowed causes | Subjects | Trigger |
| --- | --- | --- | --- | --- | --- |
| `npm-unavailable` | unverified | npm | request causes | change keys | the packument request failed (including an unclean 404), or the packument's `name` differs from the requested name (`schema`) |
| `npm-version-unavailable` | degraded | npm | request causes | change keys | a per-version manifest request failed, or a needed version object failed its schema |
| `npm-downloads-unavailable` | degraded | npm | request causes | change keys | the downloads request failed, including any 404 |
| `pypi-unavailable` | unverified | pypi | request causes | change keys | the project request failed, or `info.name` does not normalise to the requested name |
| `pypi-version-unavailable` | degraded | pypi | request causes | change keys | the release request failed |
| `pypi-provenance-unavailable` | degraded | pypi | request causes, `limit` | change keys | an integrity request failed with anything but a clean 404, or a version has more than 20 files (`limit`) |
| `too-many-registry-lookups` | unverified | registry | `limit` | change keys | more than 2 000 distinct registry lookups; the rest are not looked up |
| `not-looked-up` | unverified | registry | `private-source` | change keys | changes from a custom registry, git or URL; registry checks are `unknown` |
| `publish-time-invalid` | degraded | registry | `clock-skew`, `schema` | change keys | a publish time is missing, unparseable, or more than 5 minutes in the future |
| `popular-list-invalid` | degraded | popular | `schema` | `[]` | a bundled popular list failed validation; `typosquat` and suggestions are `unknown` for that ecosystem |

New `SourceId`s: `npm`, `pypi`, `registry`, `popular`. New `SourceCause`s: `private-source`, `clock-skew`, `osv-unknown` (M2 status `unknown`, used only on `malicious`). `cache-rejected` (M2) also covers the new cache sources.

## User Stories

### Story 1: Registry requests through the M2 client, with a safe not-found (SPEC §4, §9)

**As a** maintainer whose PRs depgate may block
**I want** `not-found` to come only from a registry that clearly said "no such package"
**So that** an outage, rate limit or hostile network never blocks a legitimate dependency

**Acceptance Criteria (EARS):**

- M3-AC1.1 THE SYSTEM SHALL add exactly `registry.npmjs.org`, `api.npmjs.org` and `pypi.org` to `ALLOWED_HOSTS`, and make every M3 request through the M2 HTTP client (HTTPS, allowlist, manual redirects re-checked, 10 s per attempt, 20 MiB decoded cap, 2 retries, 8 concurrent, circuit breaker, fixed headers, strict JSON and zod). No new network call site SHALL exist under `src/` (the M2 lint bans still pass). The maintainer-only `scripts/update-popular.ts` is outside the action and outside the bundle.
- M3-AC1.2 THE SYSTEM SHALL send to the registries only the package name and, where the endpoint needs it, the version and a file name taken from the registry's own response, all path-encoded. It SHALL send no query string, credentials, token, or repository, workflow, user or path data. The test fake asserts this on every request.
- M3-AC1.3 WHEN a packument (npm) or project (PyPI) request returns a clean 404, THE SYSTEM SHALL mark the registry lookup `not-found`. Tests SHALL show that the recorded 404 body yields `notFound`, and that each of these yields `http-404` instead: the same body with an extra key, a different value, a non-JSON content type, an HTML page, an empty body, a body over 4 KiB, and a 404 after an allowlisted redirect.
- M3-AC1.4 IF a registry request fails with a 5xx, 408, 429 (after retries), any other 4xx, a timeout, a network error, a refused redirect, a 404 reached after a redirect, a 404 whose body does not match the recorded signature, a body over the size cap, a non-JSON content type, invalid JSON, a schema failure, an open circuit or the deadline, THEN THE SYSTEM SHALL mark the lookup `unknown` with that cause, emit the matching `*-unavailable` diagnostic, and SHALL NOT produce `not-found`. One test per listed failure SHALL assert `not-found` is absent.
- M3-AC1.5 THE SYSTEM SHALL NOT cache a 404 or any not-found result, and SHALL NOT derive `not-found` from a cache entry. A cache store that holds a well-formed entry claiming not-found SHALL NOT produce `not-found` (poisoned-cache test).
- M3-AC1.6 THE SYSTEM SHALL cache registry data in the M2 memory cache with a 24 h TTL per source (`npm`, `npmv`, `npmdl`, `pypi`, `pypiv`, `pypiprov`), keyed per source, UTC date and the SHA-256 of the request identity, and SHALL revalidate every cache hit with the same schema used for live data. A hit that fails validation (cause `schema`), is stale or future-dated (cause `stale`, as in M2) or carries another key (`key-mismatch`) SHALL be dropped, refetched and reported as `cache-rejected`. A needed version absent from a cached projection SHALL always trigger the live confirmation request of M3-AC2.3/M3-AC3.4; absence in the cache SHALL never by itself yield `not-found`.
- M3-AC1.7 THE SYSTEM SHALL make at most one registry lookup per distinct `(ecosystem, lookup name)` per run, however many changes or lockfiles share it, fetching the union of the versions those changes need. npm names SHALL be sent with their case preserved (a test with `JSONStream` asserts the URL path).
- M3-AC1.8 IF more than 2 000 distinct registry lookups are needed, THEN THE SYSTEM SHALL look up the first 2 000 in M1 change order, mark the registry checks of the rest `unknown` (cause `limit`), and emit one `too-many-registry-lookups`.
- M3-AC1.9 THE SYSTEM SHALL bound all M3 requests by a 120 s run deadline on its own client, after which pending requests fail with cause `deadline` and their checks are `unknown`.
- M3-AC1.10 WHEN no change needs a registry lookup or downloads, THE SYSTEM SHALL make no M3 network request.

### Story 2: npm registry data (SPEC §4 npm rows)

**As a** reviewer of npm dependencies
**I want** depgate to read existence, publish times, scripts, attestations, deprecation and downloads from npm
**So that** the npm-specific checks have real data

**Acceptance Criteria (EARS):**

- M3-AC2.1 THE SYSTEM SHALL fetch the full packument `GET https://registry.npmjs.org/{name}` with `Accept: application/json`, where a scoped name `@scope/pkg` is sent as `@scope%2fpkg`. It SHALL validate the top level (`name` equal to the requested name, `time` a record, `versions` a record, both optional) and validate only the version objects it needs (the resolved and previous versions) with the version schema.
- M3-AC2.2 IF the packument fails with cause `too-large`, THEN THE SYSTEM SHALL treat the package as existing (a body over 20 MiB is not a not-found answer), fetch `GET https://registry.npmjs.org/{name}/{version}` for each needed version and use it for `scripts`, `deprecated` and `dist.attestations`. `new-package` and `fresh-version` SHALL be `unknown` (cause `too-large`). The package-level status SHALL never be `not-found` on this path; IF a needed version's manifest returns a clean 404, THEN the status SHALL be `not-found` with level `version` (as M3-AC2.3).
- M3-AC2.3 WHEN the packument was obtained but the resolved version is absent from `versions` (including an unpublished package, whose `time.unpublished` is set), THE SYSTEM SHALL request `GET https://registry.npmjs.org/{name}/{version}`. IF that returns a clean 404, THEN the change's registry status SHALL be `not-found` with level `version`; otherwise it SHALL be `unknown` with that request's cause.
- M3-AC2.4 THE SYSTEM SHALL read a version's publish time from `time[version]` and the package's first publish time from `time.created`. A value that is missing or not an ISO 8601 timestamp SHALL make the dependent check `unknown` (cause `schema`) and emit `publish-time-invalid`.
- M3-AC2.5 THE SYSTEM SHALL fetch `GET https://api.npmjs.org/downloads/point/last-week/{name}` (scoped names unencoded, as the API accepts) only for added npm public-registry changes not covered by an allowed scope, and validate `{downloads: non-negative integer, package: equal to the requested name, start, end}`. Any failure, including any 404, SHALL make `low-adoption` `unknown` and the typosquat download condition unknown, and SHALL emit `npm-downloads-unavailable`. A downloads failure SHALL never affect `not-found`.
- M3-AC2.6 THE SYSTEM SHALL bound every string it keeps from npm: `deprecated` and each script command at 1 000 characters (longer values truncated with `…`), timestamps at 64 characters, and SHALL reject a needed version object whose `scripts` or `deprecated` has the wrong type (`npm-version-unavailable`, cause `schema`).
- M3-AC2.7 THE SYSTEM SHALL path-encode versions and unscoped names with `encodeURIComponent` (a version `1.0.0+build` is sent as `1.0.0%2Bbuild`). A scoped name `@scope/pkg` SHALL be sent as `@scope%2fpkg` on the registry (`@` literal, lowercase `%2f`, as the npm CLI does; confirmed by the Task 2 probe) and as `@scope/pkg` on the downloads API (verified 200). Tests SHALL assert these exact paths.

### Story 3: PyPI data (SPEC §4 PyPI row)

**As a** reviewer of Python dependencies
**I want** depgate to read existence, upload times and PEP 740 provenance from PyPI
**So that** the PyPI checks have real data

**Acceptance Criteria (EARS):**

- M3-AC3.1 THE SYSTEM SHALL fetch `GET https://pypi.org/pypi/{normalised name}/json` and validate `info.name` (which SHALL normalise to the requested name), `releases` (optional: version → array of files) and each needed file's `filename`, `upload_time_iso_8601` and `yanked`.
- M3-AC3.2 THE SYSTEM SHALL take the project's first publish time as the earliest `upload_time_iso_8601` across all files in `releases`, and a version's publish time as the earliest across that version's files. Versions with no files SHALL be ignored for first publish.
- M3-AC3.3 IF `releases` is absent from the response, THEN THE SYSTEM SHALL fetch `GET https://pypi.org/pypi/{name}/{version}/json` for the resolved version and use its `urls` for `fresh-version`; `new-package` SHALL be `unknown` (cause `schema`).
- M3-AC3.4 WHEN the project exists but the resolved version is absent from `releases`, THE SYSTEM SHALL request `GET https://pypi.org/pypi/{name}/{version}/json`. IF that returns a clean 404, THEN the registry status SHALL be `not-found` with level `version`; otherwise `unknown` with that cause. Version matching SHALL compare PEP 440-normalised versions (M2 `versions/pep440.ts`). A version present in `releases` with an empty file list SHALL be `found`, with `fresh-version` and `provenance-regression` `unknown` (cause `schema`).
- M3-AC3.5 WHERE a PyPI change is `changed` with a different previous version, THE SYSTEM SHALL check PEP 740 provenance with `GET https://pypi.org/integrity/{name}/{version}/{filename}/provenance` for file names from the project response. For each version it SHALL request the files in order and stop at the first 200 (has provenance); a version has no provenance only if every file returns a clean 404 (rev 3c: one wording for both versions, since a single attested file already rules out a regression). A version with more than 20 files, a file name that fails `^[A-Za-z0-9][A-Za-z0-9._+!-]{0,254}$`, any non-200/non-clean-404 response (including 403), or a missing file list SHALL make `provenance-regression` `unknown` and emit `pypi-provenance-unavailable`. THE SYSTEM SHALL make at most 200 integrity requests per run; changes beyond that are `unknown` (cause `limit`).
- M3-AC3.6 THE SYSTEM SHALL NOT evaluate `install-scripts`, `low-adoption` or `deprecated` for PyPI (status `not-applicable`), per SPEC §5.

### Story 4: Packages from private registries, git and URLs (D7)

**As an** organisation with private packages
**I want** depgate never to send their names to the public registries
**So that** internal package names stay internal, and the skip is visible rather than silent

**Acceptance Criteria (EARS):**

- M3-AC4.1 IF a change is not a public-registry change (origin `git` or `url`, or a non-null `registry`), THEN THE SYSTEM SHALL make no request to `registry.npmjs.org`, `api.npmjs.org` or `pypi.org` for it, and a test SHALL assert that the fake fetch saw none of these names.
- M3-AC4.2 FOR such a change, THE SYSTEM SHALL set its registry status to `not-looked-up`, set every registry-based check (`not-found`, `new-package`, `fresh-version`, `provenance-regression`, `install-scripts`, `low-adoption`, `deprecated`) that applies to it to `unknown` with cause `private-source`, and emit one `not-looked-up` diagnostic listing the changes. It SHALL never report such a change as `passed` for a registry check.
- M3-AC4.3 FOR such a change, THE SYSTEM SHALL still evaluate `malicious` (from M2, which queries OSV for every origin) and the name-only part of `typosquat` (local, no request), so a private package named like a popular public one (dependency confusion) is still flagged.
- M3-AC4.4 IF a change's name is in the same ecosystem's public registry but the change is from a private source, THEN THE SYSTEM SHALL NOT look it up publicly even when another change with the same name is a public-registry change; the public lookup SHALL serve only the public-registry changes.

### Story 5: The nine checks (SPEC §5)

**As a** reviewer
**I want** each §5 rule evaluated with its default threshold and its evidence
**So that** M4 can block or warn and M5 can explain why

**Acceptance Criteria (EARS):**

- M3-AC5.1 `not-found`: WHEN a change is `added` and its registry status is `not-found`, THE SYSTEM SHALL flag `not-found` with level `package` or `version` and with suggestions (M3-AC6.5). For a `changed` change THE SYSTEM SHALL report `not-found` as `not-applicable`, but a version-level not-found on a changed change SHALL still be recorded as the change's registry status for M4.
- M3-AC5.2 `malicious`: WHEN the change's M2 entry has any advisory group with `malicious: true`, THE SYSTEM SHALL flag `malicious` with those groups' primary ids. WHEN no group is malicious and the M2 status is `unknown`, the result SHALL be `unknown` (cause `osv-unknown`); otherwise `passed`. A missing M2 entry SHALL be `unknown` (cause `internal`). THE SYSTEM SHALL make no OSV request in M3, and SHALL match M2 entries to changes by object identity or change key, never by name alone.
- M3-AC5.3 `typosquat`: see Story 6.
- M3-AC5.4 `new-package`: WHEN a change is `added` and the first publish time is less than `newPackageDays` (default 30) days before now, THE SYSTEM SHALL flag it with the first publish time and age in whole days.
- M3-AC5.5 `fresh-version`: WHEN the resolved version's publish time is less than `freshVersionDays` (default 3) days before now, for an added or changed change, THE SYSTEM SHALL flag it with the publish time and age in whole hours. A publish time up to 5 minutes in the future SHALL count as age 0 (flagged). A PyPI release with no files SHALL be `unknown` (cause `schema`).
- M3-AC5.6 IF a publish time is more than 5 minutes after now, THEN THE SYSTEM SHALL make the check `unknown` (cause `clock-skew`) and emit `publish-time-invalid`. Time SHALL come from an injectable clock; tests SHALL use a fixed clock and cover the boundaries (exactly 30 days and exactly 3 days are not flagged; one millisecond less is flagged).
- M3-AC5.7 `provenance-regression` (npm): WHEN a change is `changed` to a different version and the previous version's `dist.attestations.provenance` is present and the new version's is absent, THE SYSTEM SHALL flag it with the previous version. IF the previous version had none, THEN `passed`. IF either version's data is unavailable, THEN `unknown`. A same-version source swap SHALL be `not-applicable`.
- M3-AC5.8 `provenance-regression` (PyPI): as M3-AC5.7, with "has provenance" from M3-AC3.5.
- M3-AC5.9 `install-scripts` (npm): WHEN the resolved version's `scripts` has a non-empty string for any of `preinstall`, `install` or `postinstall`, THE SYSTEM SHALL flag it with those script names and commands. For a `changed` change it SHALL set `introduced: true` if the previous version had none of the three, `false` if it had any, and `null` if the previous version's data is unavailable. Other script names (for example `prepare`, `test`) SHALL NOT flag.
- M3-AC5.10 `low-adoption` (npm): WHEN a change is `added` and weekly downloads are below `lowAdoptionWeekly` (default 100), THE SYSTEM SHALL flag it with the count.
- M3-AC5.11 `deprecated` (npm): WHEN the resolved version's `deprecated` is a non-empty string, THE SYSTEM SHALL flag it with the message (raw, at most 1 000 characters). An empty string (npm's "un-deprecate") SHALL be `passed`.
- M3-AC5.12 WHEN the package is `not-found` at level `package`, THE SYSTEM SHALL mark `typosquat` and the other registry-based checks `skipped` (reason `not-found`), not `passed`; the near-miss information travels as `not-found` suggestions instead, so one name never carries both findings. `malicious` SHALL still be evaluated (malicious packages are often removed from the registry, so `malicious` and `not-found` can both be flagged). At level `version`, `typosquat` and `low-adoption` are evaluated normally and the version-based checks are `skipped` (reason `not-found`).
- M3-AC5.13 THE SYSTEM SHALL take the thresholds (`newPackageDays`, `freshVersionDays`, `lowAdoptionWeekly`) and the allowed npm scopes as a typed options parameter with SPEC §5/§7 defaults and an empty scope list, so M4 can pass config without changing M3.
- M3-AC5.14 WHERE a change's npm scope (for `@scope/name`, compared case-insensitively) is in the allowed scopes, THE SYSTEM SHALL mark `typosquat` and `low-adoption` `skipped` (reason `allow-scope`) and SHALL NOT request its downloads. Scope entries SHALL be validated as `@` plus a valid npm scope; an invalid entry SHALL throw an options error (a programming error until M4 validates config).

### Story 6: Typosquats, popular lists and "did you mean" (SPEC §5, §15)

**As a** reviewer of an agent-written PR
**I want** near-miss names of popular packages flagged, and a suggestion for names that don't exist
**So that** a typo or a hallucinated name is caught with the likely intended package

**Acceptance Criteria (EARS):**

- M3-AC6.1 THE SYSTEM SHALL ship `data/popular-npm.json` and `data/popular-pypi.json`, each `{schema: 1, ecosystem, source, retrieved, period, packages: [{name, downloads}]}` with between 1 000 and 5 000 unique, normalised, valid names sorted by downloads (descending). It SHALL load them by static import (bundled into `dist/index.js`, no file read at run time, no computed import) and validate them with zod once per run.
- M3-AC6.2 IF a popular list fails validation, THEN THE SYSTEM SHALL mark `typosquat` `unknown` (cause `schema`) and give no suggestions for that ecosystem, and emit `popular-list-invalid`; the other checks SHALL be unaffected.
- M3-AC6.3 THE SYSTEM SHALL compute distance with a built-in optimal-string-alignment Damerau–Levenshtein function (no dependency) on normalised names, with a limit of 2, or 1 when the shorter of the two names has at most 4 characters. It SHALL skip pairs whose length difference exceeds the limit, and it SHALL stop early once a row exceeds the limit.
- M3-AC6.4 `typosquat`: WHEN an `added` change's normalised name is not itself on the popular list and is within the limit of one or more popular names, THE SYSTEM SHALL flag `typosquat` with up to 3 targets (name, distance, downloads), ordered by distance, then downloads descending, then name. For npm, a popular name counts as a target only if `candidateDownloads × 100 < targetDownloads` (integers; exactly 1 % is not a target; a candidate with 0 downloads makes every name with downloads > 0 a target), and the check flags only if at least one target remains; IF the candidate's downloads are unknown, THEN every name within the limit counts, with `candidateDownloads: null`. For PyPI no download condition applies (D8). Exact matches after normalisation are never typosquats.
- M3-AC6.5 WHEN a change is flagged `not-found` at level `package`, THE SYSTEM SHALL attach up to 3 suggestions: the popular names within the limit, in the M3-AC6.4 order. With no name within the limit, the suggestion list SHALL be empty (M5 then renders "remove — package does not exist"). A fixture `reqeusts` (PyPI) SHALL suggest `requests`.
- M3-AC6.6 THE SYSTEM SHALL provide `npm run update-popular` (`scripts/update-popular.ts`, run by a maintainer, never by the action or CI). It SHALL fetch the PyPI list from `hugovk.dev`, take the top 5 000 by download count, and normalise names. For npm it SHALL take the top packages by downloads from the source chosen in Task 2 (ecosyste.ms), skip rows without a count, refuse counts for any period other than `last-month`, and convert each monthly count to a weekly estimate (`round(monthly × 7 / 30)`). It SHALL validate the output with the same zod schema as the loader, write the two files deterministically (sorted, 2-space JSON, trailing newline), and print each file's SHA-256 for DECISIONS.md. Its transform SHALL be an exported function with an injected `fetch`, tested offline on small recorded samples (normalisation, de-duplication, top-N cut, sorting, schema failure aborts without writing).
- M3-AC6.7 THE SYSTEM SHALL record each list's source URL, retrieval date, period and file SHA-256 in DECISIONS.md, and a test SHALL fail when a data file's SHA-256 differs from the recorded value, so every list change is visible in review (CODEOWNERS covers `data/`).
- M3-AC6.8 The maintainer-time hosts of `update-popular` (`hugovk.dev`, the npm list source) SHALL NOT be added to `ALLOWED_HOSTS` unless the action itself contacts them, and README SHALL say they are contacted only when a maintainer refreshes the lists.
- M3-AC6.9 Checking 1 000 random candidate names against a 5 000-name list SHALL finish in under 10 s in the test suite (a deliberately generous bound, ≈ 10 ms per candidate, to stay stable on shared CI runners).

### Story 7: Report, logging and orchestration (SPEC §11, §14 M3)

**As** the M4 policy engine
**I want** one typed trust result per change, next to the M2 report
**So that** M4 can decide without re-deriving anything

**Acceptance Criteria (EARS):**

- M3-AC7.1 THE SYSTEM SHALL return a `TrustReport` with one `ChangeTrust` per input change, in input order, each holding the change, its registry status (`found`, `not-found`, `unknown`, `not-looked-up`) and exactly nine `TrustCheck` entries in the §5 order, plus the run's diagnostics and the popular lists' `retrieved` dates.
- M3-AC7.2 THE SYSTEM SHALL give every check a status and, for `flagged`, typed evidence (design → Types); `unknown` SHALL carry a cause and `skipped` a reason. Applicability SHALL follow the Overview table: checks for `added` only are `not-applicable` on `changed` changes, and npm-only checks are `not-applicable` on PyPI.
- M3-AC7.3 `main.ts` SHALL run `lookupVulnerabilities` and `fetchRegistryFacts` concurrently (`Promise.all`), then call `evaluateTrust` with the M2 report and the facts, and log the result. Both M3 functions SHALL catch internally and never reject. The decision, outputs and summary SHALL stay `allow`, 0, 0 and the M2 text.
- M3-AC7.4 THE SYSTEM SHALL log a group `depgate: trust checks` with one count line (changes, flagged per rule, unknown, not looked up, diagnostics), one line per flagged check in the form `<rule> <name>@<version> in <lockfile>: <evidence>`, and one line per diagnostic. Evidence formats: `not-found` `package|version, did you mean a, b` or `no suggestion`; `malicious` ids; `typosquat` `like a (distance 1), …; N weekly downloads|downloads unknown`; `new-package` `first published <ISO>, N days ago`; `fresh-version` `published <ISO>, N hours ago`; `provenance-regression` `<previous> had provenance`; `install-scripts` script names and `newly added|already present|previous unknown`; `low-adoption` `N weekly downloads`; `deprecated` `deprecated`. Check lines SHALL be capped at 500, followed by `… N more trust finding(s) not shown` when truncated. Every line SHALL start with `depgate: ` and pass PR or registry strings through `sanitizeForLog`. It SHALL NOT log script commands or deprecation messages.
- M3-AC7.5 IF M3 throws unexpectedly, THEN THE SYSTEM SHALL catch it, mark every applicable check `unknown` (cause `internal`), emit one `npm-unavailable`/`pypi-unavailable` (cause `internal`) per ecosystem present, and continue the run; it SHALL never produce `not-found` on this path.
- M3-AC7.6 THE SYSTEM SHALL keep each `ChangeTrust.change` as the identical M1 object, so M4 can read `kind`, `origin`, `registry` and `previousSource` (the signals for judging a `not-looked-up` change, D7); a test SHALL assert identity for a not-looked-up change with `previousSource`.

### Story 8: Tests, fixtures and documentation (SPEC §11, §12, steering `docs.md`)

**Acceptance Criteria (EARS):**

- M3-AC8.1 Hostile registry fixtures SHALL cover: a packument over 20 MiB; schema-invalid packument, version, downloads, PyPI and integrity bodies; a packument whose `name` differs from the request; 404 vs 5xx vs 429 vs 403; a redirect off the allowlist and a redirect to an allowlisted host that ends in 404; hostile strings (Markdown, `@mentions`, HTML, bidi overrides, control characters) in names, `deprecated` messages and script commands; prototype keys (`__proto__`, `constructor`) as version and script keys; and a poisoned cache entry.
- M3-AC8.2 Real recorded fixtures under `test/fixtures/sources/<date>/` (recorded by the maintainer with `scripts/record-fixtures.mjs`, SHA-256 in `test/fixtures/SOURCES.md` and checked by the integrity test) SHALL include: an npm 404 name and a PyPI 404 name (bodies and content types), a deprecated npm version, an npm version with an install script, one npm version with and one without `dist.attestations`, a PyPI project, a PyPI release, and one PEP 740 provenance 200 and one 404.
- M3-AC8.3 `vitest.config.ts` SHALL enforce 85 % lines, branches, functions and statements on `src/trust/**`; `src/sources/registry/**` is covered by the existing `src/sources/**` gate.
- M3-AC8.4 `scripts/smoke-dist.mjs` SHALL run the bundled action through an M3 path on the fetch stub (one added npm package that exists, one that is not found, one PyPI package) and fail if any host outside `ALLOWED_HOSTS` is contacted.
- M3-AC8.5 `npm run test:live` SHALL make one live call per new host (`registry.npmjs.org`, `api.npmjs.org`, `pypi.org`) and validate the response with the production schema, plus one live clean 404 from each registry.
- M3-AC8.6 `test/spec-coverage.test.ts` SHALL require every `M3-AC` id in a test title, and M3 SHALL define more than 50 criteria.
- M3-AC8.7 WHEN M3 is complete THE SYSTEM SHALL describe M1, M2 and M3 in the README status line, saying the action still only logs (no blocking, no comment); list the trust checks without "_(Planned for M3.)_"; list `registry.npmjs.org`, `api.npmjs.org` and `pypi.org` with the data sent to each in the egress table; state the private-package rule (names from custom registries, git or URLs are never sent to npm or PyPI, but still reach OSV); state that the popular-list hosts are contacted only by a maintainer; and state that provenance proves where a package was built, not that it is safe. `test/readme-egress.test.ts` SHALL check the host list, the private-package sentence and the provenance caveat.
- M3-AC8.8 `implementation.md` SHALL have a `## Documentation Review` section covering `README.md`, `CLAUDE.md`, `SPEC.md`, `DECISIONS.md` and `docs/`.

## Non-functional requirements

- **Performance:** for 20 added npm packages with a warm cache, M3 adds no requests; cold, M3 runs concurrently with M2 and typically needs 2 requests per added npm package (packument, downloads) and 1 per changed npm package, 8 at a time. Upper bounds per lookup: npm 1 packument + 1 downloads + one version request per needed version (at most 2 per change); PyPI 1 project + 1 release + integrity requests (at most 200 per run). With at most 2 000 lookups and the 120 s deadline, the run is bounded. Distance per M3-AC6.9.
- **Projection size:** a cached projection holds only `created` and the versions this run needs, with strings at most 1 000 characters.
- **Memory:** packuments up to 20 MiB are parsed once and projected; only the projection is cached.
- **Security:** no new dependency; no new network call site; no computed imports; registry text never logged except sanitised names and versions.
- **Fail-safe direction:** every ambiguity resolves to `unknown`, never to `not-found` (which blocks) or `passed` (which hides risk).

## Constraints and assumptions

- SPEC §5 says `provenance-regression` warns "(npm)". M3 also evaluates PyPI where `pypi.org` exposes PEP 740 (the integrity endpoint) because the maintainer asked for it; M4 decides its action.
- The popular-list data are package names and download counts (facts). Sources and licences are recorded in DECISIONS.md by Task 2/7; if a source's terms forbid redistribution, the maintainer picks another source before merge.
- Endpoint facts the web fetch could not show (404 bodies, abbreviated metadata in practice, ecosyste.ms paging) are verified by the maintainer's probe in Task 2 before code that depends on them.
- M3 runs only in the action; it executes nothing from the PR and reads no file from the PR.
