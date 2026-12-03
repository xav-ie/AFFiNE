import { signal } from '@preact/signals-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { evalFilter } from '../core/filter/eval.js';
import { filterMatcher } from '../core/filter/filter-fn/matcher.js';
import { generateDefaultValues } from '../core/filter/generate-default-values.js';
import { literalItemsMatcher } from '../core/filter/literal/matcher.js';
import {
  type RelativeDate,
  relativeDateLabel,
  relativeDateRange,
} from '../core/filter/relative-date.js';
import type { FilterGroup } from '../core/filter/types.js';
import { t } from '../core/logical/type-presets.js';

/** Wednesday 2026-12-02, 15:00 local time. */
const NOW = new Date(2026, 11, 2, 15).getTime();

const local = (y: number, m: number, d: number, end = false) =>
  end
    ? new Date(y, m, d, 23, 59, 59, 999).getTime()
    : new Date(y, m, d).getTime();

const period = (
  unit: 'day' | 'week' | 'month' | 'year',
  offset: number
): RelativeDate => ({ kind: 'period', unit, offset });

const where = (fn: string, value: RelativeDate): FilterGroup => ({
  type: 'group',
  op: 'and',
  conditions: [
    {
      type: 'filter',
      left: { type: 'ref', name: 'due' },
      function: fn,
      args: [{ type: 'literal', value }],
    },
  ],
});

afterEach(() => {
  vi.useRealTimers();
});

describe('relativeDateRange', () => {
  it.each([
    [period('day', 0), local(2026, 11, 2), local(2026, 11, 2, true)],
    [period('day', -1), local(2026, 11, 1), local(2026, 11, 1, true)],
    [period('day', 1), local(2026, 11, 3), local(2026, 11, 3, true)],
    [period('week', 0), local(2026, 10, 29), local(2026, 11, 5, true)],
    [period('week', -1), local(2026, 10, 22), local(2026, 10, 28, true)],
    [period('week', 1), local(2026, 11, 6), local(2026, 11, 12, true)],
    [period('month', 0), local(2026, 11, 1), local(2026, 11, 31, true)],
    [period('month', -1), local(2026, 10, 1), local(2026, 10, 30, true)],
    [period('month', 1), local(2027, 0, 1), local(2027, 0, 31, true)],
    [period('year', 0), local(2026, 0, 1), local(2026, 11, 31, true)],
    [period('year', -1), local(2025, 0, 1), local(2025, 11, 31, true)],
    [period('year', 1), local(2027, 0, 1), local(2027, 11, 31, true)],
    [
      { kind: 'days', direction: 'past', count: 7 } as const,
      local(2026, 10, 25),
      local(2026, 11, 2, true),
    ],
    [
      { kind: 'days', direction: 'next', count: 30 } as const,
      local(2026, 11, 2),
      local(2027, 0, 1, true),
    ],
  ])('%j', (value, start, end) => {
    expect(relativeDateRange(value, NOW)).toEqual([start, end]);
  });

  it('labels presets and day counts', () => {
    expect(relativeDateLabel(period('day', 0))).toBe('Today');
    expect(relativeDateLabel(period('week', -1))).toBe('Last week');
    expect(relativeDateLabel(period('year', 1))).toBe('Next year');
    expect(relativeDateLabel(period('month', -3))).toBe('3 months ago');
    expect(
      relativeDateLabel({ kind: 'days', direction: 'past', count: 14 })
    ).toBe('Past 14 days');
    expect(
      relativeDateLabel({ kind: 'days', direction: 'next', count: 1 })
    ).toBe('Next 1 day');
  });
});

describe('relative date filters', () => {
  const rows = {
    yesterday: local(2026, 11, 1, true),
    today: local(2026, 11, 2) + 1,
    tomorrow: local(2026, 11, 3),
    empty: null,
  };
  const matching = (filter: FilterGroup) =>
    Object.entries(rows)
      .filter(([, due]) => evalFilter(filter, { due }))
      .map(([name]) => name);

  it('is, before and after a period', () => {
    vi.useFakeTimers({ now: NOW });
    expect(matching(where('x-date-is-relative', period('day', 0)))).toEqual([
      'today',
    ]);
    expect(matching(where('x-date-before-relative', period('day', 0)))).toEqual(
      ['yesterday']
    );
    expect(matching(where('x-date-after-relative', period('day', 0)))).toEqual([
      'tomorrow',
    ]);
    expect(
      matching(
        where('x-date-is-relative', {
          kind: 'days',
          direction: 'past',
          count: 1,
        })
      )
    ).toEqual(['yesterday', 'today']);
  });

  it('is evaluated against the time the filter runs', () => {
    const filter = where('x-date-is-relative', period('day', 0));
    vi.useFakeTimers({ now: NOW });
    expect(matching(filter)).toEqual(['today']);
    vi.setSystemTime(NOW + 24 * 60 * 60 * 1000);
    expect(matching(filter)).toEqual(['tomorrow']);
  });

  it('keeps the absolute filters as they are', () => {
    const before = matching({
      type: 'group',
      op: 'and',
      conditions: [
        {
          type: 'filter',
          left: { type: 'ref', name: 'due' },
          function: 'before',
          args: [{ type: 'literal', value: local(2026, 11, 2) }],
        },
      ],
    });
    expect(before).toEqual(['yesterday']);
  });

  it('are offered for date columns next to the absolute ones', () => {
    const names = filterMatcher
      .filterListBySelfType(t.date.instance())
      .map(f => f.name);
    expect(names.slice(0, 5)).toEqual([
      'before',
      'after',
      'x-date-is-relative',
      'x-date-before-relative',
      'x-date-after-relative',
    ]);
  });

  it('a stock client that lacks a function keeps the rows', () => {
    expect(matching(where('x-unknown-function', period('day', 0)))).toEqual(
      Object.keys(rows)
    );
  });

  it('a new row in an "is today" view defaults to today', () => {
    vi.useFakeTimers({ now: NOW });
    expect(
      generateDefaultValues(where('x-date-is-relative', period('day', 0)), [])
    ).toEqual({ due: local(2026, 11, 2) });
  });

  it('has an argument editor', () => {
    const onChange = vi.fn();
    const items = literalItemsMatcher.getItems(
      t.relativeDate.instance(),
      signal(undefined),
      onChange
    );
    expect(items).toHaveLength(2);
  });
});
