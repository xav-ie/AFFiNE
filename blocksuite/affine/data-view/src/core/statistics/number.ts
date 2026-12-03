import { t } from '../logical/index.js';
import { createStatisticConfig } from './create.js';
import type { StatisticsConfig } from './types.js';

export const numberStatsFunctions: StatisticsConfig[] = [
  createStatisticConfig({
    group: 'More options',
    menuName: 'Sum',
    type: 'sum',
    displayName: 'Sum',
    dataType: t.number.instance(),
    impl: (data, info) => {
      const numbers = withoutNull(data);
      if (numbers.length === 0) {
        return 'None';
      }
      return show(
        parseFloat(numbers.reduce((a, b) => a + b, 0).toFixed(2)),
        info
      );
    },
  }),
  createStatisticConfig({
    group: 'More options',
    menuName: 'Average',
    displayName: 'Average',
    type: 'average',
    dataType: t.number.instance(),
    impl: (data, info) => {
      const numbers = withoutNull(data);
      if (numbers.length === 0) {
        return 'None';
      }
      return show(
        parseFloat(
          (numbers.reduce((a, b) => a + b, 0) / numbers.length).toFixed(2)
        ),
        info
      );
    },
  }),
  createStatisticConfig({
    group: 'More options',
    menuName: 'Median',
    displayName: 'Median',
    type: 'median',
    dataType: t.number.instance(),
    impl: (data, info) => {
      const arr = withoutNull(data).sort((a, b) => a - b);
      let result: number | undefined = undefined;
      if (arr.length % 2 === 1) {
        result = arr[(arr.length - 1) / 2];
      } else {
        const index = arr.length / 2;
        const a = arr[index];
        const b = arr[index - 1];
        if (a == null || b == null) return 'None';
        result = parseFloat(((a + b) / 2).toFixed(2));
      }
      return result == null ? 'None' : show(result, info);
    },
  }),
  createStatisticConfig({
    group: 'More options',
    menuName: 'Min',
    displayName: 'Min',
    type: 'min',
    dataType: t.number.instance(),
    impl: (data, info) => {
      let min: number | null = null;
      for (const num of data) {
        if (num != null) {
          if (min == null) {
            min = num;
          } else {
            min = Math.min(min, num);
          }
        }
      }
      return min == null ? 'None' : show(min, info);
    },
  }),
  createStatisticConfig({
    group: 'More options',
    menuName: 'Max',
    displayName: 'Max',
    type: 'max',
    dataType: t.number.instance(),
    impl: (data, info) => {
      let max: number | null = null;
      for (const num of data) {
        if (num != null) {
          if (max == null) {
            max = num;
          } else {
            max = Math.max(max, num);
          }
        }
      }
      return max == null ? 'None' : show(max, info);
    },
  }),
  createStatisticConfig({
    group: 'More options',
    menuName: 'Range',
    displayName: 'Range',
    type: 'range',
    dataType: t.number.instance(),
    impl: (data, info) => {
      let min: number | null = null;
      let max: number | null = null;
      for (const num of data) {
        if (num != null) {
          if (max == null) {
            max = num;
          } else {
            max = Math.max(max, num);
          }
          if (min == null) {
            min = num;
          } else {
            min = Math.min(min, num);
          }
        }
      }
      if (min == null || max == null) {
        return 'None';
      }
      return show(parseFloat((max - min).toFixed(2)), info);
    },
  }),
];
/** A result in the column's own number format, when it has one. */
const show = (
  value: number,
  info: Parameters<NonNullable<StatisticsConfig['impl']>>[1]
): string =>
  info.meta.config.jsonValue.formatNumber?.({
    value,
    data: info.data ?? {},
  }) ?? value.toString();

const withoutNull = (arr: readonly (number | null | undefined)[]): number[] =>
  arr.filter(v => v != null);
