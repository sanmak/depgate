# Evaluation: m2-vuln-data

## Spec Evaluation — Iteration 1 (2026-12-12)

Evaluator: fresh-context sub-agent. Read in full: requirements.md, design.md, tasks.md. Checked against SPEC.md §4, CLAUDE.md, src/types.ts, eslint.config.mjs, vitest.config.ts, test/spec-coverage.test.ts, and the M1 requirements/tests (for AC id collision). Two checks were run locally: M1 AC id overlap with M2 (confirmed), and PEP 440 ordering of `1.0.post1` vs `1.0+local` (from the PEP 440 rules; local labels only break ties between equal public versions).

| Dimension | Score | Pass (>=7) |
| --- | --- | --- |
| Criteria Testability | 6 | No |
| Criteria Completeness | 5 | No |
| Design Coherence | 6 | No |
| Task Coverage | 7 | Yes |

---

### Criteria Testability — Evidence

- Most ACs are EARS with concrete observables: AC1.4 (10 s), AC1.5 (20 MiB decoded), AC1.6 (500 ms x 2^n, 2 retries), AC2.2 (1 000/chunk), AC3.5 (100 CVEs / 2 000 chars), AC4.6 (file name regex, 20 MiB). The 7-day cooldown dates and exact pins are checkable.
- AC5.3 gives explicit ladders. The PEP 440 ladder contains `... < 1.0.post1.dev1 < 1.0.post1 < 1.0+local < 1.1`. Per PEP 440 the public version is compared first, and `1.0.post1 > 1.0`, so `1.0+local < 1.0.post1`. The ladder as written is wrong and a correct implementation would fail the spec's own test.
- AC1.5 / AC7.4 / design D11: "gzip bomb via `node:zlib` `gzipSync` of 64 MiB zeros" served through msw. msw returns an in-process `Response`; undici's content-decoding happens only in the network path. The test body would never be decoded, so the decoded-size cap is not exercised. The claim that "undici decodes gzip/br before the reader" is plausible for real network, but no planned test proves it.
- AC1.4 / D1: the text says "`AbortSignal.timeout`" in the options and a "10 s timer" in step 2. `AbortSignal.timeout` is not driven by vitest fake timers, yet AC7.4 requires "a response slower than 10 s (fake timers)".
- Task 3 step 1: "100 000-deep nesting rejected by `JSON.parse` limits or schema without crash". This is the same either-or that M1's evaluation flagged (V8 `JSON.parse` does not reject deep nesting). The assertion is not binary.
- AC2.10: "using only those entries for CVSS (affected-level first)". It is not stated whether an affected-level severity overrides a record-level one regardless of value, nor how this interacts with AC3.2's `severity[].score`.
- AC3.2 / AC3.3: it is not stated whether an unparseable CVSS_V3 falls through to V4/V2 ("if present" vs "if parseable").
- Diagnostic catalogue: the `cause` enum is defined, but no code-to-cause table exists. `osv-record-mismatch`, `cache-unavailable`, `too-many-*`, `osv-incomplete` have no stated cause, so tests cannot assert on it.
- AC3.5: `epss-incomplete` ("total exceeded the returned rows") does not say which CVEs become `unknown` (the whole batch, or the missing ones).
- AC7.7: the existing `test/spec-coverage.test.ts` greps all test titles for `\bAC1.1\b`. M1 and M2 share the `ACn.m` namespace (M1 has AC1.1, AC2.1, ... and tests such as `it('AC1.1 parses add, modify, ...')` in test/git.test.ts). Extending it to M2 is vacuous for every id that M1 already uses.

### Criteria Testability — Findings

- CT-1 (HIGH 0.90) AC5.3 PEP 440 ladder is wrong: `1.0.post1 < 1.0+local` should be `1.0+local < 1.0.post1` (requirements.md AC5.3). Consequence: Task 6 tests-first fail on a correct implementation, or the implementer bends the comparator. Remediation: fix the ladder, add an explicit case `1.0+abc < 1.0.post1` and `1.0+a < 1.0+b`.
- CT-2 (HIGH 0.85) AC7.7 is vacuous because of the AC id namespace collision with M1 (test/spec-coverage.test.ts regex; M1 titles). Remediation: prefix M2 ids (`M2-AC1.1`) or scope the check to `test/sources/**` plus the named files, and require M2 titles to carry the prefix.
- CT-3 (HIGH 0.80) The gzip-bomb test through msw cannot prove AC1.5's decoded cap (design D11, AC7.4). Remediation: test the counting reader against a `DecompressionStream`-decoded stream, and add a one-time documented check (or a loopback server test, with an injectable allowlist) that undici decodes before the reader.
- CT-4 (MODERATE 0.70) Fake-timer timeout test conflicts with `AbortSignal.timeout` in D1. Remediation: mandate `setTimeout` + `AbortController` using the injectable clock/timers.
- CT-5 (MODERATE 0.65) Missing code-to-cause table; AC3.5 batch-vs-row `unknown` scope; AC3.2 fall-through when V3 is unparseable; affected-level vs record-level severity precedence; Task 3 deep-nesting assertion is either-or.

