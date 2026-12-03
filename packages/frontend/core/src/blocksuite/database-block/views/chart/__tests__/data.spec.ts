import { describe, expect, test } from 'vitest';

import {
  allowDecimals,
  type Bucket,
  type ChartOptions,
  type ChartRow,
  computeChart,
  computeValueChart,
  EMPTY_KEY,
  OTHER_KEY,
  SINGLE_SERIES,
} from '../data';

const b = (key: string, value: unknown = key): Bucket => ({
  key,
  label: key.toUpperCase(),
  value,
});
const row = (
  xs: string[],
  y: number | null = null,
  series: string[] = []
): ChartRow => ({
  xs: xs.map(x => b(x)),
  series: series.map(s => b(s)),
  y,
});

const options = (patch: Partial<ChartOptions> = {}): ChartOptions => ({
  fn: 'count',
  order: 'key',
  hideEmpty: false,
  topN: null,
  cumulative: false,
  ...patch,
});

const values = (data: ReturnType<typeof computeChart>, key = SINGLE_SERIES) =>
  Object.fromEntries(data.points.map(point => [point.key, point[key]]));

describe('computeChart', () => {
  test('counts rows per bucket; a multi value row counts in each of its buckets', () => {
    const data = computeChart(
      [row(['a', 'b']), row(['a']), row([EMPTY_KEY])],
      options()
    );
    expect(values(data)).toEqual({ a: 2, b: 1, [EMPTY_KEY]: 1 });
    expect(data.points.map(point => point.key)).toEqual(['a', 'b', EMPTY_KEY]);
  });

  test.each([
    ['sum', 12],
    ['average', 4],
    ['median', 3],
    ['min', 1],
    ['max', 8],
    ['count_values', 3],
    ['count_unique', 3],
  ] as const)('%s of the Y column', (fn, expected) => {
    const data = computeChart(
      [row(['a'], 3), row(['a'], 1), row(['a'], 8), row(['a'], null)],
      options({ fn })
    );
    expect(values(data).a).toBe(expected);
  });

  test('series split each bucket; missing series count as 0', () => {
    const data = computeChart(
      [
        row(['a'], null, ['x']),
        row(['a'], null, ['y']),
        row(['b'], null, ['x']),
      ],
      options()
    );
    expect(data.series.map(s => s.key)).toEqual(['x', 'y']);
    expect(data.points).toEqual([
      { key: 'a', label: 'A', color: undefined, x: 1, y: 1 },
      { key: 'b', label: 'B', color: undefined, x: 1, y: 0 },
    ]);
  });

  test('hide empty drops the "No value" bucket', () => {
    const data = computeChart(
      [row(['a']), row([EMPTY_KEY])],
      options({ hideEmpty: true })
    );
    expect(data.points.map(point => point.key)).toEqual(['a']);
  });

  test('top N keeps the largest buckets and folds the rest into Other', () => {
    const rows = [
      ...Array.from({ length: 5 }, () => row(['a'])),
      ...Array.from({ length: 3 }, () => row(['b'])),
      row(['c']),
      row(['d']),
    ];
    const data = computeChart(rows, options({ topN: 2 }));
    expect(values(data)).toEqual({ a: 5, b: 3, [OTHER_KEY]: 2 });
    expect(data.points.at(-1)?.label).toBe('Other');
  });

  test('order by value, by key rank and by first appearance', () => {
    const rows = [row(['b']), row(['c']), row(['c']), row(['a'])];
    const keys = (patch: Partial<ChartOptions>) =>
      computeChart(rows, options(patch)).points.map(point => point.key);
    expect(keys({ order: 'key' })).toEqual(['a', 'b', 'c']);
    expect(keys({ order: 'value-desc' })[0]).toBe('c');
    expect(keys({ order: 'value-asc' }).at(-1)).toBe('c');
    expect(keys({ order: 'view' })).toEqual(['b', 'c', 'a']);
    expect(
      keys({ order: 'key', keyRank: key => ['c', 'a', 'b'].indexOf(key) })
    ).toEqual(['c', 'a', 'b']);
  });

  test('numeric keys order numerically and gaps are filled', () => {
    const rows = [
      { xs: [b('m3', 3)], series: [], y: null },
      { xs: [b('m1', 1)], series: [], y: null },
    ];
    const data = computeChart(
      rows,
      options({
        fill: (from, to) => {
          const out: Bucket[] = [];
          for (let i = Number(from.value); i <= Number(to.value); i++) {
            out.push(b(`m${i}`, i));
          }
          return out;
        },
      })
    );
    expect(data.points.map(point => [point.key, point.value])).toEqual([
      ['m1', 1],
      ['m2', 0],
      ['m3', 1],
    ]);
  });

  test.each([
    ['count', 0],
    ['sum', 0],
    ['count_values', 0],
    ['count_unique', 0],
    ['average', null],
    ['median', null],
    ['min', null],
    ['max', null],
  ] as const)('a filled empty bucket is %s → %s', (fn, empty) => {
    const rows = [
      { xs: [b('m1', 1)], series: [], y: 4 },
      { xs: [b('m3', 3)], series: [], y: 6 },
    ];
    const data = computeChart(
      rows,
      options({
        fn,
        fill: (from, to) => {
          const out: Bucket[] = [];
          for (let i = Number(from.value); i <= Number(to.value); i++) {
            out.push(b(`m${i}`, i));
          }
          return out;
        },
      })
    );
    expect(values(data).m2).toBe(empty);
  });

  test('a series missing from a bucket is 0 for sum and a gap for average', () => {
    const rows = [row(['a'], 2, ['x']), row(['b'], 3, ['y'])];
    expect(computeChart(rows, options({ fn: 'sum' })).points[0]?.y).toBe(0);
    expect(
      computeChart(rows, options({ fn: 'average' })).points[0]?.y
    ).toBeNull();
  });

  test('count axes have whole number ticks', () => {
    expect(allowDecimals('count')).toBe(false);
    expect(allowDecimals('count_values')).toBe(false);
    expect(allowDecimals('count_unique')).toBe(false);
    expect(allowDecimals('sum')).toBe(true);
    expect(allowDecimals('average')).toBe(true);
    expect(allowDecimals('value')).toBe(true);
  });

  test('cumulative makes running totals per series', () => {
    const rows = [
      { xs: [b('d1', 1)], series: [], y: 2 },
      { xs: [b('d2', 2)], series: [], y: 3 },
      { xs: [b('d3', 3)], series: [], y: 5 },
    ];
    const data = computeChart(rows, options({ fn: 'sum', cumulative: true }));
    expect(data.points.map(point => point.value)).toEqual([2, 5, 10]);
  });
});

