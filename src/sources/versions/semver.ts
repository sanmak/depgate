// Strict SemVer 2.0.0 parsing and precedence (npm), for fix selection (design D8).
// Pure; no dependency. Numbers compare as BigInt so huge components stay exact.

const MAX_CHARS = 256;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

export interface Semver {
  release: [bigint, bigint, bigint];
  /** Pre-release identifiers; empty for a release. Numeric ones as bigint. */
  pre: (bigint | string)[];
}

export function parseSemver(value: string): Semver | null {
  if (value.length === 0 || value.length > MAX_CHARS) return null;
  const m = SEMVER.exec(value);
  if (!m) return null;
  const pre =
    m[4] === undefined ? [] : m[4].split('.').map((p) => (/^\d+$/.test(p) ? BigInt(p) : p));
  return { release: [BigInt(m[1] ?? 0), BigInt(m[2] ?? 0), BigInt(m[3] ?? 0)], pre };
}

function compareBig(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareIdentifier(a: bigint | string, b: bigint | string): number {
  if (typeof a === 'bigint' && typeof b === 'bigint') return compareBig(a, b);
  if (typeof a === 'bigint') return -1; // numeric < alphanumeric (§11.4.3)
  if (typeof b === 'bigint') return 1;
  return a < b ? -1 : a > b ? 1 : 0; // ASCII order
}

/** SemVer §11 precedence; build metadata is ignored. */
export function compareSemver(a: Semver, b: Semver): number {
  for (let i = 0; i < 3; i++) {
    const c = compareBig(a.release[i] ?? 0n, b.release[i] ?? 0n);
    if (c !== 0) return c;
  }
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  const n = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < n; i++) {
    const c = compareIdentifier(a.pre[i] ?? '', b.pre[i] ?? '');
    if (c !== 0) return c;
  }
  return a.pre.length - b.pre.length;
}
