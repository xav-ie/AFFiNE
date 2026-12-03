import { describe, expect, it } from 'vitest';

import type { DataSource } from '../core/data-source/base.js';
import type { PropertyMetaConfig } from '../core/property/property-config.js';
import { numberStatsFunctions } from '../core/statistics/number.js';

const stat = (type: string) => {
  const config = numberStatsFunctions.find(fn => fn.type === type);
  if (!config?.impl) throw new Error(`No statistic ${type}`);
  return config.impl;
};

const meta = (formatNumber?: (config: { value: number }) => string) =>
  ({
    config: { jsonValue: { formatNumber } },
  }) as unknown as PropertyMetaConfig;

const values = [0.25, 0.5, null, 0.75];

describe('number statistics', () => {
  it('use the column number format when it has one', () => {
    const info = {
      meta: meta(({ value }) => `${value * 100}%`),
      dataSource: {} as DataSource,
      data: {},
    };
    expect(stat('sum')(values, info)).toBe('150%');
    expect(stat('average')(values, info)).toBe('50%');
    expect(stat('median')(values, info)).toBe('50%');
    expect(stat('min')(values, info)).toBe('25%');
    expect(stat('max')(values, info)).toBe('75%');
    expect(stat('range')(values, info)).toBe('50%');
  });

  it('print plain numbers otherwise, as before', () => {
    const info = { meta: meta(), dataSource: {} as DataSource };
    expect(stat('sum')(values, info)).toBe('1.5');
    expect(stat('average')(values, info)).toBe('0.5');
    expect(stat('min')([], info)).toBe('None');
  });
});
