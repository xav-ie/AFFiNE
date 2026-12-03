import { describe, expect, test } from 'vitest';

import { evaluateFormula, toText } from '../eval';
import { parseFormula } from '../parser';
import { inferType, type TypeInfo } from '../types';
import {
  date,
  FormulaError,
  type FormulaRow,
  type FormulaValue,
} from '../values';

/** Wednesday 2026-12-02 15:30 local time. */
const NOW = new Date(2026, 11, 2, 15, 30).getTime();
const local = (y: number, m: number, d: number) =>
  date(new Date(y, m, d).getTime());

const row = (
  title: string,
  props: Record<string, FormulaValue>
): FormulaRow => ({
  kind: 'row',
  id: title,
  title,
  prop: name => props[name] ?? null,
});

const props: Record<string, FormulaValue> = {
  Price: 12.5,
  Qty: 4,
  Empty: null,
  Name: 'Ada Lovelace',
  Done: true,
  Due: local(2026, 11, 10),
  Tags: ['ts', 'boston'],
  Events: [
    row('Nov meetup', { Date: local(2026, 10, 12), RSVPs: 40 }),
    row('Dec meetup', { Date: local(2026, 11, 10), RSVPs: 55 }),
  ],
};

const run = (source: string) =>
  evaluateFormula(parseFormula(source), {
    prop: ref => {
      if (!(ref in props)) throw new FormulaError(`No property ${ref}`);
      return props[ref];
    },
    now: () => NOW,
  });

describe('evaluateFormula', () => {
  test.each<[string, FormulaValue]>([
    ['1 + 2 * 3', 7],
    ['2 ^ 3 ^ 2', 512],
    ['-2 ^ 2', -4],
    ['10 % 4', 2],
    ['prop("Price") * prop("Qty")', 50],
    ['prop("Empty") + 1', 1],
    ['prop("Empty") + prop("Empty")', null],
    ['prop("Empty") * 2', null],
    ['prop("Empty") - 1', null],
    ['round(prop("Empty") * 100) + "%"', null],
    ['"(" + prop("Empty") + ")"', null],
    ['format(prop("Empty"))', null],
    ['format(prop("Empty")) + "%"', null],
    ['concat("a", prop("Empty"))', null],
    ['upper(prop("Empty"))', null],
    ['formatDate(prop("Empty"), "YYYY")', null],
    ['format(0)', '0'],
    ['"a" + 1', 'a1'],
    ['1 < 2 && "b" > "a"', true],
    ['not true or false', false],
    ['prop("Done") ? "yes" : "no"', 'yes'],
    ['if(prop("Empty"), 1, 2)', 2],
    ['ifs(prop("Qty") > 10, "many", prop("Qty") > 2, "some", "few")', 'some'],
    ['ifs(false, 1)', null],
    [
      'empty(prop("Empty")) and empty("") and empty([]) and not empty(0.5)',
      true,
    ],
    ['concat("a", "b", 3)', 'ab3'],
    ['concat([1], [2, 3])', [1, 2, 3]],
    ['join(prop("Tags"), " · ")', 'ts · boston'],
    ['prop("Name").length()', 12],
    ['prop("Tags").length()', 2],
    ['contains(prop("Name"), "Love")', true],
    ['prop("Tags").contains("boston")', true],
    ['upper(prop("Name"))', 'ADA LOVELACE'],
    ['replaceAll("a-b-c", "-", "+")', 'a+b+c'],
    ['split("a,b", ",")', ['a', 'b']],
    ['test("abc123", "\\\\d+")', true],
    ['format(1.5) + "%"', '1.5%'],
    ['round(2.345, 2)', 2.35],
    ['round(2.5)', 3],
    ['floor(-1.5) + ceil(1.2) + abs(-3)', 3],
    ['min(3, 1, 2) + max([4, 5])', 6],
    ['sum([1, 2], 3)', 6],
    ['mean([1, 2, 3, 4])', 2.5],
    ['median([5, 1, 3])', 3],
    ['toNumber("42") + toNumber(true)', 43],
    ['toNumber("x")', null],
    ['year(prop("Due")) * 100 + month(prop("Due"))', 202612],
    ['date(prop("Due"))', 10],
    ['day(prop("Due"))', 4],
    ['dateBetween(prop("Due"), today(), "days")', 8],
    ['dateBetween(today(), prop("Due"), "weeks")', -1],
    ['formatDate(prop("Due"), "MMMM D, YYYY")', 'December 10, 2026'],
    ['formatDate(prop("Due"), "ddd, MMM Do")', 'Thu, Dec 10th'],
    [
      'formatDate(dateAdd(prop("Due"), 1, "months"), "YYYY-MM-DD")',
      '2027-01-10',
    ],
    [
      'formatDate(dateSubtract(prop("Due"), 1, "quarters"), "YYYY-MM-DD")',
      '2026-09-10',
    ],
    ['now() > prop("Due")', false],
    ['formatDate(now(), "HH:mm")', '15:30'],
    ['prop("Events").length()', 2],
    ['prop("Events").map(current.prop("RSVPs")).sum()', 95],
    ['prop("Events").prop("RSVPs")', [40, 55]],
    [
      'prop("Events").filter(current.prop("Date") > today()).map(current.prop("Date").formatDate("MMM D")).join(", ")',
      'Dec 10',
    ],
    ['prop("Events").find(current.prop("RSVPs") > 50)', 'Dec meetup'],
    ['prop("Events").first()', 'Nov meetup'],
    ['prop("Events").last().prop("RSVPs")', 55],
    ['prop("Events").some(current.prop("RSVPs") > 50)', true],
    ['[3, 1, 2].sort().reverse()', [3, 2, 1]],
    ['[1, 1, 2].unique()', [1, 2]],
    ['at([1, 2, 3], -1)', 3],
    ['let(x, 2, x * x)', 4],
    ['lets(a, 2, b, a + 1, a * b)', 6],
    ['[1, 2, 3].map(current * index)', [0, 2, 6]],
  ])('%s', (source, expected) => {
    const value = run(source);
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      expect(toText(value)).toBe(expected);
    } else if (Array.isArray(value)) {
      expect(
        value.map(item =>
          typeof item === 'object' && item ? toText(item) : item
        )
      ).toEqual(expected);
    } else {
      expect(value).toEqual(expected);
    }
  });

  test.each([
    ['1 / 0', 'Division by zero'],
    ['"a" * 2', 'expects a number'],
    ['dateAdd("x", 1, "days")', 'dateAdd expects a date'],
    ['dateAdd(today(), 1, "fortnights")', 'Unknown date unit'],
    ['nope(1)', 'Unknown function nope()'],
    ['prop("Missing")', 'No property Missing'],
    ['1 < "a"', 'Cannot compare'],
    ['current', 'Unknown name "current"'],
  ])('%s throws %s', (source, message) => {
    expect(() => run(source)).toThrowError(new RegExp(message));
  });
});

