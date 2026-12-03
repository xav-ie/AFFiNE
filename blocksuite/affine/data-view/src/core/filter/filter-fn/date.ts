import { addDays } from 'date-fns/addDays';
import { subDays } from 'date-fns/subDays';

import { t } from '../../logical/type-presets.js';
import { formatDate } from '../../utils/date.js';
import { relativeDateLabel, relativeDateRange } from '../relative-date.js';
import { createFilter } from './create.js';

export const dateFilter = [
  createFilter({
    name: 'before',
    self: t.date.instance(),
    args: [t.date.instance()] as const,
    label: 'Before',
    shortString: v => {
      const text = formatDate(v?.value, 'yyyy/MM/dd');
      return text ? ` < ${text}` : undefined;
    },
    impl: (self, value) => {
      if (self == null) {
        return false;
      }
      return self < value;
    },
    defaultValue: args => subDays(args[0], 1).getTime(),
  }),
  createFilter({
    name: 'after',
    self: t.date.instance(),
    args: [t.date.instance()] as const,
    label: 'After',
    shortString: v => {
      const text = formatDate(v?.value, 'yyyy/MM/dd');
      return text ? ` > ${text}` : undefined;
    },
    impl: (self, value) => {
      if (self == null) {
        return false;
      }
      return self > value;
    },
    defaultValue: args => addDays(args[0], 1).getTime(),
  }),
  createFilter({
    name: 'x-date-is-relative',
    self: t.date.instance(),
    args: [t.relativeDate.instance()] as const,
    label: 'Is (relative)',
    shortString: v =>
      v ? ` is ${relativeDateLabel(v.value).toLowerCase()}` : undefined,
    impl: (self, value) => {
      if (self == null) {
        return false;
      }
      const [start, end] = relativeDateRange(value);
      return start <= self && self <= end;
    },
    defaultValue: args => relativeDateRange(args[0])[0],
  }),
  createFilter({
    name: 'x-date-before-relative',
    self: t.date.instance(),
    args: [t.relativeDate.instance()] as const,
    label: 'Before (relative)',
    shortString: v =>
      v ? ` before ${relativeDateLabel(v.value).toLowerCase()}` : undefined,
    impl: (self, value) => self != null && self < relativeDateRange(value)[0],
  }),
  createFilter({
    name: 'x-date-after-relative',
    self: t.date.instance(),
    args: [t.relativeDate.instance()] as const,
    label: 'After (relative)',
    shortString: v =>
      v ? ` after ${relativeDateLabel(v.value).toLowerCase()}` : undefined,
    impl: (self, value) => self != null && self > relativeDateRange(value)[1],
  }),
];
