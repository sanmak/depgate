import { describe, expect, it } from 'vitest';
import {
  AggregateBudget,
  MAX_ENTRIES,
  ParseBudget,
  ParseTimeout,
  TooManyEntries,
  normaliseText,
} from '../../src/lockfiles/limits.js';

function fakeClock(start = 0) {
  let now = start;
  const clock = () => now;
  return {
    clock,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('normaliseText', () => {
  it('AC3.9 strips a leading BOM and converts CRLF and lone CR to LF', () => {
    expect(normaliseText('\uFEFFa\r\nb\rc\nd')).toBe('a\nb\nc\nd');
  });

  it('AC3.9 leaves LF text unchanged', () => {
    expect(normaliseText('a\nb\n')).toBe('a\nb\n');
  });
});

describe('ParseBudget', () => {
  it('AC5.5 throws ParseTimeout once the deadline has passed (checked every 1000 ticks)', () => {
    const { clock, advance } = fakeClock();
    const budget = new ParseBudget(10_000, clock);
    for (let i = 0; i < 5_000; i++) budget.tick();
    advance(10_001);
    expect(() => {
      for (let i = 0; i < 1_000; i++) budget.tick();
    }).toThrow(ParseTimeout);
  });

  it('AC5.5 check() tests the clock immediately', () => {
    const { clock, advance } = fakeClock();
    const budget = new ParseBudget(100, clock);
    budget.check();
    advance(101);
    expect(() => budget.check()).toThrow(ParseTimeout);
  });

  it('AC5.4 entry() throws TooManyEntries past the entry cap', () => {
    const budget = new ParseBudget(60_000, () => 0, 3);
    budget.entry();
    budget.entry();
    budget.entry();
    expect(() => budget.entry()).toThrow(TooManyEntries);
  });

  it('AC5.4 default entry cap is 250 000', () => {
    expect(MAX_ENTRIES).toBe(250_000);
  });
});

describe('AggregateBudget', () => {
  it('AC5.9 refuses reads that would exceed the byte cap', () => {
    const budget = new AggregateBudget(100, 30_000, () => 0);
    expect(budget.reserveBytes(60)).toBe(true);
    expect(budget.exhausted()).toBe(false);
    expect(budget.reserveBytes(50)).toBe(false);
  });

  it('AC5.9 stops all further reads after the first refusal', () => {
    const budget = new AggregateBudget(100, 30_000, () => 0);
    budget.reserveBytes(90);
    expect(budget.reserveBytes(20)).toBe(false);
    expect(budget.reserveBytes(5)).toBe(false);
  });

  it('AC5.9 reports exhaustion once total parse time is used up', () => {
    const { clock, advance } = fakeClock();
    const budget = new AggregateBudget(100, 30_000, clock);
    expect(budget.remainingMs()).toBe(30_000);
    advance(29_000);
    expect(budget.remainingMs()).toBe(1_000);
    advance(2_000);
    expect(budget.remainingMs()).toBe(0);
    expect(budget.exhausted()).toBe(true);
  });

  it('AC5.9 is exhausted after a refused byte reservation', () => {
    const budget = new AggregateBudget(10, 30_000, () => 0);
    budget.reserveBytes(11);
    expect(budget.exhausted()).toBe(true);
  });
});
