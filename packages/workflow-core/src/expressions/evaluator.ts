import { type ExpressionNode, extractTemplateParts, parseExpression } from './parser.js';

/** Expression evaluation limits (docs/engine/execution-engine.md §5.4). */
export const MAX_EVALUATION_STEPS = 10_000;
export const MAX_RESULT_BYTES = 1024 * 1024;

/** Evaluation failed: the node fails with `EXPRESSION_ERROR`. */
export class ExpressionError extends Error {
  override name = 'ExpressionError';
  constructor(
    message: string,
    readonly expression: string,
  ) {
    super(`${message} in {{${expression}}}`);
  }
}

export type ExpressionContext = Record<string, unknown>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/** Reads only own properties of plain objects and arrays, and `length` of strings. */
function readProperty(object: unknown, key: unknown): unknown {
  if (typeof key !== 'string' && typeof key !== 'number') return undefined;
  if (key === '__proto__' || key === 'prototype' || key === 'constructor') return undefined;
  if (Array.isArray(object)) {
    if (key === 'length') return object.length;
    const index = typeof key === 'number' ? key : /^\d+$/.test(key) ? Number(key) : -1;
    return Number.isInteger(index) && index >= 0 && index < object.length
      ? (object[index] as unknown)
      : undefined;
  }
  if (typeof object === 'string') return key === 'length' ? object.length : undefined;
  if (isPlainObject(object) && Object.hasOwn(object, String(key))) return object[String(key)];
  return undefined;
}

function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return Number.NaN;
}

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

type Fn = (fail: (message: string) => never, ...args: unknown[]) => unknown;

const str = (value: unknown) => toText(value);
const FUNCTIONS: Record<string, Fn> = {
  lower: (_, v) => str(v).toLowerCase(),
  upper: (_, v) => str(v).toUpperCase(),
  trim: (_, v) => str(v).trim(),
  length: (_, v) =>
    Array.isArray(v) || typeof v === 'string'
      ? v.length
      : isPlainObject(v)
        ? Object.keys(v).length
        : 0,
  contains: (_, v, part) =>
    Array.isArray(v) ? v.some((item) => equal(item, part)) : str(v).includes(str(part)),
  startsWith: (_, v, part) => str(v).startsWith(str(part)),
  endsWith: (_, v, part) => str(v).endsWith(str(part)),
  split: (_, v, separator) => str(v).split(str(separator)),
  join: (fail, v, separator) =>
    Array.isArray(v)
      ? v.map(toText).join(separator === undefined ? ',' : str(separator))
      : fail('join() needs an array'),
  replace: (_, v, search, replacement) => str(v).replaceAll(str(search), str(replacement)),
  toNumber: (_, v) => toNumber(v),
  toString: (_: unknown, v: unknown) => toText(v),
  toBoolean: (_, v) =>
    typeof v === 'string' ? !['', 'false', '0', 'no'].includes(v.trim().toLowerCase()) : !!v,
  round: (_, v, digits) => {
    const factor = 10 ** (digits === undefined ? 0 : toNumber(digits));
    return Math.round(toNumber(v) * factor) / factor;
  },
  floor: (_, v) => Math.floor(toNumber(v)),
  ceil: (_, v) => Math.ceil(toNumber(v)),
  min: (_, ...values) => Math.min(...(Array.isArray(values[0]) ? values[0] : values).map(toNumber)),
  max: (_, ...values) => Math.max(...(Array.isArray(values[0]) ? values[0] : values).map(toNumber)),
  now: () => new Date().toISOString(),
  formatDate: (fail, v) => {
    const date = new Date(typeof v === 'number' ? v : str(v));
    return Number.isNaN(date.getTime())
      ? fail('formatDate() got an invalid date')
      : date.toISOString();
  },
  parseDate: (fail, v) => {
    const time = new Date(str(v)).getTime();
    return Number.isNaN(time) ? fail('parseDate() got an invalid date') : time;
  },
  keys: (_, v) => (isPlainObject(v) ? Object.keys(v) : []),
  values: (_, v) => (isPlainObject(v) ? Object.values(v) : []),
  jsonStringify: (_, v) => JSON.stringify(v ?? null),
  jsonParse: (fail, v) => {
    try {
      return JSON.parse(str(v)) as unknown;
    } catch {
      return fail('jsonParse() got invalid JSON');
    }
  },
  default: (_, v, fallback) => (v === undefined || v === null || v === '' ? fallback : v),
  isEmpty: (_, v) =>
    v === undefined ||
    v === null ||
    v === '' ||
    (Array.isArray(v) && v.length === 0) ||
    (isPlainObject(v) && Object.keys(v).length === 0),
};

