// The only entry points for structured-text parsing of lockfiles (SPEC §9).
// YAML: core schema, no tags of any kind, no anchors/aliases, no merge keys,
// unique keys. Anything unusual is rejected rather than interpreted.

import { SafeParseError, firstLine, parseJsonSafe } from './safe-json.js';
import { parse as parseToml } from 'smol-toml';
import { Lexer, isAlias, isMap, isNode, isPair, isScalar, parseDocument, visit } from 'yaml';

/** Real lockfiles nest ~4 deep. yaml's composer is superlinear on deep flow nesting. */
const MAX_FLOW_DEPTH = 64;
const MAX_INDENT = 256;

export { SafeParseError, parseJsonSafe };
const reason = firstLine;

/**
 * Linear pre-pass using yaml's own Lexer (same tokenisation as the parser), so
 * quoted brackets and comments are not miscounted. Rejects deep flow nesting and
 * deep indentation before the composer, which takes minutes on ~100 KB of
 * `{a: {a: …}}` and cannot be interrupted (design D4).
 */
function assertShallow(text: string): void {
  let depth = 0;
  for (const token of new Lexer().lex(text)) {
    if (token === '{' || token === '[') {
      depth++;
      if (depth > MAX_FLOW_DEPTH)
        throw new SafeParseError(`YAML nesting deeper than ${MAX_FLOW_DEPTH}`);
    } else if (token === '}' || token === ']') {
      depth = Math.max(0, depth - 1);
    }
  }
  let lineStart = 0;
  while (lineStart < text.length) {
    let i = lineStart;
    while (text.charCodeAt(i) === 0x20) i++;
    if (i - lineStart > MAX_INDENT)
      throw new SafeParseError(`YAML indentation deeper than ${MAX_INDENT} columns`);
    const next = text.indexOf('\n', i);
    lineStart = next === -1 ? text.length : next + 1;
  }
}

export function parseYamlSafe(text: string): unknown {
  try {
    assertShallow(text);
    const doc = parseDocument(text, {
      schema: 'core',
      customTags: [],
      merge: false,
      // yaml's uniqueKeys check is quadratic (40k keys: 32 s); duplicates are
      // detected below in linear time instead.
      uniqueKeys: false,
      prettyErrors: false,
      strict: true,
    });
    const problem = doc.errors[0] ?? doc.warnings[0];
    if (problem) throw new SafeParseError(`invalid YAML: ${reason(problem)}`);

    visit(doc, (key, node) => {
      if (isAlias(node)) throw new SafeParseError('YAML aliases are not allowed');
      if (isNode(node)) {
        if (node.tag !== undefined)
          throw new SafeParseError(`YAML tags are not allowed (${node.tag})`);
        if (node.anchor !== undefined) throw new SafeParseError('YAML anchors are not allowed');
      }
      if (isMap(node)) {
        const seen = new Set<string>();
        for (const item of node.items) {
          if (!isScalar(item.key)) throw new SafeParseError('YAML complex keys are not allowed');
          const k = String(item.key.value);
          if (seen.has(k)) throw new SafeParseError(`duplicate YAML key: ${k.slice(0, 80)}`);
          seen.add(k);
        }
      }
      if (isPair(node) && isScalar(node.key) && node.key.value === '<<') {
        throw new SafeParseError('YAML merge keys are not allowed');
      }
      return undefined;
    });

    return doc.toJS({ maxAliasCount: 0 }) as unknown;
  } catch (error) {
    if (error instanceof SafeParseError) throw error;
    throw new SafeParseError(`invalid YAML: ${reason(error)}`);
  }
}

/**
 * TOML (poetry.lock, uv.lock, pyproject.toml). smol-toml rejects duplicate keys and
 * tables and caps inline nesting; the cap is lowered to match the YAML guard.
 */
export function parseTomlSafe(text: string): unknown {
  try {
    return parseToml(text, { maxDepth: MAX_FLOW_DEPTH, integersAsBigInt: false }) as unknown;
  } catch (error) {
    throw new SafeParseError(`invalid TOML: ${reason(error)}`);
  }
}
