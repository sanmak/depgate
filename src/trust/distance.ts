// Optimal-string-alignment Damerau–Levenshtein distance (M3 design D8): insert,
// delete, substitute, and swap of two adjacent characters, each costing 1, with no
// substring edited twice. Banded and early-exiting at `limit`, so checking one name
// against a 5 000-name list stays cheap (M3-AC6.9). Built in; no dependency.

/** Limit for a pair: 1 when the shorter name has at most 4 characters, else 2 (SPEC §5). */
export function limitFor(a: string, b: string): number {
  return Math.min(a.length, b.length) <= 4 ? 1 : 2;
}

/**
 * OSA distance between `a` and `b`, or `limit + 1` as soon as it must exceed
 * `limit`. Names are ASCII (validated by M1 and the popular-list schema), so
 * UTF-16 code units are characters.
 */
// Scratch rows reused across calls (names are short; grown on demand).
let rowA = new Int32Array(64);
let rowB = new Int32Array(64);
let rowC = new Int32Array(64);

export function osaDistance(a: string, b: string, limit: number): number {
  const over = limit + 1;
  if (Math.abs(a.length - b.length) > limit) return over;
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (rowA.length < m + 1) {
    rowA = new Int32Array(m + 1);
    rowB = new Int32Array(m + 1);
    rowC = new Int32Array(m + 1);
  }
  let prev2 = rowA;
  let prev = rowB;
  let cur = rowC;
  for (let j = 0; j <= m; j++) {
    prev[j] = j;
    prev2[j] = 0;
  }
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const bj = b.charCodeAt(j - 1);
      const cost = ai === bj ? 0 : 1;
      let v = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj) {
        v = Math.min(v, (prev2[j - 2] as number) + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return over;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  const d = prev[m] as number;
  return d > limit ? over : d;
}
