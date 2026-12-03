/** @vitest-environment happy-dom */
/**
 * In its own file: the chart's midnight tick starts with the first chart, so
 * the fake clock has to be in place before any chart in the module runs.
 */
import 'fake-indexeddb/auto';

import { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  createDatabase,
  createWorkspace,
  type Database,
} from '../../../properties/__tests__/fixture';
import type { ChartSettings, ChartSingleView } from '../define';
import { chartViewMeta } from '../view';

const day = (y: number, m: number, d: number) =>
  new Date(y, m - 1, d).getTime();

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
  DatabaseBlockDataSource.externalViews.value = [chartViewMeta];
});

afterEach(() => {
  vi.useRealTimers();
});

function chartOf(db: Database, settings: Partial<ChartSettings>) {
  const id = db.ds.viewManager.viewAdd('x-chart');
  const view = db.ds.viewManager.viewGet(id) as ChartSingleView;
  view.chartUpdate(settings);
  return view;
}

const group = (columnId: string, name: string) => ({
  mode: 'group' as const,
  groupBy: { type: 'groupBy' as const, columnId, name },
});

const series = (view: ChartSingleView, key = 'value') =>
  view.chartData$.value?.points.map(point => [point.label, point[key]]);

function datedDatabase() {
  const workspace = createWorkspace();
  const db = createDatabase(workspace, 'events', ['E1', 'E2', 'E3', 'E4']);
  const when = db.ds.propertyAdd('end', { type: 'date', name: 'When' })!;
  const dates = [
    day(2026, 1, 5),
    day(2026, 1, 7),
    day(2026, 3, 10),
    day(2027, 3, 1),
  ];
  dates.forEach((ms, i) => db.ds.cellValueChange(db.rows[i], when, ms));
  return { workspace, db, when };
}

describe('chart view filters', () => {
  test('rows hidden by a filter, including a relative date filter, are not charted', () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 31, 23, 59) });
    const { db, when } = datedDatabase();
    const view = chartOf(db, {
      x: group(when, 'date-month'),
    });
    db.ds.viewDataUpdate(
      view.id,
      () =>
        ({
          filter: {
            type: 'group',
            op: 'and',
            conditions: [
              {
                type: 'filter',
                left: { type: 'ref', name: when },
                function: 'x-date-is-relative',
                args: [
                  {
                    type: 'literal',
                    value: { kind: 'period', unit: 'month', offset: 0 },
                  },
                ],
              },
            ],
          },
        }) as never
    );
    expect(series(view)).toEqual([['Jan 2026', 2]]);

    // Midnight: "this month" is now February, which has no rows.
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(view.chartData$.value?.points).toEqual([]);
  });
});
