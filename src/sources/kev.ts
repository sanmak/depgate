// CISA KEV feed (SPEC §4; M2-AC3.4). Fetched at most once per run and only when
// some advisory has a CVE (the caller decides); validated with CISA's schema.

import type { SourceCause } from '../types.js';
import type { Cache } from './cache.js';
import type { HttpClient } from './http.js';
import { kevFeedSchema } from './schemas.js';

const KEV_URL =
  'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';

export interface KevEntry {
  cve: string;
  dateAdded: string;
  knownRansomwareCampaignUse: string | null;
}

export type KevResult =
  | { ok: true; catalogVersion: string; entries: Map<string, KevEntry> }
  | { ok: false; cause: SourceCause };

export async function loadKev(http: HttpClient, cache: Cache): Promise<KevResult> {
  let feed = await cache.get('kev', 'kev', kevFeedSchema);
  if (feed === null) {
    const res = await http.getJson(KEV_URL, kevFeedSchema);
    if (!res.ok) return { ok: false, cause: res.cause };
    feed = res.value;
    await cache.set('kev', 'kev', kevFeedSchema, feed);
  }
  const entries = new Map<string, KevEntry>();
  for (const v of feed.vulnerabilities) {
    entries.set(v.cveID, {
      cve: v.cveID,
      dateAdded: v.dateAdded,
      knownRansomwareCampaignUse: v.knownRansomwareCampaignUse ?? null,
    });
  }
  return { ok: true, catalogVersion: feed.catalogVersion, entries };
}
