import { aggregate } from '../../properties/rollup/aggregate';

/** The key group-by configs give rows with no value. */
export const EMPTY_KEY = 'Ungroups';
export const OTHER_KEY = '__other__';
export const SINGLE_SERIES = 'value';

export const MAX_ROWS = 5000;
export const MAX_BUCKETS = 200;
export const MAX_SERIES = 20;

export type AggregateFn =
  | 'sum'
  | 'average'
  | 'median'
  | 'min'
  | 'max'
  | 'count_values'
  | 'count_unique';

export type YConfig =
  | { fn: 'count' }
  | { fn: 'value' | AggregateFn; columnId: string };

/** Y functions of a grouped X; a per row X uses `value`. */
export type GroupedFn = 'count' | AggregateFn;

export type Order = 'key' | 'value-desc' | 'value-asc' | 'view';

/** A bucket a row falls in, from a group-by config. */
export type Bucket = {
  key: string;
  label: string;
  /** For ordering by key: a number for dates and numbers. */
  value?: unknown;
  color?: string;
};

/** One row, reduced to what the chart needs. */
export type ChartRow = {
  xs: Bucket[];
  /** Empty when the chart has no series. */
  series: Bucket[];
  /** The Y column's number; unused for count. */
  y: number | null;
};

export type ChartOptions = {
  fn: GroupedFn;
  order: Order;
  hideEmpty: boolean;
  topN: number | null;
  cumulative: boolean;
  /** Key order from the config's default keys (option order), if any. */
  keyRank?: (key: string) => number | undefined;
  /** Every bucket between two, for a gap free time axis. */
  fill?: (from: Bucket, to: Bucket) => Bucket[];
};

export type ChartPoint = {
  key: string;
  label: string;
  color?: string;
} & Record<string, number | string | null | undefined>;

export type ChartSeries = { key: string; label: string; color?: string };

export type ChartData = {
  points: ChartPoint[];
  series: ChartSeries[];
  /** Buckets dropped by the bucket cap. */
  truncatedBuckets: boolean;
};

type Cell = { values: number[] };
type XEntry = {
  bucket: Bucket;
  first: number;
  cells: Map<string, Cell>;
};

/**
 * Functions that count or add: an empty bucket is 0 and the Y axis has
 * whole numbers when they count. Average, median, min and max of nothing
 * have no value, so their empty buckets are gaps.
 */
const ZERO_WHEN_EMPTY = new Set<GroupedFn>([
  'count',
  'sum',
  'count_values',
  'count_unique',
]);

const COUNTING = new Set<YConfig['fn']>([
  'count',
  'count_values',
  'count_unique',
]);

/** Whether the value axis may show fractions: not for counts. */
export const allowDecimals = (fn: YConfig['fn']) => !COUNTING.has(fn);

const result = (fn: GroupedFn, values: number[]): number | null =>
  fn === 'count'
    ? values.length
    : ((aggregate(fn, values).value as number | null) ??
      (ZERO_WHEN_EMPTY.has(fn) ? 0 : null));

const total = (fn: GroupedFn, entry: XEntry) => {
  let sum = 0;
  for (const cell of entry.cells.values()) {
    sum += result(fn, cell.values) ?? 0;
  }
  return sum;
};

function compareKeys(a: XEntry, b: XEntry, options: ChartOptions): number {
  if (a.bucket.key === EMPTY_KEY) return 1;
  if (b.bucket.key === EMPTY_KEY) return -1;
  if (a.bucket.key === OTHER_KEY) return 1;
  if (b.bucket.key === OTHER_KEY) return -1;
  const ra = options.keyRank?.(a.bucket.key);
  const rb = options.keyRank?.(b.bucket.key);
  if (ra != null && rb != null) return ra - rb;
  if (
    typeof a.bucket.value === 'number' &&
    typeof b.bucket.value === 'number'
  ) {
    return a.bucket.value - b.bucket.value;
  }
  return a.bucket.label.localeCompare(b.bucket.label);
}

function merge(entries: XEntry[], key: string, label: string): XEntry {
  const cells = new Map<string, Cell>();
  for (const entry of entries) {
    for (const [series, cell] of entry.cells) {
      const target = cells.get(series) ?? { values: [] };
      target.values.push(...cell.values);
      cells.set(series, target);
    }
  }
  return {
    bucket: { key, label },
    first: Math.min(...entries.map(entry => entry.first)),
    cells,
  };
}

/**
 * Buckets rows by X (and series), aggregates Y per bucket, orders the
 * buckets, folds all but the top N into "Other", fills time gaps and makes
 * running totals. Pure.
 */
