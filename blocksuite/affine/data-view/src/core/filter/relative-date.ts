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

const UNITS = ['day', 'week', 'month', 'year'] as const;

export type RelativeDateUnit = (typeof UNITS)[number];

/**
 * A date range relative to today, resolved when a filter runs: a calendar
 * period shifted by `offset` units, or today plus `count` units (days when
 * `unit` is absent) before or after it.
 */
export const RelativeDateSchema = zod.union([
  zod.object({
    kind: zod.literal('period'),
    unit: zod.enum(UNITS),
    offset: zod.number().int(),
  }),
  zod.object({
    kind: zod.literal('days'),
    direction: zod.enum(['past', 'next']),
    count: zod.number().int().nonnegative(),
    unit: zod.enum(UNITS).optional(),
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
  const shifted = periods[value.unit ?? 'day'].add(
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
    return `${value.direction === 'past' ? 'Past' : 'Next'} ${relativeCountText(value)}`;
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

/** "10 years": the count and unit of a past or next N value. */
export function relativeCountText(
  value: Extract<RelativeDate, { kind: 'days' }>
): string {
  const unit = value.unit ?? 'day';
  return `${value.count} ${value.count === 1 ? unit : `${unit}s`}`;
}

const UNIT_WORDS: Record<string, RelativeDateUnit> = {
  d: 'day',
  w: 'week',
  m: 'month',
  y: 'year',
};

/**
 * Reads "10", "10 days", "3 weeks", "6 months" or "10 y" as a past or next
 * N value; a bare number counts days, which are stored without a unit.
 */
export function parseRelativeCount(
  text: string,
  direction: 'past' | 'next'
): RelativeDate | undefined {
  const match = /^\s*(\d+)\s*([a-z]*)\s*$/i.exec(text);
  if (!match?.[1]) return;
  const count = Number.parseInt(match[1], 10);
  const word = (match[2] ?? '').toLowerCase();
  const unit = word
    ? (UNITS.find(unit => word === unit || word === `${unit}s`) ??
      UNIT_WORDS[word])
    : 'day';
  if (!unit) return;
  return unit === 'day'
    ? { kind: 'days', direction, count }
    : { kind: 'days', direction, count, unit };
}
