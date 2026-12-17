import { NodeError } from '@flowforge/node-sdk';

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** Text form of a value: strings as-is, other values as JSON, missing as ''. */
export function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Thrown when a resolved config value cannot be used; never retried. */
export function invalidInput(message: string): NodeError {
  return new NodeError('INVALID_INPUT', message);
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/** Splits `a.b.0.c` into keys, refusing prototype-polluting names. */
export function pathKeys(path: string): string[] {
  const keys = path.split('.');
  if (keys.some((key) => key === '' || FORBIDDEN_KEYS.has(key)))
    throw invalidInput(`"${path}" is not a valid output path.`);
  return keys;
}

/** Sets `value` at a dotted path, creating plain objects (or arrays for numeric keys). */
export function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = pathKeys(path);
  let current: Record<string, unknown> | unknown[] = target;
  for (const [index, key] of keys.entries()) {
    const container = current as Record<string, unknown>;
    if (index === keys.length - 1) {
      container[key] = value;
      return;
    }
    const next = container[key];
    if (next === null || typeof next !== 'object')
      container[key] = /^\d+$/.test(keys[index + 1]!) ? [] : {};
    current = container[key] as Record<string, unknown>;
  }
}