function compare(operator: string, left: unknown, right: unknown): boolean {
  const both = typeof left === 'string' && typeof right === 'string';
  const a = both ? left : toNumber(left);
  const b = both ? right : toNumber(right);
  switch (operator) {
    case '<':
      return a < b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    default:
      return a >= b;
  }
}

/** Evaluates a parsed expression against the context. Never calls into user-supplied code. */
export function evaluateAst(ast: ExpressionNode, context: ExpressionContext, source = ''): unknown {
  let steps = 0;
  const fail = (message: string): never => {
    throw new ExpressionError(message, source);
  };
  const run = (node: ExpressionNode): unknown => {
    if (++steps > MAX_EVALUATION_STEPS)
      fail(`Expression ran more than ${MAX_EVALUATION_STEPS} steps`);
    switch (node.type) {
      case 'literal':
        return node.value;
      case 'identifier':
        return Object.hasOwn(context, node.name) ? context[node.name] : undefined;
      case 'member':
        return readProperty(
          run(node.object),
          node.computed ? run(node.property) : (node.property as { value: string }).value,
        );
      case 'call': {
        const fn = Object.hasOwn(FUNCTIONS, node.callee) ? FUNCTIONS[node.callee] : undefined;
        return fn ? fn(fail, ...node.args.map(run)) : fail(`Unknown function "${node.callee}"`);
      }
      case 'unary': {
        const value = run(node.argument);
        return node.operator === '!' ? !value : -toNumber(value);
      }
      case 'binary': {
        const { operator } = node;
        if (operator === '&&') return run(node.left) ? run(node.right) : false;
        if (operator === '||') {
          const left = run(node.left);
          return left ? left : run(node.right);
        }
        if (operator === '??') {
          const left = run(node.left);
          return left ?? run(node.right);
        }
        const left = run(node.left);
        const right = run(node.right);
        switch (operator) {
          case '==':
            return equal(left, right);
          case '!=':
            return !equal(left, right);
          case '+':
            return typeof left === 'number' && typeof right === 'number'
              ? left + right
              : toText(left) + toText(right);
          case '-':
            return toNumber(left) - toNumber(right);
          case '*':
            return toNumber(left) * toNumber(right);
          case '/':
            return toNumber(left) / toNumber(right);
          case '%':
            return toNumber(left) % toNumber(right);
          default:
            return compare(operator, left, right);
        }
      }
      case 'conditional':
        return run(node.test) ? run(node.consequent) : run(node.alternate);
      case 'array':
        return node.elements.map(run);
      case 'object': {
        const result: Record<string, unknown> = {};
        for (const property of node.properties) result[property.key] = run(property.value);
        return result;
      }
    }
  };
  const result = run(ast);
  const size = result === undefined ? 0 : (JSON.stringify(result)?.length ?? 0);
  if (size > MAX_RESULT_BYTES) fail('Expression result is larger than 1 MB');
  return result;
}

/** Parses and evaluates one expression (the code between the braces). */
export function evaluateExpression(source: string, context: ExpressionContext): unknown {
  let ast: ExpressionNode;
  try {
    ast = parseExpression(source);
  } catch (error) {
    throw new ExpressionError((error as Error).message, source);
  }
  return evaluateAst(ast, context, source);
}

/**
 * Resolves one config string. A string that is exactly one `{{ ... }}` returns the raw value;
 * otherwise each part is inserted as text.
 */
export function resolveTemplate(template: string, context: ExpressionContext): unknown {
  let parts;
  try {
    parts = extractTemplateParts(template);
  } catch (error) {
    throw new ExpressionError((error as Error).message, template);
  }
  if (!parts.length) return template;
  const only = parts[0]!;
  if (parts.length === 1 && only.start === 0 && only.source.length + 4 === template.length)
    return evaluateExpression(only.source, context);
  let text = '';
  let cursor = 0;
  for (const part of parts) {
    text += template.slice(cursor, part.start) + toText(evaluateExpression(part.source, context));
    cursor = part.start + part.source.length + 4;
  }
  return text + template.slice(cursor);
}

/** Resolves every string in a config object, keeping its shape. */
export function resolveConfig(value: unknown, context: ExpressionContext): unknown {
  if (typeof value === 'string') return resolveTemplate(value, context);
  if (Array.isArray(value)) return value.map((item) => resolveConfig(item, context));
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveConfig(item, context)]),
    );
  return value;
}