describe('computeValueChart', () => {
  const rows = [
    { key: 'r1', label: 'Event 10', y: 5 },
    { key: 'r2', label: 'Event 9', y: null },
    { key: 'r3', label: 'Event 2', y: 7 },
  ];
  const run = (patch: Partial<ChartOptions> = {}) =>
    computeValueChart(rows, {
      order: 'view',
      hideEmpty: false,
      cumulative: false,
      ...patch,
    }).points.map(point => [point.label, point[SINGLE_SERIES]]);

  test('one point per row in row order; empty values stay as gaps', () => {
    expect(run()).toEqual([
      ['Event 10', 5],
      ['Event 9', null],
      ['Event 2', 7],
    ]);
  });

  test('hide empty drops rows with no value', () => {
    expect(run({ hideEmpty: true }).map(([label]) => label)).toEqual([
      'Event 10',
      'Event 2',
    ]);
  });

  test('order by label is natural; order by value puts gaps last', () => {
    expect(run({ order: 'key' }).map(([label]) => label)).toEqual([
      'Event 2',
      'Event 9',
      'Event 10',
    ]);
    expect(run({ order: 'value-desc' }).map(([, value]) => value)).toEqual([
      7,
      5,
      null,
    ]);
    expect(run({ order: 'value-asc' }).map(([, value]) => value)).toEqual([
      5,
      7,
      null,
    ]);
  });

  test('cumulative runs over the values and keeps gaps', () => {
    expect(run({ cumulative: true }).map(([, value]) => value)).toEqual([
      5,
      null,
      12,
    ]);
  });
});
