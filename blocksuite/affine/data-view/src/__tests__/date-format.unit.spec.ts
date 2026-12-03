import { describe, expect, it } from 'vitest';

import { dateFilter } from '../core/filter/filter-fn/date.js';
import { groupByMatchers } from '../core/group-by/define.js';
import { t } from '../core/logical/type-presets.js';
import { formatDate, validTime } from '../core/utils/date.js';
import { datePropertyModelConfig } from '../property-presets/date/define.js';

/** Values a date cell, formula or import can hold besides a valid time. */
const invalid = [
  undefined,
  null,
  Number.NaN,
  Infinity,
  1e20,
  '2026-03-01',
  { kind: 'period', unit: 'day', offset: 0 },
  new Date(Number.NaN),
];

const MARCH = new Date(2026, 2, 1).getTime();

describe('formatDate', () => {
  it.each(invalid.map(value => [value]))('%j formats as empty', value => {
    expect(validTime(value)).toBeUndefined();
    expect(formatDate(value, 'yyyy/MM/dd')).toBe('');
  });

  it('formats a valid time or Date', () => {
    expect(formatDate(MARCH, 'yyyy/MM/dd')).toBe('2026/03/01');
    expect(formatDate(new Date(MARCH), 'MMM yyyy')).toBe('Mar 2026');
  });
});

describe('date formatters never throw on an invalid date', () => {
  it.each(invalid.map(value => [value]))(
    'before and after filter labels with %j',
    value => {
      for (const name of ['before', 'after']) {
        const config = dateFilter.find(filter => filter.name === name)!;
        const shortString = config.shortString as (arg: unknown) => unknown;
        expect(shortString({ value, type: t.date.instance() })).toBe(undefined);
      }
    }
  );

  it.each(invalid.map(value => [value]))('date cell text with %j', value => {
    const toString = datePropertyModelConfig.config.rawValue.toString as (
      arg: unknown
    ) => string;
    expect(toString({ value })).toBe('');
  });

  it.each(invalid.map(value => [value]))('date groups with %j', value => {
    const type = t.date.instance();
    for (const config of groupByMatchers.filter(config =>
      config.name.startsWith('date-')
    )) {
      expect(config.valuesGroup(value, type)).toEqual([
        { key: 'Ungroups', value: null },
      ]);
      expect(config.groupName(type, value)).toBe('');
    }
  });

  it('still labels valid dates', () => {
    const before = dateFilter.find(filter => filter.name === 'before')!;
    const shortString = before.shortString as (arg: unknown) => unknown;
    expect(shortString({ value: MARCH, type: t.date.instance() })).toBe(
      ' < 2026/03/01'
    );
    const month = groupByMatchers.find(config => config.name === 'date-month')!;
    expect(month.groupName(t.date.instance(), MARCH)).toBe('Mar 2026');
  });
});
