// `.github/depgate.yml` (SPEC §7; M4 design D1–D3). The policy comes from the base
// branch tip only. The PR's copy is validated so a broken config is caught before it
// merges, but it never influences the run. A config that cannot be read fails the
// run: silently using the defaults could drop a stricter policy.

import { z } from 'zod';
import { GitError, type Git } from '../git.js';
import type { Inputs } from '../inputs.js';
import { parseYamlSafe } from '../lockfiles/safe-parse.js';
import { sanitizeForLog } from '../report/sanitize.js';
import { NPM_SCOPE, resolveOptions } from '../trust/index.js';
import type { Policy } from '../types.js';

export const CONFIG_PATH = '.github/depgate.yml';
export const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_LIST = 1000;

export class ConfigError extends Error {
  override name = 'ConfigError';
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(text: string): boolean {
  const m = DATE.exec(text);
  if (!m) return false;
  const at = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

const cvss = z.number().min(0).max(10);
const count = z.number().min(0);
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((v) => v.trim() !== '', 'must not be empty');

const schema = z.strictObject({
  mode: z.enum(['warn', 'enforce']).optional(),
  'fail-closed': z.boolean().optional(),
  'dev-deps-warn-only': z.boolean().optional(),
  thresholds: z
    .strictObject({
      'cvss-block': cvss.optional(),
      'epss-block': z.number().min(0).max(1).optional(),
      'epss-cvss-floor': cvss.optional(),
      'new-package-days': count.optional(),
      'fresh-version-days': count.optional(),
      'low-adoption-weekly': count.optional(),
    })
    .optional(),
  trust: z
    .strictObject({
      'allow-scopes': z
        .array(z.string().max(214).regex(NPM_SCOPE, 'must be an npm scope such as "@mycompany"'))
        .max(MAX_LIST)
        .optional(),
      'allow-packages': z.array(text(214)).max(MAX_LIST).optional(),
    })
    .optional(),
  ignore: z
    .array(
      z.strictObject({
        id: text(200),
        reason: text(500),
        expires: z.string().refine(isCalendarDate, 'must be a real date in YYYY-MM-DD form'),
      }),
    )
    .max(MAX_LIST)
    .optional(),
});
export type Config = z.infer<typeof schema>;

const fail = (problem: string): never => {
  throw new ConfigError(`Invalid ${CONFIG_PATH}: ${problem}`);
};

function keyPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const part of path)
    out +=
      typeof part === 'number' ? `[${String(part)}]` : `${out === '' ? '' : '.'}${String(part)}`;
  return out;
}

/** Validates config text. Throws ConfigError with the file name and the exact key. */
export function parseConfig(content: string): Config {
  let raw: unknown;
  try {
    raw = parseYamlSafe(content);
  } catch (error) {
    return fail(sanitizeForLog(error instanceof Error ? error.message : String(error)));
  }
  if (raw === null || raw === undefined) return {};
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (issue === undefined) return fail('validation failed');
  if (issue.code === 'unrecognized_keys') {
    const key = sanitizeForLog(keyPath([...issue.path, issue.keys[0] ?? '']));
    return fail(`unknown key "${key}"`);
  }
  if (issue.path.length === 0) return fail('the file must be a mapping of settings');
  return fail(`"${sanitizeForLog(keyPath(issue.path))}": ${sanitizeForLog(issue.message)}`);
}

/** Action inputs > config > defaults (M4-AC1.2). */
export function resolvePolicy(
  inputs: Pick<Inputs, 'mode' | 'failClosed'>,
  config: Config | null,
): Policy {
  const c = config ?? {};
  const t = c.thresholds ?? {};
  const defaults = resolveOptions();
  return {
    mode: inputs.mode ?? c.mode ?? 'warn',
    failClosed: inputs.failClosed ?? c['fail-closed'] ?? false,
    devDepsWarnOnly: c['dev-deps-warn-only'] ?? true,
    thresholds: {
      cvssBlock: t['cvss-block'] ?? 9,
      epssBlock: t['epss-block'] ?? 0.1,
      epssCvssFloor: t['epss-cvss-floor'] ?? 7,
    },
    trust: resolveOptions({
      newPackageDays: t['new-package-days'] ?? defaults.newPackageDays,
      freshVersionDays: t['fresh-version-days'] ?? defaults.freshVersionDays,
      lowAdoptionWeekly: t['low-adoption-weekly'] ?? defaults.lowAdoptionWeekly,
      allowScopes: c.trust?.['allow-scopes'] ?? [],
      allowPackages: c.trust?.['allow-packages'] ?? [],
    }),
    ignore: c.ignore ?? [],
    source: config === null ? 'default' : 'base',
  };
}

/** null when the file does not exist at that commit. */
async function readConfig(git: Git, sha: string): Promise<Config | null> {
  const size = await git.blobSize(sha, CONFIG_PATH);
  if (size === null) return null;
  if (size > MAX_CONFIG_BYTES)
    return fail(`the file is ${String(size)} bytes (limit ${String(MAX_CONFIG_BYTES)})`);
  return parseConfig(await git.show(sha, CONFIG_PATH));
}

export interface LoadedPolicy {
  policy: Policy;
  changedInPr: boolean;
  /** Why the PR's own version is invalid, or null. Never affects the policy. */
  prConfigError: string | null;
}

export async function loadPolicy(
  git: Git,
  pr: { baseSha: string; headSha: string },
  inputs: Pick<Inputs, 'mode' | 'failClosed'>,
): Promise<LoadedPolicy> {
  let config: Config | null;
  try {
    // blobSize cannot tell a missing file from a missing commit, so check the commit first.
    await git.assertCommit(pr.baseSha);
    config = await readConfig(git, pr.baseSha);
  } catch (error) {
    if (error instanceof GitError)
      throw new ConfigError(
        `Could not read ${CONFIG_PATH} from the base branch: ${sanitizeForLog(error.message)}. ${error.hint}`,
      );
    throw error;
  }
  const policy = resolvePolicy(inputs, config);

  let changedInPr = false;
  let prConfigError: string | null = null;
  try {
    const mergeBase = await git.mergeBase(pr.baseSha, pr.headSha);
    changedInPr = (await git.diffRaw(mergeBase, pr.headSha)).some(
      (e) => e.newPath === CONFIG_PATH || (e.oldPath === CONFIG_PATH && e.status !== 'C'),
    );
    if (changedInPr) await readConfig(git, pr.headSha);
  } catch (error) {
    // A git failure here is reported by the lockfile diff, which runs the same commands.
    if (error instanceof ConfigError) prConfigError = error.message;
    else if (!(error instanceof GitError)) throw error;
  }
  return { policy, changedInPr, prConfigError };
}
