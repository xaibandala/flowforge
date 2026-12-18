export const REDACTED = '[REDACTED]';

/** Shorter values would redact ordinary words; credential schemas require real secrets. */
const MIN_SECRET_LENGTH = 4;

/**
 * Secret values in use by each running execution (R7). Everything the worker stores or emits
 * for that execution passes through `redact`, which replaces each secret, wherever it appears
 * in a string, with [REDACTED]. Covers a secret echoed back by an API, put in a log message,
 * or quoted in an error.
 */
export class SecretRedactor {
  private readonly secrets = new Map<string, string[]>();

  add(executionId: string, values: Iterable<string>): void {
    const current = new Set(this.secrets.get(executionId) ?? []);
    for (const value of values) if (value.length >= MIN_SECRET_LENGTH) current.add(value);
    // Longest first, so a secret containing another is replaced whole.
    this.secrets.set(
      executionId,
      [...current].sort((a, b) => b.length - a.length),
    );
  }

  has(executionId: string): boolean {
    return this.secrets.has(executionId);
  }

  redact<T>(executionId: string, value: T): T {
    const secrets = this.secrets.get(executionId);
    return secrets?.length ? (redactValue(value, secrets) as T) : value;
  }

  clear(executionId: string): void {
    this.secrets.delete(executionId);
  }
}

export function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') {
    let result = value;
    for (const secret of secrets)
      if (result.includes(secret)) result = result.split(secret).join(REDACTED);
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) copy[key] = redactValue(item, secrets);
    return copy;
  }
  return value;
}
