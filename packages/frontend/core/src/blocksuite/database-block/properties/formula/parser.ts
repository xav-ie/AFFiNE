import { FormulaSyntaxError, type Token, tokenize } from './lexer';

type Span = { start: number; end: number };

export type FormulaNode = Span &
  (
    | { kind: 'number'; value: number }
    | { kind: 'string'; value: string }
    | { kind: 'boolean'; value: boolean }
    | { kind: 'list'; items: FormulaNode[] }
    /** `prop("…")`: a property by name as typed, or by id once resolved. */
    | { kind: 'prop'; ref: string }
    /** A bare name: `current`, `index` or a `let` variable. */
    | { kind: 'variable'; name: string }
    /** `f(a, b)`, or `a.f(b)` when `method` is set (then `a` is args[0]). */
    | { kind: 'call'; name: string; args: FormulaNode[]; method: boolean }
    | { kind: 'unary'; op: '-' | '!'; arg: FormulaNode }
    | { kind: 'binary'; op: string; left: FormulaNode; right: FormulaNode }
    | {
        kind: 'conditional';
        test: FormulaNode;
        consequent: FormulaNode;
        otherwise: FormulaNode;
      }
  );

const BINARY: Record<string, { precedence: number; right?: boolean }> = {
  '||': { precedence: 2 },
  or: { precedence: 2 },
  '&&': { precedence: 3 },
  and: { precedence: 3 },
  '==': { precedence: 5 },
  '!=': { precedence: 5 },
  '<': { precedence: 5 },
  '<=': { precedence: 5 },
  '>': { precedence: 5 },
  '>=': { precedence: 5 },
  '+': { precedence: 6 },
  '-': { precedence: 6 },
  '*': { precedence: 7 },
  '/': { precedence: 7 },
  '%': { precedence: 7 },
  '^': { precedence: 9, right: true },
};

const CANONICAL_OP: Record<string, string> = { or: '||', and: '&&' };

