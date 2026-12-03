export type TokenType = 'number' | 'string' | 'ident' | 'op' | 'punct' | 'eof';

export type Token = {
  type: TokenType;
  value: string;
  /** Offset of the token's first character in the expression. */
  start: number;
  end: number;
};

/** A syntax or reference error at an offset of the expression. */
export class FormulaSyntaxError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end = start + 1
  ) {
    super(message);
  }
}

const OPERATORS = [
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '+',
  '-',
  '*',
  '/',
  '%',
  '^',
  '<',
  '>',
  '!',
  '?',
  ':',
];

const PUNCTUATION = new Set(['(', ')', ',', '.', '[', ']']);

const isDigit = (c: string) => c >= '0' && c <= '9';
const isIdentStart = (c: string) => /[A-Za-z_]/.test(c);
const isIdent = (c: string) => /[A-Za-z0-9_]/.test(c);

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const start = i;
    if (
      isDigit(c) ||
      (c === '.' && i + 1 < source.length && isDigit(source[i + 1]))
    ) {
      while (i < source.length && isDigit(source[i])) i++;
      if (source[i] === '.' && isDigit(source[i + 1] ?? '')) {
        i++;
        while (i < source.length && isDigit(source[i])) i++;
      }
      if (/[eE]/.test(source[i] ?? '') && /[-+\d]/.test(source[i + 1] ?? '')) {
        i += 2;
        while (i < source.length && isDigit(source[i])) i++;
      }
      tokens.push({
        type: 'number',
        value: source.slice(start, i),
        start,
        end: i,
      });
      continue;
    }
    if (c === '"' || c === "'" || c === '“' || c === '”') {
      const close = c === '“' ? '”' : c;
      i++;
      let value = '';
      while (i < source.length && source[i] !== close) {
        if (source[i] === '\\' && i + 1 < source.length) {
          const next = source[i + 1];
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
        } else {
          value += source[i];
          i++;
        }
      }
      if (i >= source.length) {
        throw new FormulaSyntaxError('Unterminated string', start, i);
      }
      i++;
      tokens.push({ type: 'string', value, start, end: i });
      continue;
    }
    if (isIdentStart(c)) {
      while (i < source.length && isIdent(source[i])) i++;
      tokens.push({
        type: 'ident',
        value: source.slice(start, i),
        start,
        end: i,
      });
      continue;
    }
    const op = OPERATORS.find(o => source.startsWith(o, i));
    if (op) {
      i += op.length;
      tokens.push({ type: 'op', value: op, start, end: i });
      continue;
    }
    if (PUNCTUATION.has(c)) {
      i++;
      tokens.push({ type: 'punct', value: c, start, end: i });
      continue;
    }
    throw new FormulaSyntaxError(`Unexpected character "${c}"`, start);
  }
  tokens.push({
    type: 'eof',
    value: '',
    start: source.length,
    end: source.length,
  });
  return tokens;
}
