import dayjs, { type ManipulateType, type OpUnitType } from 'dayjs';
import advancedFormat from 'dayjs/plugin/advancedFormat';
import isoWeek from 'dayjs/plugin/isoWeek';

import type { FormulaNode } from './parser';
import {
  date,
  FormulaError,
  type FormulaValue,
  isDate,
  isEmpty,
  isList,
  isRow,
} from './values';

dayjs.extend(advancedFormat);
dayjs.extend(isoWeek);

export type EvalContext = {
  /** The current row's value of a property, by stored reference. */
  prop: (ref: string) => FormulaValue;
  now: () => number;
};

type Evaluate = (
  node: FormulaNode,
  vars?: Record<string, FormulaValue>
) => FormulaValue;

type FormulaFunction = (
  args: FormulaNode[],
  evaluate: Evaluate
) => FormulaValue;

export const DEFAULT_DATE_FORMAT = 'MMMM D, YYYY';

/** How a value reads as text, as Notion's format() prints it. */
export function toText(value: FormulaValue): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? String(value)
      : String(Number(value.toPrecision(12)));
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (isDate(value)) return dayjs(value.ms).format(DEFAULT_DATE_FORMAT);
  if (isRow(value)) return value.title;
  return value.map(toText).join(', ');
}

export function toNumber(value: FormulaValue): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const number = Number(value.trim().replace(/,/g, ''));
    return value.trim() === '' || Number.isNaN(number) ? null : number;
  }
  if (isDate(value)) return value.ms;
  return null;
}

const expectNumber = (value: FormulaValue, fn: string): number => {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  throw new FormulaError(`${fn} expects a number, got ${describe(value)}`);
};

const expectDate = (value: FormulaValue, fn: string): number | null => {
  if (value == null) return null;
  if (isDate(value)) return value.ms;
  throw new FormulaError(`${fn} expects a date, got ${describe(value)}`);
};

const expectList = (value: FormulaValue): readonly FormulaValue[] =>
  value == null ? [] : isList(value) ? value : [value];

const describe = (value: FormulaValue): string => {
  if (value == null) return 'empty';
  if (isDate(value)) return 'a date';
  if (isRow(value)) return 'a page';
  if (isList(value)) return 'a list';
  return `a ${typeof value}`;
};

export function truthy(value: FormulaValue): boolean {
  return !isEmpty(value);
}

export function equals(a: FormulaValue, b: FormulaValue): boolean {
  if (isDate(a) && isDate(b)) return a.ms === b.ms;
  if (isRow(a) && isRow(b)) return a.id === b.id;
  if (isList(a) && isList(b)) {
    return a.length === b.length && a.every((item, i) => equals(item, b[i]));
  }
  if (a == null || b == null) return isEmpty(a) && isEmpty(b);
  return a === b;
}

