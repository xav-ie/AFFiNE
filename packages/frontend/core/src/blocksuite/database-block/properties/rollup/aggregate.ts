/**
 * Rollup functions over the values of the related rows' target property, one
 * value per related row. Pure: no data source access.
 */

/** One related row's value: lists for multi-valued properties. */
export type RowValue = number | boolean | string | readonly string[] | null;

export type AggregateResult =
  | { type: 'number'; value: number | null }
  | { type: 'date'; value: number | null }
  | { type: 'list'; value: string[] };

export type ResultKind = 'list' | 'number' | 'percent' | 'date';

export type RollupGroup =
  | 'show'
  | 'count'
  | 'percent'
  | 'number'
  | 'date'
  | 'checkbox';

type FunctionConfig = {
  label: string;
  group: RollupGroup;
  result: ResultKind;
  run: (rows: readonly RowValue[]) => AggregateResult;
};

const DAY = 24 * 60 * 60 * 1000;

export const isEmptyValue = (value: RowValue | undefined) =>
  value == null ||
  value === '' ||
  value === false ||
  (typeof value === 'number' && Number.isNaN(value)) ||
  (Array.isArray(value) && value.length === 0);

/** Every non-empty value, with list values spread into their items. */
const items = (rows: readonly RowValue[]): string[] =>
  rows.flatMap(value => {
    if (Array.isArray(value)) {
      return value.filter(item => item !== '');
    }
    return isEmptyValue(value) ? [] : [String(value)];
  });

const numbers = (rows: readonly RowValue[]): number[] =>
  rows.filter(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value)
  );

const number = (value: number | null): AggregateResult => ({
  type: 'number',
  value,
});

const date = (value: number | null): AggregateResult => ({
  type: 'date',
  value,
});

const percent = (part: number, total: number) =>
  number(total === 0 ? 0 : (part / total) * 100);

const countEmpty = (rows: readonly RowValue[]) =>
  rows.filter(value => isEmptyValue(value)).length;

const countChecked = (rows: readonly RowValue[]) =>
  rows.filter(value => value === true).length;

const min = (values: number[]) => (values.length ? Math.min(...values) : null);

const max = (values: number[]) => (values.length ? Math.max(...values) : null);

const span = (values: number[]) =>
  values.length ? Math.max(...values) - Math.min(...values) : null;

function median(values: number[]): number | null {
  if (!values.length) {
    return null;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export const rollupFunctions = {
  show_original: {
    label: 'Show original',
    group: 'show',
    result: 'list',
    run: rows => ({ type: 'list', value: items(rows) }),
  },
  show_unique: {
    label: 'Show unique values',
    group: 'show',
    result: 'list',
    run: rows => ({ type: 'list', value: [...new Set(items(rows))] }),
  },
  count_all: {
    label: 'Count all',
    group: 'count',
    result: 'number',
    run: rows => number(rows.length),
  },
  count_values: {
    label: 'Count values',
    group: 'count',
    result: 'number',
    run: rows => number(items(rows).length),
  },
  count_unique: {
    label: 'Count unique values',
    group: 'count',
    result: 'number',
    run: rows => number(new Set(items(rows)).size),
  },
  count_empty: {
    label: 'Count empty',
    group: 'count',
    result: 'number',
    run: rows => number(countEmpty(rows)),
  },
  count_not_empty: {
    label: 'Count not empty',
    group: 'count',
    result: 'number',
    run: rows => number(rows.length - countEmpty(rows)),
  },
  percent_empty: {
    label: 'Percent empty',
    group: 'percent',
    result: 'percent',
    run: rows => percent(countEmpty(rows), rows.length),
  },
  percent_not_empty: {
    label: 'Percent not empty',
    group: 'percent',
    result: 'percent',
    run: rows => percent(rows.length - countEmpty(rows), rows.length),
  },
  sum: {
    label: 'Sum',
    group: 'number',
    result: 'number',
    run: rows => number(numbers(rows).reduce((a, b) => a + b, 0)),
  },
  average: {
    label: 'Average',
    group: 'number',
    result: 'number',
    run: rows => {
      const values = numbers(rows);
      return number(
        values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
      );
    },
  },
  median: {
    label: 'Median',
    group: 'number',
    result: 'number',
    run: rows => number(median(numbers(rows))),
  },
  min: {
    label: 'Min',
    group: 'number',
    result: 'number',
    run: rows => number(min(numbers(rows))),
  },
  max: {
    label: 'Max',
    group: 'number',
    result: 'number',
    run: rows => number(max(numbers(rows))),
  },
  range: {
    label: 'Range',
    group: 'number',
    result: 'number',
    run: rows => number(span(numbers(rows))),
  },
  earliest_date: {
    label: 'Earliest date',
    group: 'date',
    result: 'date',
    run: rows => date(min(numbers(rows))),
  },
  latest_date: {
    label: 'Latest date',
    group: 'date',
    result: 'date',
    run: rows => date(max(numbers(rows))),
  },
  date_range: {
    label: 'Date range (days)',
    group: 'date',
    result: 'number',
    run: rows => {
      const days = span(numbers(rows));
      return number(days == null ? null : Math.round(days / DAY));
    },
  },
  checked: {
    label: 'Checked',
    group: 'checkbox',
    result: 'number',
    run: rows => number(countChecked(rows)),
  },
  unchecked: {
    label: 'Unchecked',
    group: 'checkbox',
    result: 'number',
    run: rows => number(rows.length - countChecked(rows)),
  },
  percent_checked: {
    label: 'Percent checked',
    group: 'checkbox',
    result: 'percent',
    run: rows => percent(countChecked(rows), rows.length),
  },
  percent_unchecked: {
    label: 'Percent unchecked',
    group: 'checkbox',
    result: 'percent',
    run: rows => percent(rows.length - countChecked(rows), rows.length),
  },
} satisfies Record<string, FunctionConfig>;

export type RollupFn = keyof typeof rollupFunctions;

export const ROLLUP_FNS = Object.keys(rollupFunctions) as RollupFn[];

export function aggregate(
  fn: RollupFn,
  rows: readonly RowValue[]
): AggregateResult {
  return rollupFunctions[fn].run(rows);
}
