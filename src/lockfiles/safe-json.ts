// JSON half of the safe parsers, kept free of the yaml dependency so the main
// bundle (event payload, worker host) does not include a YAML parser.

export class SafeParseError extends Error {
  override name = 'SafeParseError';
}

export function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n')[0]?.slice(0, 160) ?? 'parse error';
}

export function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SafeParseError(`invalid JSON: ${firstLine(error)}`);
  }
}