---

### Criteria Completeness — Evidence

- Cache poisoning (AC4.3): validation is structural (zod schema, key, `storedAt`, TTL). Entry keys are `sha256(public identity)` with a public date, so an attacker who can write into `cache-dir` can craft a schema-valid, correctly keyed entry with `storedAt = now` and an empty vuln-id list. AC4.4's `modified` cross-check protects only cached records, not cached query results.
- D10: `cache-dir` is "resolved against `GITHUB_WORKSPACE`". The workspace holds the PR's checkout, so a relative `cache-dir` points at PR-controlled files. This contradicts CLAUDE.md's rule that PR content is data and base files are read only through `git show`. No AC forbids a cache dir inside the checkout, or states the cache trust boundary.
- AC2.5: ids are validated against `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$` before fetching. What happens to a querybatch id that fails the regex is not specified. If dropped, that is a silent "no vuln" (fail-open) with no diagnostic code for it.
- AC2.5 "discard it with `osv-record-mismatch`" vs AC2.8 "keep the advisory id with `details: null`". It is unclear whether a mismatched record still yields an ids-only group. Likewise for "no `affected[]` entry for the package" in the catalogue.
- AC3.4 / AC3.5 / D5: a group with `details: false` (record fetch failed) has no CVEs, so its `kev` becomes `not-listed` and `epss` `not-scored`. These are positive-looking statuses produced by a failure. Only a `degraded` diagnostic signals the gap.
- AC5.4 `fixAll`: computed from groups even when some groups lack details, when `osv-incomplete` fired for the change, or when a record was dropped. A "lowest version that fixes all" derived from incomplete data is a false assurance.
- AC2.3: on hitting 10 pages, the spec says `osv-incomplete` for that change. It does not say whether the advisories already found are kept (status `unknown` with partial advisories), nor that page results are de-duplicated by id, nor that partial results are never cached (AC4.5 covers only "failure").
- AC2.1 / AC3.6: every package incl. private-registry and git packages is sent to api.osv.dev (name + version). Internal package names leak to a third party. AC3.6 asserts "only triples" but treats this as fine. README (AC7.2) lists "what is sent" but there is no opt-out or note about private names.
- Git/url origins: the version for a git/url dependency may be a placeholder; OSV is queried by name/version only (no commit query), so the result is `checked` with no vulns although nothing was actually verified. No diagnostic or status distinguishes this.
- Aliases are used in the join and stored in `AdvisoryGroup.ids` for later rendering. D2 says "ids by regex" but AC and D2 do not say aliases are constrained; hostile alias strings (bidi, `::set-output`) would flow to M5.
- AC1.3: method/body handling on redirects is unspecified (301/302/303 convert POST to GET in fetch semantics; 307/308 preserve). A 3xx without `Location`, a malformed `Location`, and the 4th-hop cause are not specified. 3xx other than the five listed (300, 304, 305) become plain `http-<status>`.
- Run-level time budget: there is no global deadline. Worst case: 2 000 record fetches / 8 concurrent x (3 attempts x 10 s + backoff) is hours when OSV record endpoint stalls. No circuit breaker after N consecutive failures; no overall M2 deadline mapped to `unverified`.
- AC1.2 is good (exact host, port, credentials, scheme). `Content-Type` requirement (AC1.8) was not verified for KEV and EPSS: the Verified-endpoints table records content type only for querybatch. If CISA serves another type the feed would be permanently `kev-unavailable`.
- Positive: every network failure maps to a diagnostic (AC2.8, AC6.2, AC6.5), caps are present (10 000 / 2 000), withdrawn, MAL, EPSS truncation, and PyPI normalisation are covered.
- ESLint ban list (AC1.1/D9): `globalThis.fetch(...)`, `@actions/http-client`, `node:dns`, and dynamic `import('node:https')` with a literal path are not covered. The existing `ImportExpression` selector only bans `child_process|vm|module`.
- Proxy support: self-hosted runners that require `HTTPS_PROXY` will see Node fetch ignore it, so every lookup fails as `unverified`. [Advisory]

