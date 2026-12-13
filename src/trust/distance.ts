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
export function osaDistance(a: string, b: string, limit: number): number {
  const over = limit + 1;
  if (Math.abs(a.length - b.length) > limit) return over;
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  let prev2 = new Array<number>(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  let cur = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= m; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(
        (prev[j] ?? over) + 1,
        (cur[j - 1] ?? over) + 1,
        (prev[j - 1] ?? over) + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        v = Math.min(v, (prev2[j - 2] ?? over) + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > limit) return over;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  const d = prev[m] ?? over;
  return d > limit ? over : d;
}