function compare(a: FormulaValue, b: FormulaValue, op: string): number {
  const key = (value: FormulaValue) =>
    isDate(value)
      ? value.ms
      : typeof value === 'boolean'
        ? Number(value)
        : value;
  const left = key(a);
  const right = key(b);
  if (typeof left === 'number' && typeof right === 'number')
    return left - right;
  if (typeof left === 'string' && typeof right === 'string') {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (left == null || right == null) {
    return Number.NaN;
  }
  throw new FormulaError(`Cannot compare ${describe(a)} ${op} ${describe(b)}`);
}

const UNITS: Record<string, ManipulateType | 'quarter'> = {
  year: 'year',
  years: 'year',
  quarter: 'quarter',
  quarters: 'quarter',
  month: 'month',
  months: 'month',
  week: 'week',
  weeks: 'week',
  day: 'day',
  days: 'day',
  hour: 'hour',
  hours: 'hour',
  minute: 'minute',
  minutes: 'minute',
  second: 'second',
  seconds: 'second',
  millisecond: 'millisecond',
  milliseconds: 'millisecond',
};

const unitOf = (value: FormulaValue): ManipulateType | 'quarter' => {
  const unit = UNITS[toText(value).toLowerCase()];
  if (!unit) {
    throw new FormulaError(`Unknown date unit "${toText(value)}"`);
  }
  return unit;
};

const addToDate = (
  ms: number,
  amount: number,
  unit: ManipulateType | 'quarter'
) =>
  unit === 'quarter'
    ? dayjs(ms)
        .add(amount * 3, 'month')
        .valueOf()
    : dayjs(ms).add(amount, unit).valueOf();

/** Arguments evaluated eagerly; most functions use this. */
const eager =
  (fn: (values: FormulaValue[]) => FormulaValue): FormulaFunction =>
  (args, evaluate) =>
    fn(args.map(arg => evaluate(arg)));

/**
 * A text function: an empty first argument gives an empty result, so empty
 * stays empty through format() and the like, as it does through text `+`.
 */
const text = (fn: (values: FormulaValue[]) => FormulaValue): FormulaFunction =>
  eager(values => (values[0] == null ? null : fn(values)));

const numeric = (
  fn: (...values: number[]) => number,
  name: string
): FormulaFunction =>
  eager(values => {
    if (values.some(value => value == null)) return null;
    return fn(...values.map(value => expectNumber(value, name)));
  });

const flatNumbers = (values: FormulaValue[], name: string) =>
  values
    .flatMap(value => expectList(value))
    .filter(value => value != null && value !== '')
    .map(value => expectNumber(value, name));

const dateFn = (
  name: string,
  read: (d: dayjs.Dayjs) => number
): FormulaFunction =>
  eager(([value]) => {
    const ms = expectDate(value, name);
    return ms == null ? null : read(dayjs(ms));
  });

/** Calls a lambda argument once per list item, with `current` and `index`. */
const each = (
  args: FormulaNode[],
  evaluate: Evaluate
): { list: readonly FormulaValue[]; run: (i: number) => FormulaValue } => {
  const list = expectList(evaluate(args[0]));
  const body = args[1];
  if (!body) {
    throw new FormulaError('Expected an expression using current');
  }
  return {
    list,
    run: i => evaluate(body, { current: list[i], index: i }),
  };
};

export const FUNCTIONS: Record<string, FormulaFunction> = {
  // logic
  if: (args, evaluate) =>
    truthy(evaluate(args[0]))
      ? evaluate(args[1])
      : evaluate(args[2] ?? fallbackNull),
  ifs: (args, evaluate) => {
    for (let i = 0; i + 1 < args.length; i += 2) {
      if (truthy(evaluate(args[i]))) return evaluate(args[i + 1]);
    }
    return args.length % 2 ? evaluate(args[args.length - 1]) : null;
  },
  and: (args, evaluate) => args.every(arg => truthy(evaluate(arg))),
  or: (args, evaluate) => args.some(arg => truthy(evaluate(arg))),
  not: eager(([value]) => !truthy(value)),
  empty: eager(([value]) => isEmpty(value)),
  equal: eager(([a, b]) => equals(a, b)),
  unequal: eager(([a, b]) => !equals(a, b)),
  let: (args, evaluate) => {
    const [name, value, body] = args;
    if (name?.kind !== 'variable' || !body) {
      throw new FormulaError('let(name, value, expression)');
    }
    return evaluate(body, { [name.name]: evaluate(value) });
  },
  lets: (args, evaluate) => {
    const vars: Record<string, FormulaValue> = {};
    for (let i = 0; i + 1 < args.length; i += 2) {
      const name = args[i];
      if (name.kind !== 'variable') {
        throw new FormulaError('lets(name, value, ..., expression)');
      }
      vars[name.name] = evaluate(args[i + 1], vars);
    }
    return evaluate(args[args.length - 1], vars);
  },

  // text
  concat: eager(values => {
    if (values.some(isList)) {
      return values.flatMap(value => expectList(value));
    }
    return values.some(value => value == null)
      ? null
      : values.map(toText).join('');
  }),
  join: eager(([list, separator]) =>
    expectList(list)
      .map(toText)
      .join(toText(separator ?? ''))
  ),
  length: eager(([value]) =>
    isList(value) ? value.length : toText(value).length
  ),
  contains: eager(([value, search]) =>
    isList(value)
      ? value.some(
          item => equals(item, search) || toText(item) === toText(search)
        )
      : toText(value).includes(toText(search))
  ),
  includes: eager(([value, search]) =>
    isList(value)
      ? value.some(item => equals(item, search))
      : toText(value).includes(toText(search))
  ),
  test: eager(([value, pattern]) => regex(pattern).test(toText(value))),
  match: eager(
    ([value, pattern]) => toText(value).match(regex(pattern, 'g')) ?? []
  ),
  lower: text(([value]) => toText(value).toLowerCase()),
  upper: text(([value]) => toText(value).toUpperCase()),
  trim: text(([value]) => toText(value).trim()),
  replace: text(([value, pattern, replacement]) =>
    toText(value).replace(regex(pattern), toText(replacement))
  ),
  replaceAll: text(([value, pattern, replacement]) =>
    toText(value).replace(regex(pattern, 'g'), toText(replacement))
  ),
  split: eager(([value, separator]) =>
    toText(value).split(toText(separator ?? ''))
  ),
  substring: text(([value, start, end]) =>
    toText(value).substring(
      expectNumber(start, 'substring'),
      end == null ? undefined : expectNumber(end, 'substring')
    )
  ),
  repeat: text(([value, times]) =>
    toText(value).repeat(Math.max(0, expectNumber(times, 'repeat')))
  ),
  padStart: text(([value, length, pad]) =>
    toText(value).padStart(expectNumber(length, 'padStart'), toText(pad ?? ' '))
  ),
  padEnd: text(([value, length, pad]) =>
    toText(value).padEnd(expectNumber(length, 'padEnd'), toText(pad ?? ' '))
  ),
  format: text(([value]) => toText(value)),
  link: text(([label]) => toText(label)),
  style: text(([value]) => toText(value)),
  unstyle: text(([value]) => toText(value)),

  // number
  add: eager(([a, b]) => plus(a, b)),
  subtract: numeric((a, b) => a - b, 'subtract'),
  multiply: numeric((a, b) => a * b, 'multiply'),
  divide: eager(([a, b]) => divide(a, b)),
  mod: numeric((a, b) => a % b, 'mod'),
  pow: numeric((a, b) => a ** b, 'pow'),
  round: eager(([value, digits]) => {
    if (value == null) return null;
    const factor = 10 ** (digits == null ? 0 : expectNumber(digits, 'round'));
    return Math.round(expectNumber(value, 'round') * factor) / factor;
  }),
  floor: numeric(Math.floor, 'floor'),
  ceil: numeric(Math.ceil, 'ceil'),
  abs: numeric(Math.abs, 'abs'),
  sqrt: numeric(Math.sqrt, 'sqrt'),
  sign: numeric(Math.sign, 'sign'),
  exp: numeric(Math.exp, 'exp'),
  ln: numeric(Math.log, 'ln'),
  log10: numeric(Math.log10, 'log10'),
  log2: numeric(Math.log2, 'log2'),
  min: eager(values => {
    const numbers = flatNumbers(values, 'min');
    return numbers.length ? Math.min(...numbers) : null;
  }),
  max: eager(values => {
    const numbers = flatNumbers(values, 'max');
    return numbers.length ? Math.max(...numbers) : null;
  }),
  sum: eager(values => flatNumbers(values, 'sum').reduce((a, b) => a + b, 0)),
  mean: eager(values => {
    const numbers = flatNumbers(values, 'mean');
    return numbers.length
      ? numbers.reduce((a, b) => a + b, 0) / numbers.length
      : null;
  }),
  median: eager(values => {
    const numbers = flatNumbers(values, 'median').toSorted((a, b) => a - b);
    if (!numbers.length) return null;
    const middle = Math.floor(numbers.length / 2);
    return numbers.length % 2
      ? numbers[middle]
      : (numbers[middle - 1] + numbers[middle]) / 2;
  }),
  toNumber: eager(([value]) => toNumber(value)),
  pi: () => Math.PI,
  e: () => Math.E,

  // date
  now: (_args, evaluate) => evaluate(nowNode),
  today: (_args, evaluate) => {
    const now = evaluate(nowNode) as { ms: number };
    return date(dayjs(now.ms).startOf('day').valueOf());
  },
  dateAdd: eager(([value, amount, unit]) => {
    const ms = expectDate(value, 'dateAdd');
    return ms == null
      ? null
      : date(addToDate(ms, expectNumber(amount, 'dateAdd'), unitOf(unit)));
  }),
  dateSubtract: eager(([value, amount, unit]) => {
    const ms = expectDate(value, 'dateSubtract');
    return ms == null
      ? null
      : date(
          addToDate(ms, -expectNumber(amount, 'dateSubtract'), unitOf(unit))
        );
  }),
  dateBetween: eager(([a, b, unit]) => {
    const left = expectDate(a, 'dateBetween');
    const right = expectDate(b, 'dateBetween');
    if (left == null || right == null) return null;
    const u = unitOf(unit);
    return dayjs(left).diff(
      dayjs(right),
      (u === 'quarter' ? 'quarter' : u) as OpUnitType
    );
  }),
  dateStart: eager(([value]) => value),
  dateEnd: eager(([value]) => value),
  formatDate: eager(([value, pattern]) => {
    const ms = expectDate(value, 'formatDate');
    return ms == null
      ? null
      : dayjs(ms).format(
          pattern == null ? DEFAULT_DATE_FORMAT : toText(pattern)
        );
  }),
  parseDate: eager(([value]) => {
    const parsed = dayjs(toText(value));
    if (!parsed.isValid()) {
      throw new FormulaError(`Cannot read "${toText(value)}" as a date`);
    }
    return date(parsed.valueOf());
  }),
  timestamp: eager(([value]) => expectDate(value, 'timestamp')),
  fromTimestamp: eager(([value]) =>
    value == null ? null : date(expectNumber(value, 'fromTimestamp'))
  ),
  year: dateFn('year', d => d.year()),
  month: dateFn('month', d => d.month() + 1),
  date: dateFn('date', d => d.date()),
  day: dateFn('day', d => d.isoWeekday()),
  week: dateFn('week', d => d.isoWeek()),
  hour: dateFn('hour', d => d.hour()),
  minute: dateFn('minute', d => d.minute()),

  // list
  at: eager(([list, index]) => {
    const items = expectList(list);
    const i = expectNumber(index, 'at');
    return items.at(i) ?? null;
  }),
  first: eager(([list]) => expectList(list)[0] ?? null),
  last: eager(([list]) => expectList(list).at(-1) ?? null),
  slice: eager(([value, start, end]) => {
    const from = expectNumber(start, 'slice');
    const to = end == null ? undefined : expectNumber(end, 'slice');
    return isList(value)
      ? value.slice(from, to)
      : toText(value).slice(from, to);
  }),
  reverse: eager(([list]) => expectList(list).toReversed()),
  sort: eager(([list]) =>
    expectList(list).toSorted((a, b) => {
      const order = compare(a, b, '<');
      return Number.isNaN(order) ? (a == null ? 1 : -1) : order;
    })
  ),
  unique: eager(([list]) =>
    expectList(list).filter(
      (item, i, items) => items.findIndex(other => equals(other, item)) === i
    )
  ),
  flat: eager(([list]) => expectList(list).flatMap(item => expectList(item))),
  map: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.map((_, i) => run(i));
  },
  filter: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.filter((_, i) => truthy(run(i)));
  },
  find: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.find((_, i) => truthy(run(i))) ?? null;
  },
  findIndex: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.findIndex((_, i) => truthy(run(i)));
  },
  some: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.some((_, i) => truthy(run(i)));
  },
  every: (args, evaluate) => {
    const { list, run } = each(args, evaluate);
    return list.every((_, i) => truthy(run(i)));
  },
  count: (args, evaluate) => {
    if (args.length < 2) return expectList(evaluate(args[0])).length;
    const { list, run } = each(args, evaluate);
    return list.filter((_, i) => truthy(run(i))).length;
  },
};