### Criteria Completeness — Findings

- CC-1 (HIGH 0.85) Poisoned cache with schema-valid content is undetectable and `cache-dir` may sit inside the PR checkout (AC4.3, D3, D10). Consequence: a PR can commit `.depgate-cache/osv-<date>-<sha>.json` with an empty vuln list and hide a vulnerable dependency. Remediation: require `cache-dir` outside `GITHUB_WORKSPACE` (reject otherwise, add AC and test), document the trust boundary, and either authenticate entries (HMAC with a per-run secret is useless across runs, so prefer location restriction) or limit the file store to records cross-checked against a fresh querybatch result.
- CC-2 (HIGH 0.80) Failure produces positive statuses: `details:false` groups yield `kev: not-listed` / `epss: not-scored`; `fixAll` computed over incomplete data (AC3.4, AC3.5, AC5.4, D5). Remediation: for groups without details, or whose change has `osv-incomplete`/`osv-record-mismatch`, set `kev`/`epss` to `unknown` and `fixAll` to `null`; add ACs and tests.
- CC-3 (HIGH 0.80) Ids failing the AC2.5 regex have no defined outcome; mismatch handling conflicts with AC2.8 (requirements.md AC2.5, AC2.8). Remediation: specify that such ids are kept as ids-only groups with `osv-record-unavailable` (cause `schema`), never dropped.
- CC-4 (MODERATE 0.75) No overall deadline / circuit breaker; cumulative worst case is hours (AC1.4, AC1.6, AC1.7, AC2.9). Remediation: add a run deadline (for example 120 s) after which remaining work is marked `unverified` (cause `timeout`), and a consecutive-failure breaker; add NFR and AC.
- CC-5 (MODERATE 0.70) Private package names are sent to api.osv.dev (AC2.1, AC3.6). Remediation: document explicitly in README Network access, and consider an input to skip custom-registry/git packages (they would then be `unknown`, never silently `checked`).
- CC-6 (MODERATE 0.70) Git/url-origin changes are reported `checked` though only name/version were queried (AC2.1, M1 cross-spec constraint). Remediation: add a field/diagnostic (for example `verifiedBy: 'name-version'`) or an `info` diagnostic so M4 knows.
- CC-7 (MODERATE 0.65) Pagination gaps: partial-result retention, de-dup, no caching of partial pages (AC2.3, AC4.5). Redirect gaps: method/body preservation, missing `Location`, 4th-hop cause (AC1.3). Alias strings unconstrained (D2, AC3.1).
- CC-8 (MODERATE 0.65) ESLint bans omit `globalThis.fetch`, `@actions/http-client`, `node:dns`, and literal dynamic imports of banned modules (AC1.1, D9). Remediation: add selectors and tests.
- CC-9 (MODERATE 0.60) KEV/EPSS `Content-Type` not verified; add to Task 2/Task 1 verification, and decide whether `application/octet-stream`/`text/plain` for KEV is accepted.
- CC-10 [Advisory] (LOW 0.40) Proxy-only runners.

---

### Design Coherence — Evidence

