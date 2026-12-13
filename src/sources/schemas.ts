// zod schemas for every response M2 reads (design D2). They validate each field
// M2 uses, with types and bounds; unknown keys are stripped so new upstream fields
// don't break depgate, but a known field of the wrong type rejects the whole
// response (SPEC §4: reject rather than guess). The cache stores raw live items and
// revalidates them with these same item schemas (M2-AC4.3).

import { z } from 'zod';
import type { SourceCause } from '../types.js';

const MAX_TEXT = 1024 * 1024;
const MAX_FIELD = 64 * 1024;
const MAX_ITEMS = 100_000;

/** Advisory ids and aliases (M2-AC2.5, M2-AC3.1). */
export const ADVISORY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const CVE_ID = /^CVE-\d{4}-\d{4,19}$/;
export const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PROBABILITY = /^(0(\.\d+)?|1(\.0+)?)$/;

const text = (max = MAX_FIELD) => z.string().max(max);
const id = z.string().regex(ADVISORY_ID);
const timestamp = z.string().max(64).regex(TIMESTAMP);

// --- OSV -------------------------------------------------------------------

const osvEventSchema = z
  .object({
    introduced: text(256).optional(),
    fixed: text(256).optional(),
    last_affected: text(256).optional(),
    limit: text(256).optional(),
  })
  .refine(
    (e) =>
      [e.introduced, e.fixed, e.last_affected, e.limit].filter((v) => v !== undefined).length === 1,
    { message: 'an event has exactly one of introduced, fixed, last_affected, limit' },
  );

const osvRangeSchema = z.object({
  type: text(64),
  repo: text(2048).optional(),
  events: z.array(osvEventSchema).min(1).max(MAX_ITEMS),
});

const osvSeveritySchema = z.object({ type: text(64), score: text(512) });

const osvAffectedSchema = z.object({
  package: z
    .object({ ecosystem: text(256), name: text(1024), purl: text(2048).optional() })
    .optional(),
  severity: z.array(osvSeveritySchema).max(100).optional(),
  ranges: z.array(osvRangeSchema).max(10_000).optional(),
  versions: z.array(text(1024)).max(MAX_ITEMS).optional(),
});

export const osvRecordSchema = z.object({
  id,
  modified: timestamp,
  published: timestamp.optional(),
  withdrawn: timestamp.optional(),
  aliases: z.array(id).max(1000).optional(),
  summary: text(MAX_TEXT).optional(),
  severity: z.array(osvSeveritySchema).max(100).optional(),
  affected: z.array(osvAffectedSchema).max(10_000).optional(),
  database_specific: z.object({ severity: z.unknown().optional() }).optional(),
});
export type OsvRecord = z.infer<typeof osvRecordSchema>;
export type OsvRange = z.infer<typeof osvRangeSchema>;
export type OsvAffected = z.infer<typeof osvAffectedSchema>;
export type OsvSeverity = z.infer<typeof osvSeveritySchema>;

/** One querybatch result. Ids are pattern-checked by the caller, so a bad id is kept, not lost. */
export const osvQueryResultSchema = z.object({
  vulns: z
    .array(z.object({ id: text(256), modified: timestamp }))
    .max(MAX_ITEMS)
    .optional(),
  next_page_token: text(4096).optional(),
});
export type OsvQueryResult = z.infer<typeof osvQueryResultSchema>;

export const osvQueryBatchSchema = z.object({
  results: z.array(osvQueryResultSchema).max(1000),
});

// --- EPSS ------------------------------------------------------------------

export const epssRowSchema = z.object({
  cve: z.string().regex(CVE_ID),
  epss: z.string().max(32).regex(PROBABILITY).transform(Number),
  percentile: z.string().max(32).regex(PROBABILITY).transform(Number),
  date: z.string().regex(DATE),
});
export type EpssRow = z.infer<typeof epssRowSchema>;

export const epssResponseSchema = z.object({
  status: z.literal('OK'),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
  data: z.array(epssRowSchema).max(10_000),
});

// --- KEV -------------------------------------------------------------------

const kevItemSchema = z.object({
  cveID: z.string().regex(CVE_ID),
  vendorProject: text(),
  product: text(),
  vulnerabilityName: text(),
  dateAdded: z.string().regex(DATE),
  shortDescription: text(),
  requiredAction: text(),
  dueDate: z.string().regex(DATE),
  knownRansomwareCampaignUse: text(64).optional(),
});

export const kevFeedSchema = z
  .object({
    catalogVersion: text(64),
    dateReleased: text(64),
    count: z.number().int().nonnegative(),
    vulnerabilities: z.array(kevItemSchema).max(MAX_ITEMS),
  })
  .refine((f) => f.count === f.vulnerabilities.length, {
    message: 'count must equal vulnerabilities.length',
  });
export type KevFeed = z.infer<typeof kevFeedSchema>;

// --- Validation result -----------------------------------------------------

export type Validated<T> = { ok: true; value: T } | { ok: false; cause: SourceCause };

/** Never throws; a failure carries only the cause (no response text reaches diagnostics). */
export function validate<S extends z.ZodType>(schema: S, value: unknown): Validated<z.output<S>> {
  const result = schema.safeParse(value);
  return result.success ? { ok: true, value: result.data } : { ok: false, cause: 'schema' };
}

/** EPSS envelope with rows left raw, so each row can be validated and cached as received. */
export const epssEnvelopeSchema = epssResponseSchema.extend({
  data: z.array(z.unknown()).max(10_000),
});

/** Cached EPSS item: the raw live row, or a marker that a complete batch had no row. */
export const epssCacheItemSchema = z.union([epssRowSchema, z.object({ none: z.literal(true) })]);