/** Internal nodes: an omitted else branch, and the current time. */
const fallbackNull: FormulaNode = {
  kind: 'variable',
  name: '\0null',
  start: 0,
  end: 0,
};
const nowNode: FormulaNode = {
  kind: 'variable',
  name: '\0now',
  start: 0,
  end: 0,
};

function regex(pattern: FormulaValue, flags = ''): RegExp {
  try {
    return new RegExp(toText(pattern), flags);
  } catch {
    throw new FormulaError(`Invalid pattern "${toText(pattern)}"`);
  }
}

/**
 * `+` as Notion evaluates it: an empty number adds as 0 to a number, but
 * an empty operand next to text, or on both sides, makes the result empty.
 */
function plus(a: FormulaValue, b: FormulaValue): FormulaValue {
  if (isList(a) || isList(b)) {
    return [...expectList(a), ...expectList(b)];
  }
  if (typeof a === 'string' || typeof b === 'string') {
    return a == null || b == null ? null : toText(a) + toText(b);
  }
  if (a == null && b == null) return null;
  return expectNumber(a, '+') + expectNumber(b, '+');
}

function divide(a: FormulaValue, b: FormulaValue): FormulaValue {
  if (a == null || b == null) return null;
  const divisor = expectNumber(b, '/');
  if (divisor === 0) {
    throw new FormulaError('Division by zero');
  }
  return expectNumber(a, '/') / divisor;
}

