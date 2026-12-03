import { format } from 'date-fns/format';

/** The largest time a JS Date can hold, in ms either side of 1970. */
const MAX_TIME = 8.64e15;

/**
 * A date value's time in ms, or undefined when it is not a valid date:
 * missing, a string, NaN or out of range. Cells written by other clients,
 * formulas and imports can hold any of these.
 */
export function validTime(value: unknown): number | undefined {
  const ms = value instanceof Date ? value.getTime() : value;
  return typeof ms === 'number' &&
    Number.isFinite(ms) &&
    Math.abs(ms) <= MAX_TIME
    ? ms
    : undefined;
}

/** `date-fns` `format`, giving '' for a value that is not a valid date. */
export function formatDate(value: unknown, pattern: string): string {
  const ms = validTime(value);
  return ms == null ? '' : format(ms, pattern);
}
