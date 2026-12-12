// Size, entry and time caps (SPEC §9). Every number here is a security boundary:
// change it only with a DECISIONS.md entry.

export const MAX_LOCKFILE_BYTES = 50 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;
export const MAX_EVENT_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
export const MAX_LOCKFILES = 100;
export const MAX_ENTRIES = 250_000;
export const MAX_FIELD_CHARS = 1024;
export const PARSE_BUDGET_MS = 10_000;
export const TOTAL_PARSE_BUDGET_MS = 30_000;

/** How often (in ticks) the per-file budget reads the clock. */
const CHECK_EVERY = 1_000;

export type Clock = () => number;

export class ParseTimeout extends Error {
  override name = 'ParseTimeout';
}

export class TooManyEntries extends Error {
  override name = 'TooManyEntries';
}

/**
 * Cooperative per-file budget (design D4). Parsers call `entry()` once per
 * package entry and `tick()` inside any other loop. A single library call
 * (JSON.parse, yaml, smol-toml) cannot be interrupted; the size cap bounds it.
 */
export class ParseBudget {
  private readonly deadline: number;
  private ticks = 0;
  private entries = 0;

  constructor(
    budgetMs: number,
    private readonly clock: Clock = Date.now,
    private readonly maxEntries: number = MAX_ENTRIES,
  ) {
    this.deadline = clock() + budgetMs;
  }

  tick(): void {
    this.ticks++;
    if (this.ticks % CHECK_EVERY === 0) this.check();
  }

  entry(): void {
    this.entries++;
    if (this.entries > this.maxEntries) {
      throw new TooManyEntries(`more than ${this.maxEntries} entries`);
    }
    this.tick();
  }

  check(): void {
    if (this.clock() > this.deadline) throw new ParseTimeout('parse budget exceeded');
  }
}

/** Cross-file budget (AC5.9): total bytes read and total parse time. */
export class AggregateBudget {
  private readonly start: number;
  private bytes = 0;
  private refused = false;

  constructor(
    private readonly maxBytes: number = MAX_TOTAL_BYTES,
    private readonly maxMs: number = TOTAL_PARSE_BUDGET_MS,
    private readonly clock: Clock = Date.now,
  ) {
    this.start = clock();
  }

  /** Reserves `n` bytes; returns false (and marks the budget exhausted) if they do not fit. */
  reserveBytes(n: number): boolean {
    if (this.refused || this.bytes + n > this.maxBytes) {
      this.refused = true;
      return false;
    }
    this.bytes += n;
    return true;
  }

  remainingMs(): number {
    return Math.max(0, this.maxMs - (this.clock() - this.start));
  }

  exhausted(): boolean {
    return this.refused || this.remainingMs() === 0;
  }
}

/** Strips a leading BOM and normalises CRLF / CR line endings to LF (AC3.9). */
export function normaliseText(text: string): string {
  const noBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return noBom.replace(/\r\n?/g, '\n');
}