function binary(op: string, a: FormulaValue, b: FormulaValue): FormulaValue {
  switch (op) {
    case '+':
      return plus(a, b);
    case '-':
      if (a == null || b == null) return null;
      return expectNumber(a, '-') - expectNumber(b, '-');
    case '*':
      if (a == null || b == null) return null;
      return expectNumber(a, '*') * expectNumber(b, '*');
    case '/':
      return divide(a, b);
    case '%':
      if (a == null || b == null) return null;
      return expectNumber(a, '%') % expectNumber(b, '%');
    case '^':
      if (a == null || b == null) return null;
      return expectNumber(a, '^') ** expectNumber(b, '^');
    case '==':
      return equals(a, b);
    case '!=':
      return !equals(a, b);
    case '<':
      return compare(a, b, op) < 0;
    case '<=':
      return compare(a, b, op) <= 0;
    case '>':
      return compare(a, b, op) > 0;
    case '>=':
      return compare(a, b, op) >= 0;
  }
  throw new FormulaError(`Unknown operator ${op}`);
}

/** Evaluates a parsed formula for one row. Throws FormulaError. */
export function evaluateFormula(
  root: FormulaNode,
  context: EvalContext
): FormulaValue {
  const evaluate: Evaluate = (node, vars = {}) => {
    const evaluateIn: Evaluate = (child, more) =>
      evaluate(child, more ? { ...vars, ...more } : vars);
    switch (node.kind) {
      case 'number':
      case 'string':
      case 'boolean':
        return node.value;
      case 'list':
        return node.items.map(item => evaluateIn(item));
      case 'prop':
        return context.prop(node.ref);
      case 'variable':
        if (node.name === '\0null') return null;
        if (node.name === '\0now') return date(context.now());
        if (node.name in vars) return vars[node.name];
        throw new FormulaError(`Unknown name "${node.name}"`);
      case 'unary': {
        const value = evaluateIn(node.arg);
        return node.op === '!'
          ? !truthy(value)
          : value == null
            ? null
            : -expectNumber(value, '-');
      }
      case 'binary':
        if (node.op === '&&') {
          return (
            truthy(evaluateIn(node.left)) && truthy(evaluateIn(node.right))
          );
        }
        if (node.op === '||') {
          return (
            truthy(evaluateIn(node.left)) || truthy(evaluateIn(node.right))
          );
        }
        return binary(node.op, evaluateIn(node.left), evaluateIn(node.right));
      case 'conditional':
        return truthy(evaluateIn(node.test))
          ? evaluateIn(node.consequent)
          : evaluateIn(node.otherwise);
      case 'call': {
        if (node.method && node.name === 'prop') {
          const [self, name] = node.args;
          const target = evaluateIn(self);
          const key = name ? toText(evaluateIn(name)) : '';
          if (isRow(target)) return target.prop(key);
          if (isList(target)) {
            return target.map(item => (isRow(item) ? item.prop(key) : null));
          }
          throw new FormulaError(
            `prop("${key}") needs a page, got ${describe(target)}`
          );
        }
        const fn = FUNCTIONS[node.name];
        if (!fn) {
          throw new FormulaError(`Unknown function ${node.name}()`);
        }
        return fn(node.args, evaluateIn);
      }
    }
  };
  return evaluate(root);
}
