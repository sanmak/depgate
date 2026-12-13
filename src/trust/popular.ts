// Popular-package lists (SPEC §5; M3 design D9). The bundled `data/popular-*.json`
// files are validated with `popularListSchema` once per run; `buildPopular` is the
// maintainer-time transform behind `npm run update-popular` (it never runs in the
// action, and rollup drops it from the bundle because nothing there calls it).
//
// Self-contained on purpose (imports only zod): scripts/update-popular.ts imports
// this file directly under Node's type stripping, which cannot resolve the `.js`
// specifiers used elsewhere in src/. The name rules below mirror
// src/lockfiles/names.ts; test/trust/popular.test.ts proves they agree.

import { z } from 'zod';

export const MIN_POPULAR = 1000;
export const MAX_POPULAR = 5000;

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9_~-][a-z0-9._~-]*$/;
const PYPI_NORMALISED = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type PopularEcosystem = 'npm' | 'PyPI';

/** npm: lowercase. PyPI: PEP 503. Used for distance and list membership only. */
export function normaliseForMatch(ecosystem: PopularEcosystem, name: string): string {
  return ecosystem === 'npm' ? name.toLowerCase() : name.toLowerCase().replace(/[-_.]+/g, '-');
}

function validName(ecosystem: PopularEcosystem, name: string): boolean {
  return ecosystem === 'npm'
    ? name.length <= 214 && NPM_NAME.test(name)
    : name.length <= 256 && PYPI_NORMALISED.test(name);
}

const entrySchema = z.object({
  name: z.string().min(1).max(256),
  downloads: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
export type PopularEntry = z.infer<typeof entrySchema>;

export const popularListSchema = z
  .object({
    schema: z.literal(1),
    ecosystem: z.enum(['npm', 'PyPI']),
    source: z.string().min(1).max(500),
    retrieved: z.string().regex(DATE),
    period: z.string().min(1).max(64),
    packages: z.array(entrySchema).min(MIN_POPULAR).max(MAX_POPULAR),
  })
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    let prev: PopularEntry | null = null;
    for (const [i, entry] of list.packages.entries()) {
      const fail = (message: string) =>
        ctx.addIssue({ code: 'custom', path: ['packages', i], message });
      if (!validName(list.ecosystem, entry.name)) fail('invalid name');
      if (normaliseForMatch(list.ecosystem, entry.name) !== entry.name) fail('name not normalised');
      if (seen.has(entry.name)) fail('duplicate name');
      seen.add(entry.name);
      if (
        prev !== null &&
        (entry.downloads > prev.downloads ||
          (entry.downloads === prev.downloads && entry.name < prev.name))
      ) {
        fail('not sorted by downloads (descending), then name');
      }
      prev = entry;
    }
  });
export type PopularList = z.infer<typeof popularListSchema>;

/** Validated list, or null (M3-AC6.2: typosquat unknown for that ecosystem). */
export function parsePopular(raw: unknown, ecosystem: PopularEcosystem): PopularList | null {
  const parsed = popularListSchema.safeParse(raw);
  return parsed.success && parsed.data.ecosystem === ecosystem ? parsed.data : null;
}

/** Deterministic order: downloads descending, then name. */
export function sortEntries(entries: PopularEntry[]): PopularEntry[] {
  return entries.sort((a, b) =>
    b.downloads !== a.downloads
      ? b.downloads - a.downloads
      : a.name < b.name
        ? -1
        : a.name > b.name
          ? 1
          : 0,
  );
}

// ---------------------------------------------------------------------------
// Maintainer-time refresh (M3-AC6.6). The transport is injected so tests run offline.

export type FetchJson = (url: string) => Promise<unknown>;

export const PYPI_SOURCE = 'https://hugovk.dev/top-pypi-packages/top-pypi-packages.min.json';
export const NPM_SOURCE =
  'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc';
