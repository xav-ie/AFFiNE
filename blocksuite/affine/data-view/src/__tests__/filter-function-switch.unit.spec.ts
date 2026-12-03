import { signal } from '@preact/signals-core';
import { describe, expect, it } from 'vitest';

import type { Variable } from '../core/expression/types.js';
import type { RelativeDate } from '../core/filter/relative-date.js';
import type { SingleFilter } from '../core/filter/types.js';
import { changeFilterFunction } from '../core/filter/utils.js';
import { t } from '../core/logical/type-presets.js';
import { FilterConditionView } from '../widget-presets/quick-setting-bar/filter/condition-view.js';

const today: RelativeDate = { kind: 'period', unit: 'day', offset: 0 };
const date = new Date(2026, 11, 2).getTime();

const condition = (fn: string, value?: unknown): SingleFilter => ({
  type: 'filter',
  left: { type: 'ref', name: 'due' },
  function: fn,
  args: value === undefined ? [] : [{ type: 'literal', value }],
});

const argsAfter = (from: SingleFilter, to: string) =>
  changeFilterFunction(from, to).args.map(arg => arg.value);

describe('changeFilterFunction', () => {
  it.each([
    ['x-date-is-relative', 'before'],
    ['x-date-is-relative', 'after'],
    ['x-date-before-relative', 'before'],
    ['x-date-after-relative', 'after'],
  ])('relative %s to absolute %s drops the relative value', (from, to) => {
    expect(argsAfter(condition(from, today), to)).toEqual([]);
  });

  it.each([
    ['before', 'x-date-is-relative'],
    ['after', 'x-date-before-relative'],
    ['before', 'x-date-after-relative'],
  ])('absolute %s to relative %s drops the date', (from, to) => {
    expect(argsAfter(condition(from, date), to)).toEqual([]);
  });

  it.each([
    ['x-date-is-relative', 'x-date-before-relative'],
    ['x-date-before-relative', 'x-date-after-relative'],
    ['x-date-after-relative', 'x-date-is-relative'],
  ])('relative %s to relative %s keeps the value', (from, to) => {
    expect(argsAfter(condition(from, today), to)).toEqual([today]);
  });

  it('absolute before to after keeps the date', () => {
    expect(argsAfter(condition('before', date), 'after')).toEqual([date]);
  });

  it('keeps tag selections between tag filters', () => {
    expect(
      argsAfter(condition('containsOneOf', ['a', 'b']), 'containsAll')
    ).toEqual([['a', 'b']]);
  });

  it('sets the new function and keeps the column', () => {
    expect(changeFilterFunction(condition('before', date), 'after')).toEqual(
      condition('after', date)
    );
  });
});

describe('filter condition label', () => {
  if (!customElements.get('filter-condition-view')) {
    customElements.define('filter-condition-view', FilterConditionView);
  }

  const label = (filter: SingleFilter) => {
    const view = document.createElement(
      'filter-condition-view'
    ) as FilterConditionView;
    view.vars = signal<Variable[]>([
      {
        id: 'due',
        name: 'Due',
        type: t.date.instance(),
        propertyType: 'date',
      },
    ]);
    view.value = signal([filter]);
    view.index = 0;
    return view.text$.value;
  };

  it('comes from the current function', () => {
    expect(label(condition('x-date-is-relative', today))).toBe('Due is today');
    expect(
      label(
        changeFilterFunction(condition('x-date-is-relative', today), 'before')
      )
    ).toBe('Due');
    expect(label(condition('before', date))).toBe('Due < 2026/12/02');
  });

  it('does not throw on a stored value of the wrong type', () => {
    expect(label(condition('before', today))).toBe('Due');
    expect(label(condition('x-date-is-relative', date))).toBe('Due');
  });
});
