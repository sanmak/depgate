// The `depgate:accept-risk` label (SPEC §6; M4 design D9). The label list says
// whether the override applies; the timeline says who applied it. Both come from the
// GitHub API, never from the event payload. Anything unclear is `unverified`, and the
// blocks stay. Never throws.

import { z } from 'zod';
import { createHttpClient, type HttpClient } from '../sources/http.js';

export const ACCEPT_RISK_LABEL = 'depgate:accept-risk';
const API_URL = 'https://api.github.com';
const PER_PAGE = 100;
const MAX_PAGES = 10;

export type OverrideResult =
  | { status: 'applied'; actor: string; at: string }
  | { status: 'absent' }
  | { status: 'unverified'; cause: string };

export interface OverrideTarget {
  repository: string | null;
  number: number | null;
  token: string;
  /** GITHUB_API_URL; unset means github.com. */
  apiUrl: string | undefined;
}

const page = z.array(z.looseObject({})).max(PER_PAGE);
const labelSchema = z.looseObject({ name: z.string() });
const labelEvent = z.looseObject({
  event: z.enum(['labeled', 'unlabeled']),
  label: z.looseObject({ name: z.string() }),
});
const datedEvent = z.looseObject({
  id: z.number().int(),
  actor: z.looseObject({ login: z.string().min(1).max(100) }),
  created_at: z.iso.datetime(),
});

// GitHub label names are case-insensitive.
const isOurs = (name: string) => name.toLowerCase() === ACCEPT_RISK_LABEL;
const unverified = (cause: string): OverrideResult => ({ status: 'unverified', cause });

type Pages = { ok: true; items: unknown[] } | { ok: false; cause: string };

/** Reads every page. `shortPageEnds`: a page under 100 items is the last one. */
async function readAll(
  http: HttpClient,
  path: string,
  token: string,
  shortPageEnds: boolean,
): Promise<Pages> {
  const items: unknown[] = [];
  for (let n = 1; n <= MAX_PAGES; n++) {
    const query = `?per_page=${String(PER_PAGE)}&page=${String(n)}`;
    const result = await http.getGitHubJson(`${path}${query}`, token, page);
    if (!result.ok) return result;
    items.push(...result.value);
    if (result.value.length === 0 || (shortPageEnds && result.value.length < PER_PAGE))
      return { ok: true, items };
  }
  return { ok: false, cause: `more than ${String(MAX_PAGES)} pages` };
}

export async function readOverride(
  target: OverrideTarget,
  deps: { http?: HttpClient } = {},
): Promise<OverrideResult> {
  const { repository, number, token } = target;
  if ((target.apiUrl ?? API_URL) !== API_URL) return unverified('only github.com is supported');
  if (repository === null || number === null)
    return unverified('the repository or pull request number is missing');
  if (!/^[\x21-\x7e]+$/.test(token)) return unverified('no usable github-token');

  const http = deps.http ?? createHttpClient();
  const issue = `/repos/${repository}/issues/${String(number)}`;

  const labels = await readAll(http, `${issue}/labels`, token, true);
  if (!labels.ok) return unverified(labels.cause);
  const names = labels.items.map((l) => labelSchema.safeParse(l));
  if (names.some((l) => !l.success)) return unverified('schema');
  if (!names.some((l) => l.success && isOurs(l.data.name))) return { status: 'absent' };

  // The order of timeline events is undocumented and filtered pages may be short, so
  // read until an empty page and compare timestamps.
  const timeline = await readAll(http, `${issue}/timeline`, token, false);
  if (!timeline.ok) return unverified(timeline.cause);
  let latest: { event: 'labeled' | 'unlabeled'; id: number; actor: string; at: string } | null =
    null;
  for (const item of timeline.items) {
    const ours = labelEvent.safeParse(item);
    if (!ours.success || !isOurs(ours.data.label.name)) continue;
    const dated = datedEvent.safeParse(item);
    if (!dated.success) return unverified('schema');
    const { id, actor, created_at: at } = dated.data;
    const newer = latest === null ? 1 : Date.parse(at) - Date.parse(latest.at) || id - latest.id;
    if (newer > 0) latest = { event: ours.data.event, id, actor: actor.login, at };
  }
  if (latest === null) return unverified('the timeline does not show who added the label');
  if (latest.event === 'unlabeled') return unverified('the label was just removed');
  return { status: 'applied', actor: latest.actor, at: latest.at };
}