export function computeChart(
  rows: readonly ChartRow[],
  options: ChartOptions
): ChartData {
  const entries = new Map<string, XEntry>();
  const seriesBuckets = new Map<string, Bucket & { first: number }>();

  rows.forEach((row, index) => {
    const series = row.series.length
      ? row.series
      : [{ key: SINGLE_SERIES, label: SINGLE_SERIES }];
    for (const x of row.xs) {
      if (options.hideEmpty && x.key === EMPTY_KEY) continue;
      let entry = entries.get(x.key);
      if (!entry) {
        entry = { bucket: x, first: index, cells: new Map() };
        entries.set(x.key, entry);
      }
      for (const s of series) {
        if (options.hideEmpty && s.key === EMPTY_KEY && row.series.length) {
          continue;
        }
        if (!seriesBuckets.has(s.key)) {
          seriesBuckets.set(s.key, { ...s, first: index });
        }
        const cell = entry.cells.get(s.key) ?? { values: [] };
        if (options.fn === 'count') {
          cell.values.push(1);
        } else if (row.y != null) {
          cell.values.push(row.y);
        }
        entry.cells.set(s.key, cell);
      }
    }
  });

  let list = [...entries.values()];

  if (options.topN != null && options.topN > 0 && list.length > options.topN) {
    const ranked = list.toSorted(
      (a, b) => total(options.fn, b) - total(options.fn, a)
    );
    const kept = ranked.slice(0, options.topN);
    const rest = ranked.slice(options.topN);
    list = [...kept, merge(rest, OTHER_KEY, 'Other')];
  }

  switch (options.order) {
    case 'value-desc':
      list.sort((a, b) => total(options.fn, b) - total(options.fn, a));
      break;
    case 'value-asc':
      list.sort((a, b) => total(options.fn, a) - total(options.fn, b));
      break;
    case 'view':
      list.sort((a, b) => a.first - b.first);
      break;
    default: {
      list.sort((a, b) => compareKeys(a, b, options));
      if (options.fill) {
        const dated = list.filter(
          entry =>
            entry.bucket.key !== EMPTY_KEY && entry.bucket.key !== OTHER_KEY
        );
        const first = dated[0];
        const last = dated.at(-1);
        if (first && last && first !== last) {
          const filled = options.fill(first.bucket, last.bucket).map(
            bucket =>
              entries.get(bucket.key) ?? {
                bucket,
                first: Number.MAX_SAFE_INTEGER,
                cells: new Map(),
              }
          );
          list = [...filled, ...list.filter(entry => !dated.includes(entry))];
        }
      }
    }
  }

  const truncatedBuckets = list.length > MAX_BUCKETS;
  list = list.slice(0, MAX_BUCKETS);

  let series = [...seriesBuckets.values()].sort((a, b) => a.first - b.first);
  if (series.length > MAX_SERIES) {
    series = series.slice(0, MAX_SERIES - 1);
    const keep = new Set(series.map(s => s.key));
    for (const entry of list) {
      const other: Cell = { values: [] };
      for (const [key, cell] of entry.cells) {
        if (!keep.has(key)) other.values.push(...cell.values);
      }
      entry.cells.set(OTHER_KEY, other);
    }
    series.push({ key: OTHER_KEY, label: 'Other', first: Infinity });
  }

  const running = new Map<string, number>();
  const points = list.map(entry => {
    const point: ChartPoint = {
      key: entry.bucket.key,
      label: entry.bucket.label,
      color: entry.bucket.color,
    };
    for (const s of series) {
      const cell = entry.cells.get(s.key);
      let value = result(options.fn, cell?.values ?? []);
      if (options.cumulative) {
        const sum = (running.get(s.key) ?? 0) + (value ?? 0);
        running.set(s.key, sum);
        value = sum;
      }
      point[s.key] = value;
    }
    return point;
  });

  return {
    points,
    series: series.map(({ key, label, color }) => ({ key, label, color })),
    truncatedBuckets,
  };
}

/** One row of a per row chart: its label and its Y value. */
export type ValueRow = { key: string; label: string; y: number | null };

export type ValueOptions = Pick<
  ChartOptions,
  'order' | 'hideEmpty' | 'cumulative'
>;

/**
 * One point per row, in view order unless ordered by label or value. With
 * hide empty off, a row with no Y value stays as a gap. Pure.
 */
export function computeValueChart(
  rows: readonly ValueRow[],
  options: ValueOptions
): ChartData {
  let list = options.hideEmpty ? rows.filter(row => row.y != null) : [...rows];
  const byValue = (sign: number) => (a: ValueRow, b: ValueRow) => {
    if (a.y == null) return b.y == null ? 0 : 1;
    if (b.y == null) return -1;
    return sign * (a.y - b.y);
  };
  switch (options.order) {
    case 'key':
      list.sort((a, b) =>
        a.label.localeCompare(b.label, undefined, { numeric: true })
      );
      break;
    case 'value-desc':
      list.sort(byValue(-1));
      break;
    case 'value-asc':
      list.sort(byValue(1));
      break;
  }
  const truncatedBuckets = list.length > MAX_BUCKETS;
  list = list.slice(0, MAX_BUCKETS);
  let running = 0;
  const points = list.map(row => {
    let value = row.y;
    if (options.cumulative && value != null) {
      running += value;
      value = running;
    }
    return { key: row.key, label: row.label, [SINGLE_SERIES]: value };
  });
  return {
    points,
    series: [{ key: SINGLE_SERIES, label: SINGLE_SERIES }],
    truncatedBuckets,
  };
}
