// M2 orchestration (design D4): LockfileDiffResult changes → VulnerabilityReport.
// Every change is queried against OSV whatever its origin (M1 constraint); every
// failure becomes a typed diagnostic and an `unknown` status, never a reassuring
// default. Bounded by a 120 s run deadline and the client's circuit breaker.

import * as core from '@actions/core';
import { sanitizeForLog } from '../report/sanitize.js';
import type {
  AdvisoryGroup,
  ChangeVulnerabilities,
  DependencyChange,
  EpssStatus,
  KevStatus,
  SourceCause,
  SourceDiagnostic,
  VulnDiagnosticCode,
  VulnerabilityReport,
} from '../types.js';
import { Cache, MemoryStore } from './cache.js';
import { changeKey, sourceDiagnostic } from './diagnostics.js';
import { loadEpss, type EpssOutcome } from './epss.js';
import { createHttpClient, type HttpClient } from './http.js';
import { groupAdvisories, type GroupDraft } from './join.js';
import { loadKev, type KevResult } from './kev.js';
import {
  fetchRecords,
  queryAll,
  tripleKey,
  type QueryOutcome,
  type Triple,
  type VulnRef,
} from './osv.js';
import { fixAll } from './versions/range.js';

export const MAX_CHANGES = 10_000;
export const DEADLINE_MS = 120_000;

export interface LookupDeps {
  http?: HttpClient;
  cache?: Cache;
  now?: () => number;
  /** info lines (already prefixed); default core.info. */
  info?: (line: string) => void;
}

/** Groups subjects by (code, cause) into one diagnostic each. */
class DiagnosticSink {
  private readonly buckets = new Map<
    string,
    { code: VulnDiagnosticCode; cause: SourceCause; subjects: string[] }
  >();
  readonly extra: SourceDiagnostic[] = [];
  add(code: VulnDiagnosticCode, cause: SourceCause, subject: string | null): void {
    const k = `${code}\u0000${cause}`;
    const b = this.buckets.get(k) ?? { code, cause, subjects: [] };
    if (subject !== null && !b.subjects.includes(subject)) b.subjects.push(subject);
    this.buckets.set(k, b);
  }
  all(): SourceDiagnostic[] {
    const out = [...this.extra];
    for (const b of this.buckets.values()) {
      out.push(
        sourceDiagnostic(b.code, b.cause, b.subjects, MESSAGES[b.code](b.cause, b.subjects.length)),
      );
    }
    return out;
  }
}

const n = (count: number, what: string) => `${String(count)} ${what}${count === 1 ? '' : 's'}`;
export const MESSAGES: Record<VulnDiagnosticCode, (cause: SourceCause, count: number) => string> =
  {
    'osv-unavailable': (c, k) =>
      `OSV lookup failed for ${n(k, 'package')} (${c}); vulnerabilities could not be verified`,
    'osv-incomplete': (c, k) => `OSV results incomplete for ${n(k, 'package')} (${c})`,
    'osv-record-unavailable': (c, k) =>
      `OSV advisory details unavailable for ${n(k, 'advisory')} (${c})`,
    'osv-record-mismatch': (_c, k) => `OSV returned mismatched records for ${n(k, 'advisory')}`,
    'too-many-packages': (_c, k) =>
      `${n(k, 'package')} not checked: over the ${String(MAX_CHANGES)}-package limit`,
    'too-many-advisories': (_c, k) => `${n(k, 'advisory')} not fetched: over the advisory limit`,
    'kev-unavailable': (c) => `CISA KEV feed unavailable (${c}); known-exploited status unknown`,
    'epss-unavailable': (c, k) => `EPSS unavailable for ${n(k, 'CVE')} (${c})`,
    'epss-incomplete': (_c, k) => `EPSS response truncated; ${n(k, 'CVE')} without a score`,
    'cvss-unparseable': (_c, k) => `unparseable CVSS vectors in ${n(k, 'advisory')}`,
    'version-unorderable': (_c, k) =>
      `${n(k, 'package')} with versions that cannot be ordered; no fix suggested`,
    'cache-rejected': (c, k) => `${n(k, 'cached entry')} rejected (${c}) and refetched`,
  };

const basisOf = (c: DependencyChange): ChangeVulnerabilities['basis'] =>
  c.origin === 'registry' ? 'registry-version' : 'claimed-version';

const unknownChange = (change: DependencyChange): ChangeVulnerabilities => ({
  change,
  status: 'unknown',
  basis: basisOf(change),
  advisories: [],
  fixAll: null,
});

const tripleOf = (c: DependencyChange): Triple => ({
  ecosystem: c.pkg.ecosystem,
  name: c.pkg.name,
  version: c.pkg.version,
});

function kevFor(group: GroupDraft, kev: KevResult | null): KevStatus {
  if (!group.details) return { status: 'unknown' };
  // KEV lists CVEs only, so a fully detailed group without a CVE is certainly not listed.
  if (group.cves.length === 0) return { status: 'not-listed' };
  if (kev === null || !kev.ok) return { status: 'unknown' };
  for (const cve of group.cves) {
    const e = kev.entries.get(cve);
    if (e) return { status: 'listed', ...e };
  }
  return { status: 'not-listed' };
}

