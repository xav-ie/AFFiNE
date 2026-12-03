import { describe, expect, test } from 'vitest';

import {
  aggregate,
  type AggregateResult,
  ROLLUP_FNS,
  type RollupFn,
  type RowValue,
} from '../aggregate';

const DAY = 24 * 60 * 60 * 1000;
const numbers: RowValue[] = [3, null, 1, 4, 1, 5];
const tags: RowValue[] = [['a', 'b'], [], ['b'], null, ['c']];
const checks: RowValue[] = [true, false, true, true];
const dates: RowValue[] = [10 * DAY, null, 2 * DAY, 7 * DAY];

const n = (value: number | null): AggregateResult => ({
  type: 'number',
  value,
});
const d = (value: number | null): AggregateResult => ({ type: 'date', value });
const l = (value: string[]): AggregateResult => ({ type: 'list', value });

const cases: [RollupFn, RowValue[], AggregateResult][] = [
  ['show_original', tags, l(['a', 'b', 'b', 'c'])],
  ['show_original', ['x', '', 'y'], l(['x', 'y'])],
  ['show_unique', tags, l(['a', 'b', 'c'])],
  ['count_all', tags, n(5)],
  ['count_all', [], n(0)],
  ['count_values', tags, n(4)],
  ['count_unique', tags, n(3)],
  ['count_empty', tags, n(2)],
  ['count_not_empty', tags, n(3)],
  ['percent_empty', tags, n(40)],
  ['percent_not_empty', tags, n(60)],
  ['percent_empty', [], n(0)],
  ['sum', numbers, n(14)],
  ['sum', [], n(0)],
  ['average', numbers, n(2.8)],
  ['average', [null], n(null)],
  ['median', numbers, n(3)],
  ['median', [4, 1, 3, 2], n(2.5)],
  ['min', numbers, n(1)],
  ['max', numbers, n(5)],
  ['range', numbers, n(4)],
  ['range', [], n(null)],
  ['earliest_date', dates, d(2 * DAY)],
  ['latest_date', dates, d(10 * DAY)],
  ['latest_date', [], d(null)],
  ['date_range', dates, n(8)],
  ['checked', checks, n(3)],
  ['unchecked', checks, n(1)],
  ['percent_checked', checks, n(75)],
  ['percent_unchecked', checks, n(25)],
  ['percent_checked', [], n(0)],
];

describe('aggregate', () => {
  test.each(cases)('%s of %j', (fn, rows, expected) => {
    expect(aggregate(fn, rows)).toEqual(expected);
  });

  test('every function has a case', () => {
    const covered = new Set(cases.map(([fn]) => fn));
    expect(ROLLUP_FNS.filter(fn => !covered.has(fn))).toEqual([]);
  });
});
