/** @vitest-environment happy-dom */
import { describe, expect, test } from 'vitest';

import { toCell } from '../define';
import { date, FormulaError } from '../values';

describe('date formula cells', () => {
  test('store a valid date as its time', () => {
    expect(toCell(date(1_700_000_000_000), 'date')).toEqual({
      type: 'date',
      value: 1_700_000_000_000,
    });
    expect(toCell(null, 'date')).toEqual({ type: 'date', value: null });
  });

  test.each([Number.NaN, Infinity, 1e20])(
    'reject %s instead of storing a date no formatter can print',
    ms => {
      expect(() => toCell(date(ms), 'date')).toThrow(FormulaError);
    }
  );
});