- Mapping: AC1.x to D1/D9, AC2.x to D4, AC3.1 to D5, AC3.2/3.3 to D6, AC4.x to D3, AC5.x to D7/D8, AC6.x to D10. Every requirement has a design element; D6 and D7 explain their rationale well (lodash numbers, v3 > v4 > v2).
- Dependency Decisions evaluate zod (0 transitive, MIT, 61 days old) and msw (49 transitive, 7 d 9 h at pin, 3.0.10 rejected on cooldown). `@actions/cache` rejection is recorded with reasons.
- msw build-vs-install: the rationale is "a hand-rolled fetch mock would not exercise real `Response` streaming, redirects and headers". But D1 already injects `fetch` into `createHttpClient`; tests can pass a function returning native `Response` objects (streams, 302 with `Location`) with no 49-package dev dependency. The one thing msw cannot do (decode content-encoding) is also the thing the design claims it tests. Cooldown is checked only for msw itself, not its 49 transitive packages.
- msw 3 and its behaviour with `redirect: 'manual'` and streamed/erroring bodies: not verified in the spec. Whether msw's fetch interceptor returns a 3xx untouched under `manual` is assumed.
- Platform claims: Node fetch with `redirect: 'manual'` returns the real 3xx response with a readable `Location` (unlike browsers' opaque redirect): plausible and correct for undici. "Undici decodes gzip/br before the reader" is plausible for real network responses (see CT-3 for the test gap).
- Contradictions: requirements.md header says SPEC edits happen in "Task 1, Task 12"; Task 1's file list has no SPEC.md and Task 12 holds all three. CLAUDE.md says "SPEC.md wins ... fix SPEC.md first", yet the edits land last. D10 "never created outside it unless absolute" is garbled. D1 mentions both `AbortSignal.timeout` and a 10 s timer. AC4.2 key date plus 6 h TTL means entries never survive past UTC midnight, which the design does not state (cross-day restored caches never hit; the NFR/README caching claims should say so).
- `ChangeVulnerabilities.advisories` can coexist with `status: 'unknown'` (incomplete pagination) but the type comment does not define this.
- D6: v4 table lifted from `FIRSTdotorg/cvss-v4-calculator` has unverified licensing; fallback is stated. Reasonable.
- Types: `SourceCause` template literal `http-${number}` is fine. `SourceDiagnostic.subjects` uses NUL-delimited change keys in strings that reach logs; they go through `sanitizeForLog` (AC6.3). OK.

### Design Coherence — Findings

- DC-1 (HIGH 0.80) msw's value is overstated and its main hostile-body claim is untestable with it (design Dependency Decisions, D11). The injectable `fetch` makes a native-`Response` harness sufficient. Remediation: either justify msw by something the injected-fetch harness cannot do, or drop it (49 dev packages, supply-chain surface). If kept, check cooldown on its transitive packages and verify msw `redirect:'manual'` behaviour in Task 1 before relying on it.
- DC-2 (HIGH 0.80) Design D3/D10 puts the file cache where PR content lives and presents validation as sufficient ("cannot be poisoned", requirements Story 4). It cannot; see CC-1. Remediation: restate the claim and add the location restriction to D3/D10.
- DC-3 (MODERATE 0.70) SPEC.md edits are sequenced after implementation (Task 12) and are inconsistently attributed to Task 1. Remediation: move all three SPEC.md edits and DECISIONS.md fix-all rationale to Task 1 (or a new Task 0) so SPEC.md wins from the start.
- DC-4 (MODERATE 0.65) Timer approach contradiction in D1 (CT-4); key date vs TTL consequence undocumented; `status` vs `advisories` semantics for `unknown` undefined.
- DC-5 (MODERATE 0.60) CVSS and fix-all semantics for mixed-version groups: group max across records mixes v3 and v4 scores (AC3.2), while M4 thresholds were set on v3. D6's rationale covers per-record choice only. Remediation: state the group-level rule (prefer v3 across the group before falling back) or justify max.

---

### Task Coverage — Evidence

- Every AC appears in a task: AC1.1 T1; AC1.2-1.10 and the network half of AC7.4 T4; AC2.x and AC4.4 T9; AC3.1, 3.6, 5.5, 6.1, 6.2, 6.5 T11; AC3.2/3.3 T8; AC3.4/3.5 T10; AC4.x T5; AC5.1/5.2/5.4 T7; AC5.3 T6; AC6.3/6.4 T12; AC7.1/7.5 T13; AC7.2/7.6/7.7 T14; AC7.3 T2.
- DAG: 1 to 2 to 3 to {4,5}; 6 and 8 depend on 1; 7 on 6; {9,10} on {4,5}; 11 on {7,8,9,10}; 12 on 11; {13,14} on 12. Acyclic and consistent with the "Execution order" line. Task 9 also needs Task 3 (transitive via 4, fine).
- Tests-first is stated in tasks 1, 3 to 12, 14. Not stated for Task 2 (script) and Task 13 (smoke stub, live suite).
- Task 2 is blocked on maintainer network access and gates Tasks 3 to 14 (Task 3 depends on Task 2). Static hostile and schema work could start before it.
- Task 8 (three CVSS algorithms incl. the v4 macrovector table, licence check, tests) is sized M; Task 4 is L. Task 8 is likely L.
- Task 14 holds the AC7.4 hostile corpus "checklist", but the cache hostile cases live in Task 5 and the advisory-text cases in Task 12; the checklist step needs an explicit mapping.
- AC7.6 coverage gate and AC7.7 land last (Task 14), so earlier tasks cannot see the gate failing; acceptable but weak.
- AC3.3 `severityLabel` fallback is group-level (join, Task 11) but assigned to Task 8.
- No task covers the new mitigations needed for CC-1 to CC-4, CT-1 corrections, or the `@actions/http-client`/`globalThis.fetch` lint additions.

### Task Coverage — Findings

- TC-1 (MODERATE 0.75) SPEC.md edits are in Task 12 only (requirements.md header says Task 1 and 12). Violates "fix SPEC.md first" in CLAUDE.md. Remediation: Task 1 owns all SPEC.md edits.
- TC-2 (MODERATE 0.70) AC7.7 task (Task 14) cannot work as specified because of the id collision (CT-2); needs a prefix migration task touching all M2 AC ids and the spec-coverage test.
- TC-3 (MODERATE 0.60) Task 3 depends on Task 2 (maintainer-run network script) though hostile and synthetic schema tests do not; Task 8 estimate; AC3.3 split between Tasks 8 and 11; Task 2 and 13 lack tests-first notes.

---

### Verdict: fail

Criteria Testability 6, Criteria Completeness 5 and Design Coherence 6 are below 7 on the basis of HIGH and MODERATE findings. Task Coverage 7 passes.

### Top remediation items (ordered)

1. CC-1/DC-2: forbid `cache-dir` inside the workspace (and PR-controlled paths), restate the cache trust boundary, and cross-check cached query results, not only records.
2. CC-2: groups without details or with incomplete OSV data must yield `kev`/`epss` `unknown` and `fixAll` null.
3. CC-3: define the outcome for ids failing the AC2.5 regex and for mismatched records (ids-only group, never dropped).
4. CT-1: correct the PEP 440 ladder (`1.0+local < 1.0.post1`).
5. CT-2/TC-2: de-collide AC ids with M1 (prefix) so AC7.7 is meaningful.
6. CT-3/DC-1: replace the msw-served gzip-bomb test with a test that actually exercises decoding; reconsider msw in favour of an injected native-`Response` harness; fix the timer approach (CT-4).
7. CC-4: add a global M2 deadline and circuit breaker with an `unverified` mapping.
8. DC-3/TC-1: move SPEC.md edits to Task 1; also CC-8 (lint bans for `globalThis.fetch`, `@actions/http-client`, `node:dns`, literal dynamic imports), CC-5/CC-6 (private names, git/url origin signalling), CC-7/CC-9 (pagination retention, redirect method semantics, KEV/EPSS content type).


---

## Spec Evaluation — Iteration 2 (2026-12-12)

Evaluator: fresh-context sub-agent (different model from the author). Read in full: requirements.md, design.md, tasks.md (revision 2) and evaluation.md (iteration 1). Cross-checked against SPEC.md §4, CLAUDE.md and test/spec-coverage.test.ts (title regex requires a quoted string containing the id; `M2-AC1.1` vs `M2-AC1.10` is separated by `\b`, so the prefix works). No spec artifact was edited.

| Dimension | Score | Pass (>=7) |
| --- | --- | --- |
| Criteria Testability | 7 | Yes |
| Criteria Completeness | 7 | Yes |
| Design Coherence | 7 | Yes |
| Task Coverage | 8 | Yes |

### Status of iteration-1 findings

| Id | Status | Note |
| --- | --- | --- |
| CT-1 PEP 440 ladder | Resolved | Ladder now `1.0 < 1.0+local < 1.0.post1.dev1 < 1.0.post1`, plus `1.0+abc < 1.0.post1`, `1.0+a < 1.0+b`, `1.0+2 < 1.0+10`; consistent with PEP 440. |
| CT-2 AC id collision | Resolved | `M2-` prefix; spec-coverage extension requires > 50 ids (52 exist). Residual: CT2-1. |
| CT-3 gzip bomb via msw | Resolved | msw dropped; real `node:http` loopback test proves decoded cap. Residual: DC2-1 (no-network setup vs loopback). |
| CT-4 timer approach | Resolved | AbortController + injected timers mandated (AC1.4, D1). |
| CT-5 cause table, fall-through, scope, deep nesting | Resolved | Catalogue with allowed causes and a unit test; v3->v4->v2 fall-through; per-row EPSS `unknown`; deep-array assertion is binary (`schema`, no throw). |
| CC-1 poisoned file cache / cache-dir in workspace | Resolved | No file store, no cache input, memory only; trust boundary deferred to M6 with rationale (D3). |
| CC-2 failure -> positive statuses | Resolved | `details:false` forces kev/epss `unknown`; `fixAll` null unless change complete (Glossary + AC5.4). Residual gaps: CC2-1, CC2-2. |
| CC-3 invalid ids / mismatch | Resolved | AC2.5, AC2.8, AC2.10: ids-only groups, never dropped. |
| CC-4 deadline / breaker | Resolved | AC1.11, AC6.3 (120 s), AC6.2. Residual: CT2-2. |
| CC-5 private names | Resolved | README AC7.2, Out of Scope notes opt-out for v0.2. |
| CC-6 git/url origin | Resolved | `basis: 'claimed-version'` field (AC2.1). |
| CC-7 pagination/redirect/alias | Resolved | AC2.3, AC1.3 (method/body per status, hop cap, causes), alias pattern (AC3.1). |
| CC-8 lint bans | Resolved | `globalThis.fetch`, `@actions/http-client`, `node:dns`, literal dynamic imports, transport import ban, with test. |
| CC-9 KEV/EPSS content type | Resolved | Verified in the endpoint table. |
| DC-1 msw | Resolved | Rejected with rationale; injected-fetch harness. |
| DC-2 cache claim | Resolved | Claim restated (D3). |
| DC-3 / TC-1 SPEC edits order | Resolved | Task 1 owns all four SPEC edits. |
| DC-4 / DC-5 | Resolved | Timer contradiction gone; key-date rollover stated (AC4.2); v3-first group rule in D6/AC3.2. |
| TC-2 | Resolved | Prefix, spec-coverage in Task 14. |
| TC-3 | Partly resolved | Task 3 decoupled from Task 2; tests-first now stated; Task 8 still sized L (ok); AC3.3 still split across Tasks 8 and 11 (acceptable). |

---

### Criteria Testability — Evidence

- Observables are concrete: 10 s / 20 MiB / 2 retries / 500 ms x 2^n / 8 concurrent / 1 000 per chunk / 100 CVEs and 2 000 chars / 120 s / 10 pages / 10 000 / 2 000 caps; the diagnostic catalogue has per-code allowed causes with a unit test; AC5.3 has explicit ladders that agree with PEP 440 and SemVer 2.0.0; AC7.4 maps each hostile case to an owning test file; AC5.5 has exact lodash numbers (CVSS 7.2 for `AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H` is correct).
- M2 ids number 52 (11+11+6+6+5+6+7), so the "> 50" gate is satisfiable and tight.

### Criteria Testability — Findings

- CT2-1 (MODERATE 0.70) AC7.7 requires every `M2-AC` id in a *test title*, but M2-AC7.5 (dist smoke script), M2-AC7.6 (coverage threshold config), the live half of M2-AC7.1 and the fixtures half of M2-AC7.3 are verified by `scripts/smoke-dist.mjs`, `vitest.config.ts` or an opt-in suite, none of which `test/spec-coverage.test.ts` scans (it scans `test/**/*.test.ts`; `test/live/*.live.test.ts` does not end in `.test.ts`). Neither tasks.md nor design names a vitest test whose title carries `M2-AC7.5`/`M2-AC7.6`. Consequence: the gate fails at Task 14, or is satisfied by a placeholder `it('M2-AC7.6 ...')` that asserts nothing. Remediation: name the carrier tests (for example a test that reads `vitest.config.ts` thresholds, and one that checks `smoke-dist.mjs` references the stub) or exempt these ids explicitly in spec-coverage.
- CT2-2 (MODERATE 0.65) M2-AC6.2 "SHALL take at most 5 attempts per host" is not guaranteed by M2-AC1.11 plus M2-AC1.7: with up to 8 requests in flight, more than 5 attempts can already be started before the fifth failure opens the circuit, and retries of in-flight chunks count too. Consequence: a correct implementation can flake the assertion with more than one chunk or record fetch. Remediation: state the scenario (single querybatch chunk, or serial) or the bound (`5 + 7` in-flight) and test it deterministically.
- CT2-3 (MODERATE 0.70) M2-AC1.5 "IF the stream ends before `Content-Length` bytes, THEN the cause SHALL be `network`" compares delivered **decoded** bytes (the spec says the platform delivers decoded bytes) with a `Content-Length` that is the **encoded** length. For small gzip bodies the decoded size is smaller than `Content-Length` (for example `{}` gzipped is about 22 bytes), so a literal implementation reports a false `network` failure on a valid response. Remediation: restrict the check to responses without `Content-Encoding`, or rely on undici's own truncation error, and add a test with a tiny gzip body.

### Criteria Completeness — Evidence

- Security: egress allowlist, credentials, port, scheme, manual redirects with method/body rules and hop cap (AC1.2-1.3), decoded 20 MiB cap proven over loopback (AC1.5), total-time timeout, retry/Retry-After rules, breaker, run deadline, strict UTF-8, content type, schema validation, fixed headers, no secrets, minimised data with a recording test (AC3.6), memory-only cache with validation on read and the M6 trust-boundary rationale, sanitised logs with no advisory text (AC6.4), hostile alias pattern.
- Fail-safe: AC2.11 makes `checked` conditional on a complete change; ids-only groups force kev/epss `unknown` and fixes null; EPSS truncation marks only missing rows `unknown`; AC2.8/AC2.5/AC2.10 never drop an id; MAL detection works on ids-only groups; pagination, de-dup, partial results not cached; every package incl. git/url/custom registry is queried with `basis`.
- Version handling: SemVer 2.0.0 and PEP 440 ladders with pre-releases and local labels; unorderable versions null every fix and emit a diagnostic.

### Criteria Completeness — Findings

- CC2-1 (MODERATE 0.65) The Glossary's "Complete change" lists only `osv-unavailable`, `osv-incomplete`, `osv-record-unavailable`, `osv-record-mismatch` and deadline, but `too-many-advisories` (M2-AC2.9) is not in the list. Records beyond the 2 000 cap become ids-only groups (`details:false`) while the change stays `status: 'checked'`. Consequence: a `checked` change with CVSS `null`, kev/epss `unknown`, un-merged alias groups, and only a `degraded` diagnostic; M4 could read `checked` as fully verified. Remediation: add `too-many-advisories` to the incomplete set (or state that `checked` may carry ids-only groups and M4 must key on `details`).
- CC2-2 (MODERATE 0.65) M2-AC5.4 / D7 `fixAll` treats `versions[]` as the affectedness test for candidates. For an advisory whose current version is affected only through `versions[]` (per-advisory fix `null` by M2-AC5.2), `versions[]` is an enumeration that need not list later affected versions, so a candidate absent from it is not shown to be unaffected. `fixAll` can then be a confident version while one group has fix `null` for exactly this reason. Remediation: make `fixAll` null when any group's per-advisory fix is null for a reason other than "no later candidate needed" (versions-only, `limit`, `last_affected` without a closing fixed), and test it.
- CC2-3 [Advisory] (LOW 0.50) A querybatch response over 20 MiB fails the whole chunk of 1 000 changes as `too-large` (safe, but with no chunk splitting). The ESLint `globalThis.fetch` selector does not catch `globalThis['fetch']`, destructuring or `Reflect.get`; acceptable for accident prevention, but D9 says "mechanical". An ids-only group whose own id is a `CVE-` id would get no `cves`, so KEV stays `unknown` (safe).

### Design Coherence — Evidence

- Requirement to design mapping is explicit and rationale-bearing: AC1.x to D1/D9, AC2.x to D4/D5, AC3.1 to D5, AC3.2-3.3 to D6, AC4.x to D3, AC5.x to D7/D8, AC6.x to D10, AC7.x to D11; D6/D7 carry the lodash numbers and the v3-first rationale. Dependency Decisions cover zod (cooldown, transitive count, usage limits), msw (rejected with an overrule path) and `@actions/cache` (rejected). Numbers agree across files (10 s, 20 MiB, 8, 120 s, 5 breaker, 1 000/10 pages/10 000/2 000; catalogue causes match the `SourceCause` type).
- Platform claims are plausible: undici `fetch` with `redirect: 'manual'` returns the real 3xx with a readable `Location`; undici decodes `Content-Encoding` before the body stream, and a loopback test is planned to prove it rather than assume it.

### Design Coherence — Findings

- DC2-1 (MODERATE 0.70) The fetch injection path contradicts the lint ban and the transport signature. D1 says "Production passes `globalThis.fetch`" to `createHttpClient({fetch,...})`, but M2-AC1.1 bans the `fetch` global and `globalThis.fetch` everywhere under `src/` except `transport.ts`; `main.ts`/`lookup.ts` cannot lawfully pass it. `transport.send(url, init, {signal, maxBytes})` takes no `fetch` argument, so the injected fake (D11) has no way in. Also `test/support/no-network.ts` replaces `globalThis.fetch` for every unit test, including `transport.loopback.test.ts`, which needs the real one (the spec doesn't say the original is preserved or restored). Remediation: give `send` an optional `fetchImpl` defaulting to a late-bound global lookup inside `transport.ts`, have `createHttpClient` forward its injected fetch, and make the setup file export/restore the original fetch for the loopback test.
- DC2-2 [Advisory] (LOW 0.45) Minor inconsistencies: Architecture Overview cites the last-resort catch as "(AC6.5)" but it is M2-AC6.6; the EPSS probe note (101 CVEs, `total` 65) shows scoreless CVEs, not truncation, so it does not evidence the "silent truncation" claim; M2-AC1.10 requires a log line per cache hit/miss but `Cache` has no logger dependency in D3; `osv-record-unavailable` is `degraded` while the change becomes `unknown`.

### Task Coverage — Evidence

- Every design component and every M2-AC id is assigned: T1 AC1.1/AC7.1(unit); T2 AC7.3; T3 AC1.8/AC4.3 schemas; T4 AC1.2-1.11; T5 AC4.1-4.3, 4.5, 4.6; T6 AC5.3; T7 AC5.1/5.2/5.4; T8 AC3.2/3.3; T9 AC2.x + AC4.4; T10 AC3.4/3.5; T11 AC3.1/3.6/5.5/6.1/6.2/6.3/6.6; T12 AC2.4/6.4/6.5; T13 AC7.1(live)/AC7.5; T14 AC7.2/7.6/7.7. Files in the design all appear in some task.
- DAG is acyclic and matches the Execution order line (1 -> {2,3,6,8}; 3 -> {4,5}; 6 -> 7; {9,10} need 4, 5 and 2; 11 needs 7-10; 12; {13,14}). Tests-first is stated for every code task; Task 1 and 2 put failing tests before implementation.

### Task Coverage — Findings

- TC2-1 (MODERATE 0.70) Task 9 owns M2-AC2.5, AC2.6, AC2.7, AC2.8, AC2.10 and AC2.11 (`osv.test.ts`), but the group-level outcomes in them (ids-only groups with `details:false`, `malicious: true`, group removal when withdrawn, `status`) are produced by `join.ts` and `lookup.ts` in Task 11, which depends on Task 9. A tests-first Task 9 can only assert record-level results from `osv.ts`, and the interface between `osv.ts` output and `join.ts` input is not defined in design.md. Consequence: tests for these ids either move to Task 11 silently or Task 9 builds join logic early. Remediation: split the ids (record-level in Task 9; group/status-level in Task 11) or state osv.ts's return type (records, per-change completeness flags, diagnostics).
- TC2-2 [Advisory] (LOW 0.45) Task 8 (three scoring algorithms plus the v4 table and licence review) is sized L; Task 1 (SPEC edits, dependency, lint, types, setup) is M but is on the critical path of everything.

---

### Verdict: pass

All four dimensions score >= 7 and every iteration-1 HIGH and MODERATE finding is resolved or reduced to a residual MODERATE below. There are no HIGH findings remaining.

### Remaining remediation items

Not blocking, but fix during implementation (or in a spec touch-up before Task 1):

1. DC2-1: define how the injected `fetch` reaches `transport.send` without violating the lint ban, and how the loopback test gets the real `fetch` despite `no-network.ts`.
2. CT2-3: do not compare decoded byte count to `Content-Length` for encoded responses (M2-AC1.5); add a small-gzip test.
3. TC2-1: re-assign the group/status-level halves of M2-AC2.5-2.11 to Task 11 or define the osv.ts to join.ts interface.
4. CT2-1: name the vitest tests that carry `M2-AC7.1` (live), `M2-AC7.5` and `M2-AC7.6`, or exempt them in spec-coverage.
5. CC2-1: add `too-many-advisories` to the "complete change" definition (or document `details` as M4's key).
6. CC2-2: null `fixAll` when a group's own fix is null because of `versions[]`-only, `limit` or `last_affected` affectedness.
7. CT2-2: bound or scope the "at most 5 attempts per host" assertion under concurrency.
8. Advisory: fix the AC6.5/AC6.6 reference in design Architecture Overview and the EPSS truncation evidence note.
