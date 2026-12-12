import { describe, expect, it } from 'vitest';
import { sanitizeForLog } from '../../src/report/sanitize.js';

describe('sanitizeForLog', () => {
  it('AC6.3 removes CR, LF and other control characters', () => {
    expect(sanitizeForLog('a\r\nb\u0000c\u001bd\u007fe')).toBe('abcde');
  });

  it('AC6.3 removes bidi overrides and zero-width characters', () => {
    expect(sanitizeForLog('a\u202Eb\u2066c\u200Bd\uFEFFe')).toBe('abcde');
  });

  it('AC6.3 cannot produce a workflow command from an embedded newline', () => {
    const out = sanitizeForLog('x\n::error::pwned');
    expect(out).toBe('x::error::pwned');
    expect(out.startsWith('::')).toBe(false);
  });

  it.each([
    ['::add-mask::secret', ' ::add-mask::secret'],
    ['##[error]boom', ' ##[error]boom'],
    ['\n::warning::x', ' ::warning::x'],
  ])('AC6.3 neutralises a leading command marker in %j', (input, expected) => {
    expect(sanitizeForLog(input)).toBe(expected);
  });

  it('AC6.3 truncates to 200 characters with an ellipsis', () => {
    const out = sanitizeForLog('a'.repeat(500));
    expect(Array.from(out)).toHaveLength(200);
    expect(out.endsWith('…')).toBe(true);
  });

  it('AC6.3 truncation does not split surrogate pairs', () => {
    const out = sanitizeForLog('😀'.repeat(300));
    expect(Array.from(out)).toHaveLength(200);
    expect(out).not.toMatch(/[\uD800-\uDFFF](?![\uDC00-\uDFFF])/u);
  });

  it('AC6.3 keeps ordinary text', () => {
    expect(sanitizeForLog('lodash 4.17.21 → 4.17.23')).toBe('lodash 4.17.21 → 4.17.23');
  });
});
