import { describe, expect, test } from 'vitest';

import { FormulaSyntaxError } from '../lexer';
import { parseFormula } from '../parser';
import { printFormula } from '../print';

const roundTrip = (source: string) => printFormula(parseFormula(source));

describe('parseFormula', () => {
  test.each([
    ['1 + 2 * 3', '1 + 2 * 3'],
    ['(1 + 2) * 3', '(1 + 2) * 3'],
    ['2 ^ 3 ^ 2', '2 ^ 3 ^ 2'],
    ['(2 ^ 3) ^ 2', '(2 ^ 3) ^ 2'],
    ['-2 ^ 2', '-2 ^ 2'],
    ['a and b or c', 'a && b || c'],
    ['a || b && c', 'a || b && c'],
    ['not a == b', '!a == b'],
    ['!(a == b)', '!a == b'],
    ['1 < 2 == true', '1 < 2 == true'],
    ['x ? 1 : y ? 2 : 3', 'x ? 1 : y ? 2 : 3'],
    ['prop("Name").length()', 'prop("Name").length()'],
    [
      'prop("A").map(current.prop("B")).join(", ")',
      'prop("A").map(current.prop("B")).join(", ")',
    ],
    ['[1, 2, 3][0]', '[1, 2, 3].at(0)'],
    ['"say \\"hi\\""', '"say \\"hi\\""'],
    ['if(true, "a", "b")', 'if(true, "a", "b")'],
    ['10 % 3 - -1', '10 % 3 - -1'],
  ])('%s prints as %s', (source, printed) => {
    expect(roundTrip(source)).toBe(printed);
    expect(roundTrip(printed)).toBe(printed);
  });

  test('method calls are calls with the receiver first', () => {
    expect(parseFormula('a.f(b)')).toMatchObject({
      kind: 'call',
      name: 'f',
      method: true,
      args: [
        { kind: 'variable', name: 'a' },
        { kind: 'variable', name: 'b' },
      ],
    });
  });

  test('curly quotes from pasted formulas read as quotes', () => {
    expect(roundTrip('prop(“Date”)')).toBe('prop("Date")');
  });

  test.each([
    ['', 'The formula is empty', 0],
    ['1 +', 'The formula ends too early', 3],
    ['if(1, 2', 'Expected ")" at the end', 7],
    ['1 2', 'Unexpected "2"', 2],
    ['prop(Name)', 'prop() takes one property name in quotes', 0],
    ['"open', 'Unterminated string', 0],
    ['1 # 2', 'Unexpected character "#"', 2],
    ['a.', 'Expected a function name after "."', 2],
  ])('%j fails with %s at %d', (source, message, start) => {
    let error: unknown;
    try {
      parseFormula(source);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(FormulaSyntaxError);
    expect((error as FormulaSyntaxError).message).toBe(message);
    expect((error as FormulaSyntaxError).start).toBe(start);
  });

  test('printing maps property references', () => {
    expect(
      printFormula(parseFormula('prop("id1") + prop("id2")'), ref =>
        ref === 'id1' ? 'Price' : 'Tax'
      )
    ).toBe('prop("Price") + prop("Tax")');
  });
});
