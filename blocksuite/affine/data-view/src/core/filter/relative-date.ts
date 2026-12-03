import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  endOfDay,
  endOfMonth,
  endOfWeek,
  endOfYear,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from 'date-fns';
import * as zod from 'zod';

/**
 * A date range relative to today, resolved when a filter runs: a calendar
 * period shifted by `offset` units, or today plus `count` days before or
 * after it.
 */
export const RelativeDateSchema = zod.union([
  zod.object({
    kind: zod.literal('period'),
    unit: zod.enum(['day', 'week', 'month', 'year']),
    offset: zod.number().int(),
  }),
  zod.object({
    kind: zod.literal('days'),
    direction: zod.enum(['past', 'next']),
    count: zod.number().int().nonnegative(),
  }),
]);

export type RelativeDate = zod.TypeOf<typeof RelativeDateSchema>;

const periods = {
  day: { start: startOfDay, end: endOfDay, add: addDays },
  week: { start: startOfWeek, end: endOfWeek, add: addWeeks },
  month: { start: startOfMonth, end: endOfMonth, add: addMonths },
  year: { start: startOfYear, end: endOfYear, add: addYears },
};

/** The `[start, end]` range in ms that `value` covers at `now`. */
export function relativeDateRange(
  value: RelativeDate,
  now: Date | number = Date.now()
): [number, number] {
  if (value.kind === 'period') {
    const period = periods[value.unit];
    const day = period.add(now, value.offset);
    return [period.start(day).getTime(), period.end(day).getTime()];
  }
  const shifted = addDays(
    now,
    value.direction === 'past' ? -value.count : value.count
  );
  return value.direction === 'past'
    ? [startOfDay(shifted).getTime(), endOfDay(now).getTime()]
    : [startOfDay(now).getTime(), endOfDay(shifted).getTime()];
}

const PERIOD_NAMES = {
  day: ['Yesterday', 'Today', 'Tomorrow'],
  week: ['Last week', 'This week', 'Next week'],
  month: ['Last month', 'This month', 'Next month'],
  year: ['Last year', 'This year', 'Next year'],
} as const;

/** The editor's preset periods, in menu order. */
export const relativeDatePresets: RelativeDate[] = (
  ['day', 'week', 'month', 'year'] as const
).flatMap(unit =>
  [0, -1, 1].map(offset => ({ kind: 'period' as const, unit, offset }))
);

export function relativeDateLabel(value: RelativeDate): string {
  if (value.kind === 'days') {
    const days = value.count === 1 ? 'day' : 'days';
    return `${value.direction === 'past' ? 'Past' : 'Next'} ${value.count} ${days}`;
  }
  const name = PERIOD_NAMES[value.unit][value.offset + 1];
  if (name) {
    return name;
  }
  const units = `${Math.abs(value.offset)} ${value.unit}s`;
  return value.offset < 0 ? `${units} ago` : `In ${units}`;
}

export function isSameRelativeDate(
  a: RelativeDate | undefined,
  b: RelativeDate
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