describe('inferType', () => {
  const propType = (ref: string): TypeInfo =>
    ref === 'Price'
      ? { type: 'number' }
      : ref === 'Due'
        ? { type: 'date' }
        : ref === 'Tags'
          ? { type: 'list', element: { type: 'string' } }
          : ref === 'Events'
            ? {
                type: 'list',
                element: {
                  type: 'string',
                  row: name =>
                    name === 'Date' ? { type: 'date' } : { type: 'number' },
                },
              }
            : { type: 'string' };
  test.each([
    ['prop("Price") * 2', 'number'],
    ['prop("Name") + 1', 'string'],
    ['prop("Price") > 1', 'boolean'],
    ['dateAdd(prop("Due"), 1, "days")', 'date'],
    ['prop("Tags").map(current)', 'list'],
    ['if(true, 1, 2)', 'number'],
    ['if(true, 1, "a")', 'string'],
    ['ifs(true, 1, false, 2, 3)', 'number'],
    ['prop("Tags").first()', 'string'],
    ['prop("Events").map(current.prop("Date")).sort().first()', 'date'],
    ['prop("Events").prop("RSVPs").sum()', 'number'],
    ['prop("Events").find(current.prop("RSVPs") > 1).prop("Date")', 'date'],
    [
      'first(prop("Events").filter(current.prop("RSVPs") > 1)).prop("RSVPs")',
      'number',
    ],
    ['[1, 2].first()', 'number'],
    ['let(x, 1, x + 1)', 'number'],
  ] as const)('%s is %s', (source, type) => {
    expect(inferType(parseFormula(source), propType)).toBe(type);
  });
});
