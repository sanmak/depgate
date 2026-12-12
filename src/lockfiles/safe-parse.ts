// The only entry points for structured-text parsing of lockfiles (SPEC §9).
// YAML: core schema, no tags of any kind, no anchors/aliases, no merge keys,
// unique keys. Anything unusual is rejected rather than interpreted.

import { isAlias, isNode, isPair, isScalar, parseDocument, visit } from 'yaml';

export class SafeParseError extends Error {
  override name = 'SafeParseError';
}

function reason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n')[0]?.slice(0, 160) ?? 'parse error';
}

export function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SafeParseError(`invalid JSON: ${reason(error)}`);
  }
}

export function parseYamlSafe(text: string): unknown {
  try {
    const doc = parseDocument(text, {
      schema: 'core',
      customTags: [],
      merge: false,
      uniqueKeys: true,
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
