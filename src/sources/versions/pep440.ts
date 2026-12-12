// PEP 440 parsing and ordering (PyPI), for fix selection (design D8). Pure; no
// dependency. Follows the PEP 440 appendix regex (case-insensitive, implicit forms)
// and the ordering used by the reference implementation: the public version is
// compared first; the local label only breaks ties.

const MAX_CHARS = 256;
const PEP440 =
  /^\s*v?(?:(?:(\d+)!)?(\d+(?:\.\d+)*)([-_.]?(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d+)?)?((?:-(\d+))|(?:[-_.]?(post|rev|r)[-_.]?(\d+)?))?([-_.]?(dev)[-_.]?(\d+)?)?)(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?\s*$/i;

type PreLetter = 'a' | 'b' | 'rc';

export interface Pep440 {
  epoch: bigint;
  /** Release segments with trailing zeros removed. */
  release: bigint[];
  pre: [PreLetter, bigint] | null;
  post: bigint | null;
  dev: bigint | null;
  /** Local label segments (numeric as bigint), or null. */
  local: (bigint | string)[] | null;
}

function preLetter(raw: string): PreLetter {
  const l = raw.toLowerCase();
  if (l === 'a' || l === 'alpha') return 'a';
  if (l === 'b' || l === 'beta') return 'b';
  return 'rc'; // c, rc, pre, preview
}

export function parsePep440(value: string): Pep440 | null {
  if (value.length === 0 || value.length > MAX_CHARS) return null;
  const m = PEP440.exec(value);
  if (!m) return null;
  const release = (m[2] ?? '').split('.').map((p) => BigInt(p));
  while (release.length > 1 && release.at(-1) === 0n) release.pop();
  const postNumber = m[7] ?? m[9];
  return {
    epoch: BigInt(m[1] ?? 0),
    release,
    pre: m[4] === undefined ? null : [preLetter(m[4]), BigInt(m[5] ?? 0)],
    post: m[6] === undefined ? null : BigInt(postNumber ?? 0),
    dev: m[10] === undefined ? null : BigInt(m[12] ?? 0),
    local:
      m[13] === undefined
        ? null
        : m[13]
            .toLowerCase()
            .split(/[-_.]/)
            .map((s) => (/^\d+$/.test(s) ? BigInt(s) : s)),
  };
}

function cmp(a: bigint | number | string, b: bigint | number | string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const PRE_RANK: Record<PreLetter, number> = { a: 0, b: 1, rc: 2 };
const NEG = Number.NEGATIVE_INFINITY;
const POS = Number.POSITIVE_INFINITY;

/** Sort key for the pre-release slot (dev-only releases sort before any pre-release). */
function preKey(v: Pep440): [number, bigint] {
  if (v.pre === null && v.post === null && v.dev !== null) return [NEG, 0n];
  if (v.pre === null) return [POS, 0n];
  return [PRE_RANK[v.pre[0]], v.pre[1]];
}

function compareLocal(a: Pep440['local'], b: Pep440['local']): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? '';
    const y = b[i] ?? '';
    if (typeof x === 'bigint' && typeof y === 'bigint') {
      if (x !== y) return cmp(x, y);
    } else if (typeof x === 'bigint') {
      return 1; // numeric segments sort after alphanumeric ones
    } else if (typeof y === 'bigint') {
      return -1;
    } else if (x !== y) {
      return cmp(x, y);
    }
  }
  return a.length - b.length;
}

export function comparePep440(a: Pep440, b: Pep440): number {
  let c = cmp(a.epoch, b.epoch);
  if (c !== 0) return c;
  const n = Math.max(a.release.length, b.release.length);
  for (let i = 0; i < n; i++) {
    c = cmp(a.release[i] ?? 0n, b.release[i] ?? 0n);
    if (c !== 0) return c;
  }
  const [pa, pna] = preKey(a);
  const [pb, pnb] = preKey(b);
  c = cmp(pa, pb) || cmp(pna, pnb);
  if (c !== 0) return c;
  c = cmp(a.post ?? NEG, b.post ?? NEG);
  if (c !== 0) return c;
  c = cmp(a.dev ?? POS, b.dev ?? POS);
  if (c !== 0) return c;
  return compareLocal(a.local, b.local);
}
