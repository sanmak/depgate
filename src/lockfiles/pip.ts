// requirements*.txt with exact pins (AC3.4, AC3.5). Only `name==version` and
// `name===version` are packages; everything else is counted as unpinned so it
// is visible ("could not verify"), never silently ignored.

import type { LockfileParser, ParseBudgetLike, ParseInput, ParsedLockfile } from '../types.js';
import { PackageCollector } from './collector.js';
import { classifyPypiIndex, normalisePypiName } from './names.js';

// Name capture is permissive on purpose: the collector validates names, so a
// homoglyph name is reported as invalid-entry rather than hidden as "unpinned".
const PIN = /^([^\s[\]=<>!~;@,]+)\s*(?:\[[^\]]*\])?\s*===?\s*([^\s,;*]+)$/;
const INDEX = /^(?:-i|--index-url)(?:\s+|=)(\S+)/;
const EXTRA_INDEX = /^(?:--extra-index-url|--find-links|-f)(?:\s|=|$)/;
const UNPINNED_OPTIONS = /^(?:-r|-c|-e|--requirement|--constraint|--editable)(?:\s|=|$)/;

interface Line {
  text: string;
  /** Items of a pip-compile `# via` annotation attached to this requirement. */
  via: string[] | null;
}

/** Joins `\` continuations and attaches `# via` comments to the preceding requirement. */
function logicalLines(content: string, budget: ParseBudgetLike): Line[] {
  const lines: Line[] = [];
  let pending = '';
  let viaOpen = false;
  for (const raw of content.split('\n')) {
    budget.tick();
    const trimmed = raw.trim();
    if (pending !== '') {
      pending += ` ${trimmed}`;
      if (!pending.endsWith('\\')) {
        lines.push({ text: pending.replace(/\\(?=\s)/g, ' '), via: null });
        pending = '';
      } else {
        pending = pending.slice(0, -1).trimEnd();
      }
      continue;
    }
    if (trimmed.startsWith('#')) {
      const comment = trimmed.slice(1).trim();
      const last = lines.at(-1);
      const via = /^via(?:\s+(.*))?$/.exec(comment);
      if (via && last) {
        last.via = via[1] ? via[1].split(',').map((s) => s.trim()) : [];
        viaOpen = !via[1];
      } else if (viaOpen && last?.via && raw.trimStart().startsWith('#   ')) {
        last.via.push(comment);
      } else {
        viaOpen = false;
      }
      continue;
    }
    viaOpen = false;
    if (trimmed === '') continue;
    if (trimmed.endsWith('\\')) {
      pending = trimmed.slice(0, -1).trimEnd();
      continue;
    }
    lines.push({ text: trimmed, via: null });
  }
  if (pending !== '') lines.push({ text: pending, via: null });
  return lines;
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const out = new PackageCollector(input.path, 'PyPI', budget);
  const lines = logicalLines(input.content, budget);

  let registry: string | null = null;
  let extraIndex = false;
  let unpinned = 0;
  let firstUnpinned = '';
  const seen = new Map<string, Set<string>>();

  for (const line of lines) {
    // Drop inline comments and per-requirement options (--hash=…).
    const text = line.text
      .replace(/\s+#.*$/, '')
      .replace(/\s--hash[=\s]\S+/g, '')
      .trim();
    const index = INDEX.exec(text);
    if (index?.[1]) {
      registry = classifyPypiIndex(index[1]);
      continue;
    }
    if (EXTRA_INDEX.test(text)) {
      extraIndex = true;
      continue;
    }
    if (text.startsWith('-') && !UNPINNED_OPTIONS.test(text)) continue; // e.g. --trusted-host, --no-binary

    const requirement = text.split(';')[0]?.trim() ?? '';
    const pin = PIN.exec(requirement);
    if (!pin?.[1] || !pin[2]) {
      unpinned++;
      if (unpinned === 1) firstUnpinned = text.slice(0, 80);
      continue;
    }

    const [, name, version] = pin;
    const key = normalisePypiName(name);
    const versions = seen.get(key) ?? new Set<string>();
    if (versions.has(version)) continue;
    if (versions.size > 0) {
      out.note(
        'invalid-entry',
        'unverified',
        `conflicting pins for ${name}: ${[...versions, version].join(', ')}`,
      );
    }
    versions.add(version);
    seen.set(key, versions);

    const direct = line.via === null || line.via.some((item) => item.startsWith('-r '));
    out.add({ name, version, direct, scope: 'unknown', origin: 'registry', registry });
  }

  if (unpinned > 0) {
    out.note(
      'unpinned',
      'unverified',
      `${unpinned} line${unpinned === 1 ? '' : 's'} not exact pins (==) and not checked, first: ${firstUnpinned}`,
    );
  }
  if (extraIndex) {
    out.note(
      'extra-index-url',
      'degraded',
      '--extra-index-url / --find-links adds a second package source',
    );
  }
  return out.result('requirements');
}

export const pipParser: LockfileParser = { family: 'requirements', ecosystem: 'PyPI', parse };