const PREFIX_NOT = 4;
const PREFIX_MINUS = 8;
const CONDITIONAL = 1;

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  private get token(): Token {
    return this.tokens[this.index];
  }

  private next(): Token {
    return this.tokens[this.index++];
  }

  private is(value: string) {
    const token = this.token;
    return (
      (token.type === 'op' || token.type === 'punct') && token.value === value
    );
  }

  private expect(value: string): Token {
    if (!this.is(value)) {
      throw new FormulaSyntaxError(
        this.token.type === 'eof'
          ? `Expected "${value}" at the end`
          : `Expected "${value}" but found "${this.token.value}"`,
        this.token.start,
        this.token.end
      );
    }
    return this.next();
  }

  parse(): FormulaNode {
    if (this.token.type === 'eof') {
      throw new FormulaSyntaxError('The formula is empty', 0);
    }
    const node = this.expression(0);
    const rest: Token = this.token;
    if (rest.type !== 'eof') {
      throw new FormulaSyntaxError(
        `Unexpected "${rest.value}"`,
        rest.start,
        rest.end
      );
    }
    return node;
  }

  private binaryOp(): string | undefined {
    const token = this.token;
    if (token.type === 'op' && token.value in BINARY) {
      return token.value;
    }
    if (
      token.type === 'ident' &&
      (token.value === 'and' || token.value === 'or')
    ) {
      return token.value;
    }
    return;
  }

  private expression(minPrecedence: number): FormulaNode {
    let left = this.prefix();
    while (true) {
      if (this.is('?') && minPrecedence <= CONDITIONAL) {
        this.next();
        const consequent = this.expression(0);
        this.expect(':');
        const otherwise = this.expression(CONDITIONAL);
        left = {
          kind: 'conditional',
          test: left,
          consequent,
          otherwise,
          start: left.start,
          end: otherwise.end,
        };
        continue;
      }
      const op = this.binaryOp();
      if (!op) {
        return left;
      }
      const { precedence, right } = BINARY[op];
      if (precedence < minPrecedence) {
        return left;
      }
      this.next();
      const rhs = this.expression(right ? precedence : precedence + 1);
      left = {
        kind: 'binary',
        op: CANONICAL_OP[op] ?? op,
        left,
        right: rhs,
        start: left.start,
        end: rhs.end,
      };
    }
  }

  private prefix(): FormulaNode {
    const token = this.token;
    if (
      this.is('!') ||
      (token.type === 'ident' && token.value === 'not' && !this.isCall(1))
    ) {
      this.next();
      const arg = this.expression(PREFIX_NOT);
      return { kind: 'unary', op: '!', arg, start: token.start, end: arg.end };
    }
    if (this.is('-')) {
      this.next();
      const arg = this.expression(PREFIX_MINUS);
      return { kind: 'unary', op: '-', arg, start: token.start, end: arg.end };
    }
    if (this.is('+')) {
      this.next();
      return this.expression(PREFIX_MINUS);
    }
    return this.postfix(this.primary());
  }

  private isCall(offset: number) {
    const token = this.tokens[this.index + offset];
    return token?.type === 'punct' && token.value === '(';
  }

  private postfix(node: FormulaNode): FormulaNode {
    while (true) {
      if (this.is('.')) {
        this.next();
        const name = this.token;
        if (name.type !== 'ident') {
          throw new FormulaSyntaxError(
            'Expected a function name after "."',
            name.start,
            name.end
          );
        }
        this.next();
        const args = this.is('(') ? this.arguments() : [];
        node = {
          kind: 'call',
          name: name.value,
          args: [node, ...args],
          method: true,
          start: node.start,
          end: this.tokens[this.index - 1].end,
        };
        continue;
      }
      if (this.is('[')) {
        this.next();
        const index = this.expression(0);
        const close = this.expect(']');
        node = {
          kind: 'call',
          name: 'at',
          args: [node, index],
          method: true,
          start: node.start,
          end: close.end,
        };
        continue;
      }
      return node;
    }
  }

  private arguments(): FormulaNode[] {
    this.expect('(');
    const args: FormulaNode[] = [];
    if (!this.is(')')) {
      args.push(this.expression(0));
      while (this.is(',')) {
        this.next();
        args.push(this.expression(0));
      }
    }
    this.expect(')');
    return args;
  }

  private primary(): FormulaNode {
    const token = this.next();
    const span = { start: token.start, end: token.end };
    switch (token.type) {
      case 'number':
        return { kind: 'number', value: Number(token.value), ...span };
      case 'string':
        return { kind: 'string', value: token.value, ...span };
      case 'ident': {
        if (token.value === 'true' || token.value === 'false') {
          return { kind: 'boolean', value: token.value === 'true', ...span };
        }
        if (!this.is('(')) {
          return { kind: 'variable', name: token.value, ...span };
        }
        const args = this.arguments();
        const end = this.tokens[this.index - 1].end;
        if (token.value === 'prop') {
          const [name] = args;
          if (args.length !== 1 || name.kind !== 'string') {
            throw new FormulaSyntaxError(
              'prop() takes one property name in quotes',
              token.start,
              end
            );
          }
          return { kind: 'prop', ref: name.value, start: token.start, end };
        }
        return {
          kind: 'call',
          name: token.value,
          args,
          method: false,
          start: token.start,
          end,
        };
      }
      case 'punct':
        if (token.value === '(') {
          const inner = this.expression(0);
          this.expect(')');
          return inner;
        }
        if (token.value === '[') {
          const items: FormulaNode[] = [];
          if (!this.is(']')) {
            items.push(this.expression(0));
            while (this.is(',')) {
              this.next();
              items.push(this.expression(0));
            }
          }
          const close = this.expect(']');
          return { kind: 'list', items, start: token.start, end: close.end };
        }
        break;
      case 'eof':
        throw new FormulaSyntaxError('The formula ends too early', token.start);
    }
    throw new FormulaSyntaxError(
      `Unexpected "${token.value}"`,
      token.start,
      token.end
    );
  }
}

export function parseFormula(source: string): FormulaNode {
  return new Parser(tokenize(source)).parse();
}
