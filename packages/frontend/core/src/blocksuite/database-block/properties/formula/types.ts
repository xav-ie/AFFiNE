import type { FormulaNode } from './parser';

/** A formula's static result type; `any` when it cannot be known. */
export type FormulaType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'date'
  | 'list'
  | 'any';

const RETURNS: Record<string, FormulaType> = {
  // logic
  empty: 'boolean',
  equal: 'boolean',
  unequal: 'boolean',
  not: 'boolean',
  and: 'boolean',
  or: 'boolean',
  // text
  join: 'string',
  lower: 'string',
  upper: 'string',
  trim: 'string',
  replace: 'string',
  replaceAll: 'string',
  substring: 'string',
  repeat: 'string',
  padStart: 'string',
  padEnd: 'string',
  format: 'string',
  formatDate: 'string',
  link: 'string',
  style: 'string',
  unstyle: 'string',
  contains: 'boolean',
  includes: 'boolean',
  test: 'boolean',
  split: 'list',
  match: 'list',
  // number
  length: 'number',
  add: 'any',
  subtract: 'number',
  multiply: 'number',
  divide: 'number',
  mod: 'number',
  pow: 'number',
  round: 'number',
  floor: 'number',
  ceil: 'number',
  abs: 'number',
  sqrt: 'number',
  sign: 'number',
  exp: 'number',
  ln: 'number',
  log10: 'number',
  log2: 'number',
  min: 'number',
  max: 'number',
  sum: 'number',
  mean: 'number',
  median: 'number',
  toNumber: 'number',
  pi: 'number',
  e: 'number',
  // date
  now: 'date',
  today: 'date',
  dateAdd: 'date',
  dateSubtract: 'date',
  dateStart: 'date',
  dateEnd: 'date',
  parseDate: 'date',
  fromTimestamp: 'date',
  dateBetween: 'number',
  timestamp: 'number',
  year: 'number',
  month: 'number',
  date: 'number',
  day: 'number',
  week: 'number',
  hour: 'number',
  minute: 'number',
  // list
  map: 'list',
  filter: 'list',
  reverse: 'list',
  sort: 'list',
  unique: 'list',
  flat: 'list',
  some: 'boolean',
  every: 'boolean',
  findIndex: 'number',
  count: 'number',
  at: 'any',
  first: 'any',
  last: 'any',
  find: 'any',
};

/** Names of every function the evaluator knows, for checks and completion. */
export const FUNCTION_NAMES = [
  'if',
  'ifs',
  'let',
  'lets',
  'concat',
  'slice',
  ...Object.keys(RETURNS),
];

const ARITHMETIC = new Set(['-', '*', '/', '%', '^']);

/**
 * What is known statically about a value: its type, the type of a list's
 * items, and for a linked row the type of each of its properties.
 */
export type TypeInfo = {
  type: FormulaType;
  element?: TypeInfo;
  row?: (name: string) => TypeInfo;
};

const ANY: TypeInfo = { type: 'any' };
const of = (type: FormulaType): TypeInfo => ({ type });

/** Functions that keep the list they get, items and all. */
const SAME_LIST = new Set(['sort', 'reverse', 'unique', 'filter', 'slice']);
/** Functions that return one item of the list they get. */
const ITEM = new Set(['first', 'last', 'at', 'find']);
/** Functions whose second argument runs once per item with `current`. */
const LAMBDA = new Set([
  'map',
  'filter',
  'find',
  'findIndex',
  'some',
  'every',
  'count',
]);

/** Branches that disagree read as text, as the design decides. */
const join = (infos: TypeInfo[]): TypeInfo => {
  const known = infos.filter(info => info.type !== 'any');
  if (!known.length) return ANY;
  return known.every(info => info.type === known[0].type)
    ? known[0]
    : of('string');
};

/**
 * Infers what `node` evaluates to. `propInfo` describes a referenced
 * property of the formula's own row.
 */
