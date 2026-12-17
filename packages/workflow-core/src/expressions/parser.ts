/**
 * Expression language parser (docs/engine/execution-engine.md §5.4). Builds an AST only;
 * the evaluator comes in Phase 6. Nothing here uses eval, Function or vm (risk R6).
 */

export const MAX_EXPRESSION_LENGTH = 1_000;
export const MAX_AST_DEPTH = 32;

export const EXPRESSION_FUNCTIONS = new Set([
  'lower',
  'upper',
  'trim',
  'length',
  'contains',
  'startsWith',
  'endsWith',
  'split',
  'join',
  'replace',
  'toNumber',
  'toString',
  'toBoolean',
  'round',
  'floor',
  'ceil',
  'min',
  'max',
  'now',
  'formatDate',
  'parseDate',
  'keys',
  'values',
  'jsonStringify',
  'jsonParse',
  'default',
  'isEmpty',
]);

export const EXPRESSION_ROOTS = new Set([
  '$trigger',
  '$input',
  '$node',
  '$vars',
  '$execution',
  '$workflow',
]);

const FORBIDDEN_PROPERTIES = new Set(['__proto__', 'prototype', 'constructor']);

export type ExpressionNode =
  | { type: 'literal'; value: string | number | boolean | null }
  | { type: 'identifier'; name: string }
  | { type: 'member'; object: ExpressionNode; property: ExpressionNode; computed: boolean }
  | { type: 'call'; callee: string; args: ExpressionNode[] }
  | { type: 'unary'; operator: '!' | '-'; argument: ExpressionNode }
  | { type: 'binary'; operator: string; left: ExpressionNode; right: ExpressionNode }
  | {
      type: 'conditional';
      test: ExpressionNode;
      consequent: ExpressionNode;
      alternate: ExpressionNode;
    }
  | { type: 'array'; elements: ExpressionNode[] }
  | { type: 'object'; properties: { key: string; value: ExpressionNode }[] };

export class ExpressionSyntaxError extends Error {
  override name = 'ExpressionSyntaxError';
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message);
  }
}

type Token =
  | { kind: 'number'; value: number; start: number }
  | { kind: 'string'; value: string; start: number }
  | { kind: 'identifier'; value: string; start: number }
  | { kind: 'punctuator'; value: string; start: number }
  | { kind: 'end'; start: number };

const PUNCTUATORS = [
  '??',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  ',',
  '.',
  ':',
  '?',
  '<',
  '>',
  '!',
  '+',
  '-',
  '*',
  '/',
  '%',
];
const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  '\\': '\\',
  "'": "'",
  '"': '"',
};

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index]!;
    if (/\s/.test(character)) {
      index++;
      continue;
    }
    const start = index;
    if (/[0-9]/.test(character)) {
      const match = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(source.slice(index))!;
      tokens.push({ kind: 'number', value: Number(match[0]), start });
      index += match[0].length;
      continue;
    }
    if (/[A-Za-z_$]/.test(character)) {
      const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(index))!;
      tokens.push({ kind: 'identifier', value: match[0], start });
      index += match[0].length;
      continue;
    }
    if (character === '"' || character === "'") {
      let value = '';
      index++;
      for (;;) {
        const next = source[index];
        if (next === undefined) throw new ExpressionSyntaxError('Unterminated string', start);
        index++;
        if (next === character) break;
        if (next === '\\') {
          const escaped = source[index++];
          if (escaped === undefined || !(escaped in ESCAPES))
            throw new ExpressionSyntaxError('Invalid escape in string', index - 2);
          value += ESCAPES[escaped];
        } else value += next;
      }
      tokens.push({ kind: 'string', value, start });
      continue;
    }
    const punctuator = PUNCTUATORS.find((candidate) => source.startsWith(candidate, index));
    if (!punctuator) throw new ExpressionSyntaxError(`Unexpected character "${character}"`, start);
    tokens.push({ kind: 'punctuator', value: punctuator, start });
    index += punctuator.length;
  }
  tokens.push({ kind: 'end', start: source.length });
  return tokens;
}

const BINARY_PRECEDENCE: Record<string, number> = {
  '??': 1,
  '||': 2,
  '&&': 3,
  '==': 4,
  '!=': 4,
  '<': 5,
  '<=': 5,
  '>': 5,
  '>=': 5,
  '+': 6,
  '-': 6,
  '*': 7,
  '/': 7,
  '%': 7,
};

