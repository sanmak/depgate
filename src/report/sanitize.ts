// Sanitisation of untrusted strings (package names, versions, paths, registry
// metadata) before they reach any output. M1 ships only the log sanitiser; M5
// adds Markdown/HTML rendering here (SPEC §8).

const MAX_LOG_CHARS = 200;

/** Control, format (bidi, zero-width, BOM) and lone-surrogate characters. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}]/gu;

/**
 * Makes an untrusted string safe for one Actions log line (AC6.3): no line
 * breaks or invisible characters, at most 200 characters, and never starting
 * with a workflow-command marker (`::` or `##[`). Callers also prefix every
 * line with fixed text.
 */
export function sanitizeForLog(value: string): string {
  const cleaned = value.replace(UNSAFE, '');
  const chars = Array.from(cleaned);
  const truncated =
    chars.length > MAX_LOG_CHARS ? `${chars.slice(0, MAX_LOG_CHARS - 1).join('')}…` : cleaned;
  return /^(?:::|##\[)/.test(truncated) ? ` ${truncated}` : truncated;
}
