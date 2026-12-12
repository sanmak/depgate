// Alias join for one change (design D5): OSV records describing the same
// vulnerability are grouped by the transitive closure of id ∪ aliases. Groups
// whose records are all missing keep their ids with details: false — they are
// never dropped. Pure; KEV/EPSS enrichment is added by lookup.ts.

import type { CvssScore, EcosystemId, SeverityLabel } from '../types.js';
import { pickScore } from './cvss.js';
import { isWithdrawn, matchAffected, type RecordOutcome } from './osv.js';
import { CVE_ID, type OsvAffected, type OsvRecord } from './schemas.js';
import { compareVersions, perAdvisoryFix } from './versions/range.js';

const MAX_SUMMARY = 1000;
const LABELS: readonly SeverityLabel[] = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL'];
const VERSION_RANK: Record<CvssScore['version'], number> = {
  '3.1': 3,
  '3.0': 3,
  '4.0': 2,
  '2.0': 1,
};

export interface GroupDraft {
  primaryId: string;
  ids: string[];
  cves: string[];
  malicious: boolean;
  summary: string | null;
  published: string | null;
  modified: string | null;
  details: boolean;
  cvss: CvssScore | null;
  severityLabel: SeverityLabel | null;
  fixed: string | null;
  /** Matched affected entries of every record in the group (for fix-all). */
  entries: OsvAffected[];
}

export interface JoinResult {
  groups: GroupDraft[];
  /** Query ids whose record is usable or withdrawn; others make the change incomplete. */
  resolvedIds: Set<string>;
  /** Fetched records with no affected entry for this package. */
  mismatched: string[];
  withdrawn: string[];
  cvssUnparseable: string[];
  unorderable: boolean;
}

class UnionFind {
  private readonly parent = new Map<string, string>();
  add(x: string): void {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }
  find(x: string): string {
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root) ?? root;
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur) ?? root;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    this.add(a);
    this.add(b);
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  nodes(): string[] {
    return [...this.parent.keys()];
  }
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function primaryOf(ids: readonly string[]): string {
  return (
    ids.find((id) => id.startsWith('MAL-')) ??
    ids.find((id) => id.startsWith('GHSA-')) ??
    ids[0] ??
    ''
  );
}

function recordScore(record: OsvRecord, matched: readonly OsvAffected[]) {
  const affectedLevel = matched.flatMap((a) => a.severity ?? []);
  const fromAffected = pickScore(affectedLevel);
  if (fromAffected.score !== null) return fromAffected;
  const fromRecord = pickScore(record.severity ?? []);
  return {
    score: fromRecord.score,
    unparseable: [...fromAffected.unparseable, ...fromRecord.unparseable],
  };
}

function groupScore(scores: readonly CvssScore[]): CvssScore | null {
  let best: CvssScore | null = null;
  for (const s of scores) {
    if (
      best === null ||
      VERSION_RANK[s.version] > VERSION_RANK[best.version] ||
      (VERSION_RANK[s.version] === VERSION_RANK[best.version] && s.score > best.score)
    ) {
      best = s;
    }
  }
  return best;
}

function labelOf(record: OsvRecord): SeverityLabel | null {
  const raw = record.database_specific?.severity;
  return typeof raw === 'string' && (LABELS as readonly string[]).includes(raw)
    ? (raw as SeverityLabel)
    : null;
}

export function groupAdvisories(
  ecosystem: EcosystemId,
  name: string,
  version: string,
  queryIds: readonly string[],
  records: ReadonlyMap<string, RecordOutcome>,
  now: number,
): JoinResult {
  const uf = new UnionFind();
  const usable = new Map<string, { record: OsvRecord; matched: OsvAffected[] }>();
  const resolvedIds = new Set<string>();
  const mismatched: string[] = [];
  const withdrawn: string[] = [];
  const queryNodes = new Set<string>();

  for (const id of new Set(queryIds)) {
    const outcome = records.get(id);
    if (outcome !== undefined && !('failed' in outcome)) {
      if (isWithdrawn(outcome, now)) {
        withdrawn.push(id);
        resolvedIds.add(id);
        continue;
      }
      const matched = matchAffected(outcome, ecosystem, name);
      if (matched.length === 0) {
        mismatched.push(id);
      } else {
        usable.set(id, { record: outcome, matched });
        resolvedIds.add(id);
      }
    }
    uf.add(id);
    queryNodes.add(id);
  }
  for (const [id, { record }] of usable)
    for (const alias of record.aliases ?? []) uf.union(id, alias);

  const components = new Map<string, string[]>();
  for (const node of uf.nodes()) {
    const root = uf.find(node);
    const list = components.get(root) ?? [];
    list.push(node);
    components.set(root, list);
  }

  const groups: GroupDraft[] = [];
  const cvssUnparseable: string[] = [];
  let unorderable = false;
  for (const members of components.values()) {
    if (!members.some((m) => queryNodes.has(m))) continue;
    const ids = [...members].sort(byCodeUnit);
    const recs = ids.flatMap((id) => {
      const u = usable.get(id);
      return u === undefined ? [] : [u];
    });
    const primaryId = primaryOf(ids);
    const primaryRecord = usable.get(primaryId)?.record ?? recs[0]?.record;
    const scores: CvssScore[] = [];
    let fixed: string | null = null;
    for (const { record, matched } of recs) {
      const s = recordScore(record, matched);
      if (s.unparseable.length > 0) cvssUnparseable.push(record.id);
      if (s.score !== null) scores.push(s.score);
      const fix = perAdvisoryFix(ecosystem, version, matched);
      if (fix.unorderable) unorderable = true;
      if (
        fix.fixed !== null &&
        (fixed === null || (compareVersions(ecosystem, fix.fixed, fixed) ?? 0) < 0)
      ) {
        fixed = fix.fixed;
      }
    }
    const published = recs
      .map((r) => r.record.published)
      .filter((p) => p !== undefined)
      .sort(byCodeUnit)[0];
    const modified = recs
      .map((r) => r.record.modified)
      .sort(byCodeUnit)
      .at(-1);
    const labels = recs.map((r) => labelOf(r.record)).filter((l): l is SeverityLabel => l !== null);
    groups.push({
      primaryId,
      ids,
      cves: ids.filter((id) => CVE_ID.test(id)),
      malicious: ids.some((id) => id.startsWith('MAL-')),
      summary:
        primaryRecord?.summary === undefined
          ? null
          : Array.from(primaryRecord.summary).slice(0, MAX_SUMMARY).join(''),
      published: published ?? null,
      modified: modified ?? null,
      details: recs.length > 0,
      cvss: groupScore(scores),
      severityLabel: labels.sort((a, b) => LABELS.indexOf(b) - LABELS.indexOf(a))[0] ?? null,
      fixed: recs.length > 0 ? fixed : null,
      entries: recs.flatMap((r) => r.matched),
    });
  }
  groups.sort((a, b) => byCodeUnit(a.primaryId, b.primaryId));
  return { groups, resolvedIds, mismatched, withdrawn, cvssUnparseable, unorderable };
}