function epssFor(group: GroupDraft, epss: Map<string, EpssOutcome>): EpssStatus {
  if (!group.details) return { status: 'unknown' };
  let best: EpssStatus | null = null;
  let anyUnknown = false;
  for (const cve of group.cves) {
    const o = epss.get(cve);
    if (o === undefined || o.status === 'unknown') anyUnknown = true;
    else if (
      o.status === 'scored' &&
      (best === null || (best.status === 'scored' && o.row.epss > best.score))
    ) {
      best = {
        status: 'scored',
        cve,
        score: o.row.epss,
        percentile: o.row.percentile,
        date: o.row.date,
      };
    }
  }
  if (best !== null) return best;
  return anyUnknown ? { status: 'unknown' } : { status: 'not-scored' };
}

function toAdvisory(
  g: GroupDraft,
  kev: KevResult | null,
  epss: Map<string, EpssOutcome>,
): AdvisoryGroup {
  return {
    primaryId: g.primaryId,
    ids: g.ids,
    cves: g.cves,
    malicious: g.malicious,
    summary: g.summary,
    published: g.published,
    modified: g.modified,
    details: g.details,
    cvss: g.cvss,
    severityLabel: g.severityLabel,
    kev: kevFor(g, kev),
    epss: epssFor(g, epss),
    fixed: g.fixed,
  };
}

export async function lookupVulnerabilities(
  changes: readonly DependencyChange[],
  deps: LookupDeps = {},
): Promise<VulnerabilityReport> {
  const empty: VulnerabilityReport = {
    changes: [],
    diagnostics: [],
    kevCatalogVersion: null,
    epssDate: null,
  };
  if (changes.length === 0) return empty;
  const now = deps.now ?? Date.now;
  const info = deps.info ?? ((line: string) => core.info(line));
  const sink = new DiagnosticSink();
  const http = deps.http ?? createHttpClient({ now });
  const cache =
    deps.cache ??
    new Cache(
      new MemoryStore(),
      now,
      (d) => sink.add('cache-rejected', d.cause, null),
      core.isDebug() ? (l) => core.debug(l) : null,
    );
  const deadline = setTimeout(() => http.abortAll(), DEADLINE_MS);

  try {
    const queried = changes.slice(0, MAX_CHANGES);
    for (const c of changes.slice(MAX_CHANGES))
      sink.add('too-many-packages', 'limit', changeKey(c));

    const outcomes = await queryAll(http, cache, queried.map(tripleOf));
    const refs: VulnRef[] = [];
    for (const o of outcomes.values()) refs.push(...o.ids);
    const records = await fetchRecords(http, cache, refs);
    for (const [id, r] of records) {
      if (!('failed' in r)) continue;
      if (r.failed === 'mismatch') sink.add('osv-record-mismatch', 'schema', id);
      else if (r.failed === 'limit') sink.add('too-many-advisories', 'limit', id);
      else sink.add('osv-record-unavailable', r.failed, id);
    }

    const joined = queried.map((change) => {
      const outcome: QueryOutcome = outcomes.get(tripleKey(tripleOf(change))) ?? {
        ids: [],
        complete: false,
        failure: { code: 'osv-unavailable', cause: 'internal' },
      };
      const join = groupAdvisories(
        change.pkg.ecosystem,
        change.pkg.name,
        change.pkg.version,
        outcome.ids.map((r) => r.id),
        records,
        now(),
      );
      const key = changeKey(change);
      if (outcome.failure) sink.add(outcome.failure.code, outcome.failure.cause, key);
      for (const id of join.mismatched) sink.add('osv-record-mismatch', 'schema', id);
      for (const id of join.cvssUnparseable) sink.add('cvss-unparseable', 'unparseable', id);
      if (join.unorderable) sink.add('version-unorderable', 'unorderable', key);
      for (const id of join.withdrawn)
        info(`depgate: withdrawn advisory ${sanitizeForLog(id)} ignored`);
      const complete = outcome.complete && outcome.ids.every((r) => join.resolvedIds.has(r.id));
      return { change, outcome, join, complete };
    });

    const cves = [...new Set(joined.flatMap((j) => j.join.groups.flatMap((g) => g.cves)))];
    let kev: KevResult | null = null;
    if (cves.length > 0) {
      kev = await loadKev(http, cache);
      if (!kev.ok) sink.add('kev-unavailable', kev.cause, null);
    }
    const epss = await loadEpss(http, cache, cves);
    for (const [cve, o] of epss.results) if (o.status === 'unknown') sink.add(o.code, o.cause, cve);

    const byKey = new Map(joined.map((j) => [j.change, j]));
    const report: ChangeVulnerabilities[] = changes.map((change) => {
      const j = byKey.get(change);
      if (j === undefined) return unknownChange(change);
      const advisories = j.join.groups.map((g) => toAdvisory(g, kev, epss.results));
      const canFixAll =
        j.complete &&
        !j.join.unorderable &&
        j.join.groups.every((g) => g.details && g.fixed !== null);
      const all = canFixAll
        ? fixAll(
            change.pkg.ecosystem,
            change.pkg.version,
            j.join.groups.map((g) => g.entries),
          )
        : null;
      return {
        change,
        status: j.complete ? 'checked' : 'unknown',
        basis: basisOf(change),
        advisories,
        fixAll: all !== null && !all.unorderable ? all.fixAll : null,
      };
    });

    return {
      changes: report,
      diagnostics: sink.all(),
      kevCatalogVersion: kev?.ok ? kev.catalogVersion : null,
      epssDate: epss.date,
    };
  } catch (error) {
    core.debug(
      `depgate: internal error in vulnerability lookup: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    return {
      changes: changes.map(unknownChange),
      diagnostics: [
        sourceDiagnostic('osv-unavailable', 'internal', changes.map(changeKey), 'internal error'),
      ],
      kevCatalogVersion: null,
      epssDate: null,
    };
  } finally {
    clearTimeout(deadline);
  }
}
