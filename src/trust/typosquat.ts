// `typosquat` and "did you mean" (SPEC §5, §15; M3 design D8). Name-only and local:
// it also runs for private-source changes (dependency confusion), never sends a
// request, and treats a name on the popular list as legitimate.

import type { PopularMatch, TrustCheck } from '../types.js';
import { limitFor, osaDistance } from './distance.js';
import { normaliseForMatch, type PopularEcosystem, type PopularList } from './popular.js';
import { allowListed, notApplicable, unknown, type RuleInput } from './rule.js';

const MAX_TARGETS = 3;
/** npm: a target only if the candidate has < 1 % of its weekly downloads. */
const DOWNLOAD_RATIO = 100;

export interface PopularIndex {
  ecosystem: PopularEcosystem;
  retrieved: string;
  names: ReadonlySet<string>;
  entries: readonly { name: string; downloads: number }[];
  /** Entries bucketed by name length, so a candidate only meets names within the limit's length range. */
  byLength: ReadonlyMap<number, readonly { name: string; downloads: number }[]>;
}

export function indexPopular(list: PopularList): PopularIndex {
  const byLength = new Map<number, { name: string; downloads: number }[]>();
  for (const p of list.packages) {
    const bucket = byLength.get(p.name.length);
    if (bucket) bucket.push(p);
    else byLength.set(p.name.length, [p]);
  }
  return {
    ecosystem: list.ecosystem,
    retrieved: list.retrieved,
    names: new Set(list.packages.map((p) => p.name)),
    entries: list.packages,
    byLength,
  };
}

const byDistanceThenDownloads = (a: PopularMatch, b: PopularMatch): number =>
  a.distance - b.distance ||
  b.downloads - a.downloads ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Every popular name within the limit of `name`, best first. Empty if `name` is popular. */
export function nearMatches(index: PopularIndex, name: string): PopularMatch[] {
  const candidate = normaliseForMatch(index.ecosystem, name);
  if (index.names.has(candidate)) return [];
  const out: PopularMatch[] = [];
  // The limit is at most 2, so only names within 2 characters of the candidate's length can match.
  for (let len = candidate.length - 2; len <= candidate.length + 2; len++) {
    for (const e of index.byLength.get(len) ?? []) {
      const limit = limitFor(candidate, e.name);
      const distance = osaDistance(candidate, e.name, limit);
      if (distance <= limit) out.push({ name: e.name, distance, downloads: e.downloads });
    }
  }
  return out.sort(byDistanceThenDownloads);
}

/** "Did you mean" for a not-found name (M3-AC6.5). */
export function suggest(index: PopularIndex | null, name: string): PopularMatch[] {
  return index === null ? [] : nearMatches(index, name).slice(0, MAX_TARGETS);
}

export function typosquat(input: RuleInput): TrustCheck {
  const rule = 'typosquat';
  if (input.change.kind !== 'added') return notApplicable(rule);
  if (input.pkg?.status === 'not-found') return { rule, status: 'skipped', reason: 'not-found' };
  const allowed = allowListed(input.change, input.opts);
  if (allowed !== null) return { rule, status: 'skipped', reason: allowed };
  if (input.popular === null) return unknown(rule, 'schema');

  let matches = nearMatches(input.popular, input.change.pkg.name);
  let candidateDownloads: number | null = null;
  if (input.change.pkg.ecosystem === 'npm') {
    candidateDownloads = input.pkg?.status === 'found' ? input.pkg.weeklyDownloads : null;
    if (candidateDownloads !== null) {
      const c = candidateDownloads;
      matches = matches.filter((m) => c * DOWNLOAD_RATIO < m.downloads);
    }
  }
  if (matches.length === 0) return { rule, status: 'passed' };
  return {
    rule,
    status: 'flagged',
    evidence: { rule, targets: matches.slice(0, MAX_TARGETS), candidateDownloads },
  };
}
