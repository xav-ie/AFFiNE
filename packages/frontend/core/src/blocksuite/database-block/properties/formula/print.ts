import type { FormulaNode } from './parser';

const PRECEDENCE: Record<string, number> = {
  '||': 2,
  '&&': 3,
  '==': 5,
  '!=': 5,
  '<': 5,
  '<=': 5,
  '>': 5,
  '>=': 5,
  '+': 6,
  '-': 6,
  '*': 7,
  '/': 7,
  '%': 7,
  '^': 9,
};

const quote = (value: string) =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

const precedenceOf = (node: FormulaNode): number => {
  switch (node.kind) {
    case 'conditional':
      return 1;
    case 'binary':
      return PRECEDENCE[node.op];
    case 'unary':
      return node.op === '!' ? 4 : 8;
    default:
      return 10;
  }
};

/**
 * Prints `node` as formula source. `propName` maps each stored property
 * reference to what is printed inside `prop("…")`: ids when storing, names
 * when showing the formula to the user.
 */
export function printFormula(
  node: FormulaNode,
  propName: (ref: string) => string = ref => ref
): string {
  const print = (node: FormulaNode, minPrecedence = 0): string => {
    const text = printNode(node);
    return precedenceOf(node) < minPrecedence ? `(${text})` : text;
  };
  const printNode = (node: FormulaNode): string => {
    switch (node.kind) {
      case 'number':
        return String(node.value);
      case 'string':
        return quote(node.value);
      case 'boolean':
        return String(node.value);
      case 'list':
        return `[${node.items.map(item => print(item)).join(', ')}]`;
      case 'prop':
        return `prop(${quote(propName(node.ref))})`;
      case 'variable':
        return node.name;
      case 'call': {
        if (node.method) {
          const [self, ...rest] = node.args;
          return `${print(self, 10)}.${node.name}(${rest.map(arg => print(arg)).join(', ')})`;
        }
        return `${node.name}(${node.args.map(arg => print(arg)).join(', ')})`;
      }
      case 'unary':
        return node.op === '!'
          ? `!${print(node.arg, 4)}`
          : `-${print(node.arg, 8)}`;
      case 'binary': {
        const precedence = PRECEDENCE[node.op];
        const rightAssoc = node.op === '^';
        return `${print(node.left, rightAssoc ? precedence + 1 : precedence)} ${node.op} ${print(node.right, rightAssoc ? precedence : precedence + 1)}`;
      }
      case 'conditional':
        return `${print(node.test, 2)} ? ${print(node.consequent)} : ${print(node.otherwise, 1)}`;
    }
  };
  return print(node);
}
