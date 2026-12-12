// Prototype-safe narrowing helpers for parsed lockfile data (design D8).
// Only own properties are ever read, so `__proto__` / `constructor` keys stay data.

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function ownEntries(value: unknown): [string, unknown][] {
  if (!isRecord(value)) return [];
  return Object.keys(value).map((key) => [key, value[key]]);
}

export function own(value: unknown, key: string): unknown {
  return isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

export function getString(value: unknown, key: string): string | undefined {
  const v = own(value, key);
  return typeof v === 'string' ? v : undefined;
}

export function getBoolean(value: unknown, key: string): boolean {
  return own(value, key) === true;
}

export function getRecord(value: unknown, key: string): JsonRecord | undefined {
  const v = own(value, key);
  return isRecord(v) ? v : undefined;
}

export function getArray(value: unknown, key: string): unknown[] | undefined {
  const v = own(value, key);
  return Array.isArray(v) ? v : undefined;
}

/** Keys of an own record property, e.g. the names under `dependencies`. */
export function keysOf(value: unknown, key: string): string[] {
  const record = getRecord(value, key);
  return record ? Object.keys(record) : [];
}
