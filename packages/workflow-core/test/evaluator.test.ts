import { describe, expect, it } from 'vitest';
import {
  evaluateAst,
  evaluateExpression,
  ExpressionError,
  resolveConfig,
  resolveTemplate,
} from '../src/index.js';

const context = {
  $input: { name: '  Ada  ', count: 3, items: [1, 2, 3], nested: { a: { b: 'deep' } }, empty: '' },
  $trigger: { body: { id: 42 } },
  $node: { Fetch: { output: { ok: true } } },
  $vars: { prefix: 'x' },
};
const run = (source: string) => evaluateExpression(source, context);

describe('evaluateExpression', () => {
  it.each([
    ['$input.count + 2', 5],
    ['"a" + 1', 'a1'],
    ['$input.count * 2 - 1', 5],
    ['$input.count / 2', 1.5],
    ['$input.count % 2', 1],
    ['-$input.count', -3],
    ['!$input.empty', true],
    ['$input.count > 2 && $input.count <= 3', true],
    ['$input.count < 1 || "fallback"', 'fallback'],
    ['$input.missing ?? "default"', 'default'],
    ['$input.count >= 4 ? "big" : "small"', 'small'],
    ['"b" > "a"', true],
    ['$input.items == [1, 2, 3]', true],
    ['$input.items != [1]', true],
    ['$input.items[1]', 2],
    ['$input.items["0"]', 1],
    ['$input.items.length', 3],
    ['$input.name.length', 7],
    ['$input.nested.a["b"]', 'deep'],
    ['$node["Fetch"].output.ok', true],
    ['$trigger.body.id', 42],
    ['{ a: $vars.prefix, "b c": [null, false] }', { a: 'x', 'b c': [null, false] }],
    ['$input.missing.deeper', undefined],
    ['$input.items[9]', undefined],
    ['unknownRoot', undefined],
  ])('%s', (source, expected) => {
    expect(run(source)).toEqual(expected);
  });

  it.each([
    ['lower("AB")', 'ab'],
    ['upper("ab")', 'AB'],
    ['trim($input.name)', 'Ada'],
    ['length($input.items)', 3],
    ['length({ a: 1 })', 1],
    ['length(5)', 0],
    ['contains($input.items, 2)', true],
    ['contains("hello", "ell")', true],
    ['startsWith("hello", "he")', true],
    ['endsWith("hello", "lo")', true],
    ['split("a,b", ",")', ['a', 'b']],
    ['join(["a", "b"], "-")', 'a-b'],
    ['join([1, 2])', '1,2'],
    ['replace("a.b.c", ".", "/")', 'a/b/c'],
    ['toNumber("4.5")', 4.5],
    ['toNumber(true)', 1],
    ['toString({ a: 1 })', '{"a":1}'],
    ['toBoolean("false")', false],
    ['toBoolean("yes")', true],
    ['toBoolean(0)', false],
    ['round(2.345, 2)', 2.35],
    ['round(2.5)', 3],
    ['floor(2.7)', 2],
    ['ceil(2.1)', 3],
    ['min(3, 1, 2)', 1],
    ['max([3, 1, 2])', 3],
    ['formatDate(0)', '1970-01-01T00:00:00.000Z'],
    ['parseDate("1970-01-01T00:00:01Z")', 1000],
    ['keys({ a: 1, b: 2 })', ['a', 'b']],
    ['values({ a: 1 })', [1]],
    ['keys(5)', []],
    ['values(5)', []],
    ['jsonStringify({ a: [1] })', '{"a":[1]}'],
    ['jsonParse("[1,2]")', [1, 2]],
    ['default($input.empty, "x")', 'x'],
    ['default("set", "x")', 'set'],
    ['isEmpty([])', true],
    ['isEmpty({ a: 1 })', false],
  ])('function %s', (source, expected) => {
    expect(run(source)).toEqual(expected);
  });

  it('now() returns an ISO date', () => {
    expect(String(run('now()'))).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it.each([
    'join("not an array")',
    'formatDate("not a date")',
    'parseDate("not a date")',
    'jsonParse("{bad")',
  ])('reports a function error for %s', (source) => {
    expect(() => run(source)).toThrow(ExpressionError);
  });
});

describe('expression safety (R6)', () => {
  it.each([
    '$input.__proto__',
    '$input["__proto__"]',
    '$input.constructor',
    '$input["constructor"]',
    '$input.prototype',
    'constructor',
    '$input.toString()',
    'eval("process.exit(1)")',
    'Function("return this")()',
    'require("fs")',
    'import("fs")',
    '`${process.env}`',
    '$input; process.exit(1)',
    'a = 1',
    'x'.repeat(1001),
    '-'.repeat(40) + '1',
  ])('rejects %s', (source) => {
    expect(() => run(source)).toThrow(ExpressionError);
  });

  it('never reads inherited properties or prototype members', () => {
    expect(run('$input.hasOwnProperty')).toBeUndefined();
    expect(run('$input.items.map')).toBeUndefined();
    expect(run('"abc".toUpperCase')).toBeUndefined();
    expect(run('$input[$vars.missing]')).toBeUndefined();
    expect(run('globalThis')).toBeUndefined();
    expect(run('globalThis.process')).toBeUndefined();
    expect(() => evaluateExpression('$x["__proto__"]', { $x: {} })).toThrow('not allowed');
  });

  it('does not read properties of class instances', () => {
    expect(evaluateExpression('$d.getTime', { $d: new Date(0) })).toBeUndefined();
    expect(evaluateExpression('$m.size', { $m: new Map() })).toBeUndefined();
  });

  it('enforces the 10,000 step limit', () => {
    // A 1,000-character expression cannot reach the limit; it guards hand-built or future ASTs.
    const literal = { type: 'literal', value: 1 } as const;
    const ast = { type: 'array', elements: Array.from({ length: 10_000 }, () => literal) } as const;
    expect(() => evaluateAst({ ...ast, elements: ast.elements.slice(1) }, {})).not.toThrow();
    expect(() => evaluateAst(ast, {}, 'big')).toThrow('more than 10000 steps');
  });

  it('rejects results over 1 MB', () => {
    const huge = 'x'.repeat(600_000);
    expect(() => evaluateExpression('$s + $s', { $s: huge })).toThrow('larger than 1 MB');
  });
});

describe('resolveTemplate and resolveConfig', () => {
  it('keeps the raw value for a single expression and builds text otherwise', () => {
    expect(resolveTemplate('{{ $input.count }}', context)).toBe(3);
    expect(
      resolveTemplate('Count: {{ $input.count }}, ok {{ $node["Fetch"].output }}', context),
    ).toBe('Count: 3, ok {"ok":true}');
    expect(resolveTemplate('none: {{ $input.missing }}{{ null }}', context)).toBe('none: ');
    expect(resolveTemplate('plain', context)).toBe('plain');
    expect(() => resolveTemplate('{{ open', context)).toThrow(ExpressionError);
  });

  it('resolves strings at any depth and keeps other values', () => {
    expect(
      resolveConfig(
        { a: ['{{ $input.count }}', 2, null], b: { c: 'x{{ $vars.prefix }}' } },
        context,
      ),
    ).toEqual({ a: [3, 2, null], b: { c: 'xx' } });
  });
});
