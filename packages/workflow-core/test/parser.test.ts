import { describe, expect, it } from 'vitest';
import {
  collectReferences,
  ExpressionSyntaxError,
  extractTemplateParts,
  parseExpression,
  topologicalSort,
} from '../src/index.js';

describe('parseExpression', () => {
  it('parses precedence, paths, calls and literals', () => {
    expect(parseExpression('1 + 2 * 3')).toEqual({
      type: 'binary',
      operator: '+',
      left: { type: 'literal', value: 1 },
      right: {
        type: 'binary',
        operator: '*',
        left: { type: 'literal', value: 2 },
        right: { type: 'literal', value: 3 },
      },
    });
    for (const source of [
      '$trigger.body["order id"][0]',
      'lower(trim($input.name)) == "ada" ? [1, 2] : { a: null, "b c": true }',
      '!$vars.done && -$input.count < 0 || $input.x ?? default($input.y, "n\\"o")',
    ])
      expect(() => parseExpression(source)).not.toThrow();
  });

  it.each([
    ['$input.__proto__', '"__proto__" is not allowed'],
    ['$input["constructor"]', '"constructor" is not allowed'],
    ['$input.prototype', '"prototype" is not allowed'],
    ['({ __proto__: 1 })', '"__proto__" is not allowed'],
    ['constructor', '"constructor" is not allowed'],
    ['eval("1")', 'Unknown function "eval"'],
    ['Function("return process")()', 'Unknown function "Function"'],
    ['$input.toString()', 'Only built-in functions can be called'],
    ['`${1}`', 'Unexpected character "`"'],
    ['a = 1', 'Unexpected character "="'],
    ['1;2', 'Unexpected character ";"'],
    ['"open', 'Unterminated string'],
    ['', 'Empty expression'],
    ['x'.repeat(1001), 'longer than 1000'],
    ['-'.repeat(40) + '1', 'nested more than 32'],
  ])('rejects %s', (source, message) => {
    expect(() => parseExpression(source)).toThrow(ExpressionSyntaxError);
    expect(() => parseExpression(source)).toThrow(message);
  });
});

describe('extractTemplateParts', () => {
  it('finds each {{ }} part', () => {
    expect(extractTemplateParts('a {{ 1 }} b {{$input}}')).toEqual([
      { source: ' 1 ', start: 2 },
      { source: '$input', start: 12 },
    ]);
    expect(extractTemplateParts('plain')).toEqual([]);
    expect(() => extractTemplateParts('{{ open')).toThrow('Missing closing');
  });
});

describe('collectReferences', () => {
  it('lists node names, unknown roots and dynamic access', () => {
    expect(
      collectReferences(parseExpression('$node["A"].output + $node.B.output + upper(x) + this.y')),
    ).toEqual({ nodes: ['A', 'B'], unknownRoots: ['x', 'this'], dynamicNodeAccess: false });
    expect(collectReferences(parseExpression('$node[$vars.n]')).dynamicNodeAccess).toBe(true);
  });
});

describe('topologicalSort', () => {
  it('orders an acyclic graph and reports cycle members', () => {
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ];
    expect(topologicalSort(['c', 'b', 'a'], edges)).toEqual({ order: ['a', 'b', 'c'], cycle: [] });
    const cyclic = [...edges, { source: 'c', target: 'b' }, { source: 'c', target: 'd' }];
    expect(topologicalSort(['a', 'b', 'c', 'd'], cyclic)).toEqual({
      order: ['a'],
      cycle: ['b', 'c'],
    });
  });
});