export function inferTypeInfo(
  node: FormulaNode,
  propInfo: (ref: string) => TypeInfo
): TypeInfo {
  const infer = (
    node: FormulaNode,
    scope: Record<string, TypeInfo>
  ): TypeInfo => {
    const sub = (child: FormulaNode) => infer(child, scope);
    switch (node.kind) {
      case 'number':
        return of('number');
      case 'string':
        return of('string');
      case 'boolean':
        return of('boolean');
      case 'list':
        return { type: 'list', element: join(node.items.map(sub)) };
      case 'prop':
        return propInfo(node.ref);
      case 'variable':
        return scope[node.name] ?? ANY;
      case 'unary':
        return of(node.op === '!' ? 'boolean' : 'number');
      case 'binary': {
        if (node.op === '+') {
          const sides = new Set([sub(node.left).type, sub(node.right).type]);
          if (sides.has('string')) return of('string');
          if (sides.has('list')) return of('list');
          if (sides.has('any')) return ANY;
          return of('number');
        }
        return of(ARITHMETIC.has(node.op) ? 'number' : 'boolean');
      }
      case 'conditional':
        return join([sub(node.consequent), sub(node.otherwise)]);
      case 'call': {
        const [first, second] = node.args;
        if (node.method && node.name === 'prop') {
          const name = second?.kind === 'string' ? second.value : '';
          const receiver = sub(first);
          if (receiver.row) return receiver.row(name);
          if (receiver.element?.row) {
            return { type: 'list', element: receiver.element.row(name) };
          }
          return ANY;
        }
        if (LAMBDA.has(node.name) && first && second) {
          const list = sub(first);
          const body = infer(second, {
            ...scope,
            current: list.element ?? ANY,
            index: of('number'),
          });
          switch (node.name) {
            case 'map':
              return { type: 'list', element: body };
            case 'filter':
              return list;
            case 'find':
              return list.element ?? ANY;
            case 'some':
            case 'every':
              return of('boolean');
            default:
              return of('number');
          }
        }
        if (SAME_LIST.has(node.name) && first) {
          const list = sub(first);
          if (node.name === 'slice' && list.type !== 'list')
            return of('string');
          return list.type === 'list' ? list : of('list');
        }
        if (ITEM.has(node.name) && first) {
          return sub(first).element ?? ANY;
        }
        switch (node.name) {
          case 'if':
            return join(node.args.slice(1, 3).map(sub));
          case 'ifs':
            return join(
              node.args
                .filter((_, i) => i % 2 === 1 || i === node.args.length - 1)
                .map(sub)
            );
          case 'let': {
            const [name, value, body] = node.args;
            if (name?.kind !== 'variable' || !body) return ANY;
            return infer(body, { ...scope, [name.name]: sub(value) });
          }
          case 'lets': {
            const vars = { ...scope };
            for (let i = 0; i + 1 < node.args.length; i += 2) {
              const name = node.args[i];
              if (name.kind === 'variable') {
                vars[name.name] = infer(node.args[i + 1], vars);
              }
            }
            const body = node.args.at(-1);
            return body ? infer(body, vars) : ANY;
          }
          case 'concat': {
            const infos = node.args.map(sub);
            return infos.some(info => info.type === 'list')
              ? {
                  type: 'list',
                  element: join(infos.map(info => info.element ?? info)),
                }
              : of('string');
          }
          case 'flat':
            return {
              type: 'list',
              element: sub(first).element?.element ?? ANY,
            };
        }
        return of(RETURNS[node.name] ?? 'any');
      }
    }
  };
  return infer(node, {});
}

/** The result type of `node`; see `inferTypeInfo`. */
export function inferType(
  node: FormulaNode,
  propInfo: (ref: string) => TypeInfo
): FormulaType {
  return inferTypeInfo(node, propInfo).type;
}

/** Property references in `node`, in order. */
export function propRefs(node: FormulaNode): string[] {
  const refs: string[] = [];
  const visit = (node: FormulaNode) => {
    switch (node.kind) {
      case 'prop':
        refs.push(node.ref);
        return;
      case 'list':
        node.items.forEach(visit);
        return;
      case 'call':
        node.args.forEach(visit);
        return;
      case 'unary':
        visit(node.arg);
        return;
      case 'binary':
        visit(node.left);
        visit(node.right);
        return;
      case 'conditional':
        visit(node.test);
        visit(node.consequent);
        visit(node.otherwise);
        return;
    }
  };
  visit(node);
  return refs;
}