const NPM_DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week/';
const NPM_PAGE_SIZE = 1000;
/** Scoped names need one point query each; api.npmjs.org rate-limits bursts. */
const PARALLEL = 2;
const NPM_CANDIDATES = 6000;
const BULK = 128;

const hugovkSchema = z.object({
  rows: z.array(
    z.object({ project: z.string().max(256), download_count: z.number().int().nonnegative() }),
  ),
});
const ecosystemsPageSchema = z.array(z.object({ name: z.string().max(214) }));
const pointSchema = z.object({ downloads: z.number().int().nonnegative(), package: z.string() });
const bulkSchema = z.record(z.string(), pointSchema.nullable());

function finish(
  ecosystem: PopularEcosystem,
  entries: PopularEntry[],
  source: string,
  retrieved: string,
  period: string,
): PopularList {
  const best = new Map<string, number>();
  for (const e of entries) {
    const name = normaliseForMatch(ecosystem, e.name);
    if (!validName(ecosystem, name)) continue;
    best.set(name, Math.max(best.get(name) ?? 0, e.downloads));
  }
  const packages = sortEntries([...best].map(([name, downloads]) => ({ name, downloads }))).slice(
    0,
    MAX_POPULAR,
  );
  // Throws (and the script writes nothing) if the result is not a valid list.
  return popularListSchema.parse({ schema: 1, ecosystem, source, retrieved, period, packages });
}

export async function buildPypi(fetchJson: FetchJson, retrieved: string): Promise<PopularList> {
  const raw = hugovkSchema.parse(await fetchJson(PYPI_SOURCE));
  return finish(
    'PyPI',
    raw.rows.map((r) => ({ name: r.project, downloads: r.download_count })),
    PYPI_SOURCE,
    retrieved,
    'last-month',
  );
}

export async function buildNpm(fetchJson: FetchJson, retrieved: string): Promise<PopularList> {
  const names: string[] = [];
  const seen = new Set<string>();
  for (
    let page = 1;
    names.length < NPM_CANDIDATES && page <= NPM_CANDIDATES / NPM_PAGE_SIZE + 10;
    page++
  ) {
    const rows = ecosystemsPageSchema.parse(
      await fetchJson(`${NPM_SOURCE}&per_page=${String(NPM_PAGE_SIZE)}&page=${String(page)}`),
    );
    if (rows.length === 0) break;
    for (const { name } of rows) {
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
  }
  // Weekly downloads from api.npmjs.org, so the typosquat 1 % rule compares like with like.
  const entries: PopularEntry[] = [];
  const unscoped = names.filter((n) => !n.startsWith('@'));
  for (let i = 0; i < unscoped.length; i += BULK) {
    const chunk = unscoped.slice(i, i + BULK);
    const raw =
      chunk.length === 1
        ? {
            [chunk[0] ?? '']: await fetchJson(
              `${NPM_DOWNLOADS}${encodeURIComponent(chunk[0] ?? '')}`,
            ),
          }
        : await fetchJson(`${NPM_DOWNLOADS}${chunk.map((n) => encodeURIComponent(n)).join(',')}`);
    for (const [name, value] of Object.entries(bulkSchema.parse(raw)))
      if (value !== null) entries.push({ name, downloads: value.downloads });
  }
  const scoped = names.filter((n) => n.startsWith('@'));
  for (let i = 0; i < scoped.length; i += PARALLEL) {
    const batch = scoped.slice(i, i + PARALLEL);
    const values = await Promise.all(
      batch.map(async (name) => pointSchema.parse(await fetchJson(`${NPM_DOWNLOADS}${name}`))),
    );
    for (const [j, value] of values.entries())
      entries.push({ name: batch[j] ?? '', downloads: value.downloads });
  }
  return finish('npm', entries, NPM_SOURCE, retrieved, 'last-week');
}

/** 2-space JSON with a trailing newline (deterministic bytes for the SHA-256 pin). */
export const serialisePopular = (list: PopularList): string => `${JSON.stringify(list, null, 2)}\n`;