class Parser {
  private position = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): ExpressionNode {
    const expression = this.conditional();
    const next = this.peek();
    if (next.kind !== 'end') throw this.unexpected(next);
    return expression;
  }

  private peek(): Token {
    return this.tokens[this.position]!;
  }
  private take(): Token {
    return this.tokens[this.position++]!;
  }
  private isPunctuator(value: string): boolean {
    const token = this.peek();
    return token.kind === 'punctuator' && token.value === value;
  }
  private expect(value: string): void {
    const token = this.take();
    if (token.kind !== 'punctuator' || token.value !== value)
      throw new ExpressionSyntaxError(`Expected "${value}"`, token.start);
  }
  private unexpected(token: Token): ExpressionSyntaxError {
    return new ExpressionSyntaxError(
      token.kind === 'end' ? 'Unexpected end of expression' : 'Unexpected token',
      token.start,
    );
  }

  private conditional(): ExpressionNode {
    const test = this.binary(1);
    if (!this.isPunctuator('?')) return test;
    this.take();
    const consequent = this.conditional();
    this.expect(':');
    return { type: 'conditional', test, consequent, alternate: this.conditional() };
  }

  private binary(minimum: number): ExpressionNode {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      const precedence = token.kind === 'punctuator' ? BINARY_PRECEDENCE[token.value] : undefined;
      if (precedence === undefined || precedence < minimum) return left;
      this.take();
      const right = this.binary(precedence + 1);
      left = { type: 'binary', operator: (token as { value: string }).value, left, right };
    }
  }

  private unary(): ExpressionNode {
    if (this.isPunctuator('!') || this.isPunctuator('-')) {
      const operator = (this.take() as { value: '!' | '-' }).value;
      return { type: 'unary', operator, argument: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): ExpressionNode {
    let expression = this.primary();
    for (;;) {
      if (this.isPunctuator('.')) {
        this.take();
        const token = this.take();
        if (token.kind !== 'identifier')
          throw new ExpressionSyntaxError('Expected a property name', token.start);
        assertAllowedProperty(token.value, token.start);
        expression = {
          type: 'member',
          object: expression,
          property: { type: 'literal', value: token.value },
          computed: false,
        };
      } else if (this.isPunctuator('[')) {
        const start = this.take().start;
        const property = this.conditional();
        this.expect(']');
        if (property.type === 'literal' && typeof property.value === 'string')
          assertAllowedProperty(property.value, start);
        expression = { type: 'member', object: expression, property, computed: true };
      } else if (this.isPunctuator('(')) {
        const start = this.peek().start;
        if (expression.type !== 'identifier')
          throw new ExpressionSyntaxError('Only built-in functions can be called', start);
        if (!EXPRESSION_FUNCTIONS.has(expression.name))
          throw new ExpressionSyntaxError(`Unknown function "${expression.name}"`, start);
        this.take();
        const args: ExpressionNode[] = [];
        if (!this.isPunctuator(')')) {
          do args.push(this.conditional());
          while (this.isPunctuator(',') && this.take());
        }
        this.expect(')');
        expression = { type: 'call', callee: expression.name, args };
      } else return expression;
    }
  }

  private primary(): ExpressionNode {
    const token = this.take();
    switch (token.kind) {
      case 'number':
      case 'string':
        return { type: 'literal', value: token.value };
      case 'identifier':
        if (token.value === 'true' || token.value === 'false')
          return { type: 'literal', value: token.value === 'true' };
        if (token.value === 'null') return { type: 'literal', value: null };
        assertAllowedProperty(token.value, token.start);
        return { type: 'identifier', name: token.value };
      case 'punctuator':
        if (token.value === '(') {
          const inner = this.conditional();
          this.expect(')');
          return inner;
        }
        if (token.value === '[') {
          const elements: ExpressionNode[] = [];
          if (!this.isPunctuator(']')) {
            do elements.push(this.conditional());
            while (this.isPunctuator(',') && this.take());
          }
          this.expect(']');
          return { type: 'array', elements };
        }
        if (token.value === '{') return this.object();
        throw this.unexpected(token);
      default:
        throw this.unexpected(token);
    }
  }

  private object(): ExpressionNode {
    const properties: { key: string; value: ExpressionNode }[] = [];
    if (!this.isPunctuator('}')) {
      do {
        const key = this.take();
        if (key.kind !== 'identifier' && key.kind !== 'string')
          throw new ExpressionSyntaxError('Expected a property name', key.start);
        assertAllowedProperty(key.value, key.start);
        this.expect(':');
        properties.push({ key: key.value, value: this.conditional() });
      } while (this.isPunctuator(',') && this.take());
    }
    this.expect('}');
    return { type: 'object', properties };
  }
}

function assertAllowedProperty(name: string, position: number): void {
  if (FORBIDDEN_PROPERTIES.has(name))
    throw new ExpressionSyntaxError(`"${name}" is not allowed`, position);
}

function depth(node: ExpressionNode): number {
  switch (node.type) {
    case 'literal':
    case 'identifier':
      return 1;
    case 'member':
      return 1 + Math.max(depth(node.object), depth(node.property));
    case 'call':
      return 1 + Math.max(0, ...node.args.map(depth));
    case 'unary':
      return 1 + depth(node.argument);
    case 'binary':
      return 1 + Math.max(depth(node.left), depth(node.right));
    case 'conditional':
      return 1 + Math.max(depth(node.test), depth(node.consequent), depth(node.alternate));
    case 'array':
      return 1 + Math.max(0, ...node.elements.map(depth));
    case 'object':
      return 1 + Math.max(0, ...node.properties.map((property) => depth(property.value)));
  }
}

/** Parses the code between `{{` and `}}`. Throws ExpressionSyntaxError. */
export function parseExpression(source: string): ExpressionNode {
  if (source.length > MAX_EXPRESSION_LENGTH)
    throw new ExpressionSyntaxError(
      `Expression is longer than ${MAX_EXPRESSION_LENGTH} characters`,
      0,
    );
  if (!source.trim()) throw new ExpressionSyntaxError('Empty expression', 0);
  const ast = new Parser(tokenize(source)).parse();
  if (depth(ast) > MAX_AST_DEPTH)
    throw new ExpressionSyntaxError(`Expression is nested more than ${MAX_AST_DEPTH} levels`, 0);
  return ast;
}

export interface TemplatePart {
  /** Expression source between the braces. */
  source: string;
  /** Offset of the `{{` in the template string. */
  start: number;
}

/**
 * Finds the `{{ ... }}` parts of a config string. The first `}}` closes an expression,
 * so object literals inside an expression need a space before their closing brace.
 */
export function extractTemplateParts(template: string): TemplatePart[] {
  const parts: TemplatePart[] = [];
  let index = template.indexOf('{{');
  while (index !== -1) {
    const end = template.indexOf('}}', index + 2);
    if (end === -1) throw new ExpressionSyntaxError('Missing closing "}}"', index);
    parts.push({ source: template.slice(index + 2, end), start: index });
    index = template.indexOf('{{', end + 2);
  }
  return parts;
}

export interface ExpressionReferences {
  /** Node names used as `$node["Name"]` or `$node.Name`. */
  nodes: string[];
  /** Root variables that are not part of the expression context. */
  unknownRoots: string[];
  /** True when `$node` is used without a literal node name. */
  dynamicNodeAccess: boolean;
}

/** Lists what an expression reads, for the upstream-reference check. */
export function collectReferences(ast: ExpressionNode): ExpressionReferences {
  const references: ExpressionReferences = {
    nodes: [],
    unknownRoots: [],
    dynamicNodeAccess: false,
  };
  const visit = (node: ExpressionNode): void => {
    switch (node.type) {
      case 'identifier':
        if (node.name === '$node') references.dynamicNodeAccess = true;
        else if (!EXPRESSION_ROOTS.has(node.name)) references.unknownRoots.push(node.name);
        return;
      case 'member':
        if (node.object.type === 'identifier' && node.object.name === '$node') {
          if (node.property.type === 'literal' && typeof node.property.value === 'string')
            references.nodes.push(node.property.value);
          else references.dynamicNodeAccess = true;
          if (node.computed) visit(node.property);
          return;
        }
        visit(node.object);
        if (node.computed) visit(node.property);
        return;
      case 'call':
        node.args.forEach(visit);
        return;
      case 'unary':
        visit(node.argument);
        return;
      case 'binary':
        visit(node.left);
        visit(node.right);
        return;
      case 'conditional':
        visit(node.test);
        visit(node.consequent);
        visit(node.alternate);
        return;
      case 'array':
        node.elements.forEach(visit);
        return;
      case 'object':
        node.properties.forEach((property) => visit(property.value));
        return;
      case 'literal':
        return;
    }
  };
  visit(ast);
  return references;
}
