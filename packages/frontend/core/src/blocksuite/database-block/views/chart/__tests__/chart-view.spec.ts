/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';

import {
  DatabaseBlockDataSource,
  type PropertyMetaConfig,
  selectOptionColors,
} from '@blocksuite/affine/blocks/database';
import { Text } from '@blocksuite/affine/store';
import { effect } from '@preact/signals-core';
import { cssVarV2 } from '@toeverything/theme/v2';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import {
  addRelation,
  createDatabase,
  createWorkspace,
  type Database,
} from '../../../properties/__tests__/fixture';
import { prepareExpression } from '../../../properties/formula/define';
import { formulaPropertyConfig } from '../../../properties/formula/view';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../../../properties/relation/view';
import { setRollupData } from '../../../properties/rollup/settings-menu';
import { rollupPropertyConfig } from '../../../properties/rollup/view';
import { solidColor } from '../colors';
import type { ChartSettings, ChartSingleView } from '../define';
import { chartViewMeta } from '../view';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
];

const day = (y: number, m: number, d: number) =>
  new Date(y, m - 1, d).getTime();

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = presets;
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

describe('chart view', () => {
  test('buckets dates by month, filling the months between', () => {
    const { db, when } = datedDatabase();
    const view = chartOf(db, {
      x: group(when, 'date-month'),
    });
    const points = series(view)!;
    expect(points[0]).toEqual(['Jan 2026', 2]);
    expect(points[1]).toEqual(['Feb 2026', 0]);
    expect(points[2]).toEqual(['Mar 2026', 1]);
    expect(points.at(-1)).toEqual(['Mar 2027', 1]);
    expect(points).toHaveLength(15);
  });

  test.each([
    [
      'date-year',
      [
        ['2026', 3],
        ['2027', 1],
      ],
    ],
    ['date-day', 200],
    ['date-week-mon', 61],
    ['date-week-sun', 61],
  ] as const)('buckets dates by %s', (name, expected) => {
    const { db, when } = datedDatabase();
    const view = chartOf(db, {
      x: group(when, name),
    });
    const points = series(view)!;
    if (typeof expected === 'number') {
      expect(points).toHaveLength(expected);
    } else {
      expect(
        points.map(([label, value]) => [String(label).slice(0, 4), value])
      ).toEqual(expected);
    }
  });

  test('a new chart has no data until an X axis is picked', () => {
    const { db } = datedDatabase();
    const id = db.ds.viewManager.viewAdd('x-chart');
    const view = db.ds.viewManager.viewGet(id) as ChartSingleView;
    expect(view.chartData$.value).toBeUndefined();
    expect(view.chartData$.value).toBeUndefined();
  });

  test('per row X: one point per visible row, in view order, labelled by the title', () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'events', [
      '2026-03 Talks',
      '2026-01 Social',
      '2026-02 Workshop',
    ]);
    const attendees = db.ds.propertyAdd('end', {
      type: 'number',
      name: 'Attendees',
    })!;
    db.ds.cellValueChange(db.rows[0], attendees, 30);
    db.ds.cellValueChange(db.rows[2], attendees, 12);
    const view = chartOf(db, { type: 'line', order: 'view' });
    view.chartUpdate({ x: view.rowsX() });

    expect(view.chart$.value.y).toEqual({ fn: 'value', columnId: attendees });
    expect(view.yLabel$.value).toBe('Attendees');
    expect(series(view)).toEqual([
      ['2026-03 Talks', 30],
      ['2026-01 Social', null],
      ['2026-02 Workshop', 12],
    ]);

    view.chartUpdate({ order: 'key' });
    expect(series(view)?.map(([label]) => label)).toEqual([
      '2026-01 Social',
      '2026-02 Workshop',
      '2026-03 Talks',
    ]);

    view.chartUpdate({ hideEmpty: true, order: 'value-desc' });
    expect(series(view)).toEqual([
      ['2026-03 Talks', 30],
      ['2026-02 Workshop', 12],
    ]);
  });

  test('per row X labels by any column and follows the view sort and filter', () => {
    const { db, when } = datedDatabase();
    const score = db.ds.propertyAdd('end', { type: 'number', name: 'Score' })!;
    [4, 3, 2, 1].forEach((value, i) =>
      db.ds.cellValueChange(db.rows[i], score, value)
    );
    const view = chartOf(db, { order: 'view' });
    view.chartUpdate({ x: { mode: 'rows', labelColumnId: score } });
    db.ds.viewDataUpdate(
      view.id,
      () =>
        ({
          sort: {
            sortBy: [
              {
                ref: { type: 'ref', name: when },
                desc: true,
              },
            ],
            manuallySort: [],
          },
          filter: {
            type: 'group',
            op: 'and',
            conditions: [
              {
                type: 'filter',
                left: { type: 'ref', name: score },
                function: 'greatThan',
                args: [{ type: 'literal', value: 1 }],
              },
            ],
          },
        }) as never
    );
    expect(series(view)).toEqual([
      ['2', 2],
      ['3', 3],
      ['4', 4],
    ]);
  });

  test('labels read a linked page title as the page title, per row and grouped', () => {
    const workspace = createWorkspace();
    workspace.createDoc('october');
    workspace.meta.setDocMeta('october', { title: '2025-10 October' });
    const linked = () =>
      new Text([
        {
          insert: ' ',
          attributes: {
            reference: { type: 'LinkedPage', pageId: 'october' },
          },
        },
      ] as never);
    const db = createDatabase(workspace, 'events', [
      '2025-11 November',
      linked(),
      '2025-09 September',
    ]);
    const notes = db.ds.propertyAdd('end', {
      type: 'rich-text',
      name: 'Notes',
    })!;
    db.ds.cellValueChange(db.rows[0], notes, linked());
    db.ds.cellValueChange(db.rows[2], notes, new Text('plain'));
    const count = db.ds.propertyAdd('end', { type: 'number', name: 'N' })!;
    db.rows.forEach((row, i) => db.ds.cellValueChange(row, count, i + 1));

    const perRow = chartOf(db, { order: 'key' });
    perRow.chartUpdate({ x: perRow.rowsX() });
    expect(series(perRow)).toEqual([
      ['2025-09 September', 3],
      ['2025-10 October', 2],
      ['2025-11 November', 1],
    ]);

    const title = db.ds.properties$.value.find(
      id => db.ds.propertyTypeGet(id) === 'title'
    )!;
    const byTitle = chartOf(db, { x: group(title, 'text') });
    expect(series(byTitle)).toContainEqual(['2025-10 October', 1]);
    const byNotes = chartOf(db, { x: group(notes, 'text') });
    expect(series(byNotes)).toEqual(
      expect.arrayContaining([
        ['2025-10 October', 1],
        ['plain', 1],
      ])
    );

    workspace.meta.setDocMeta('october', { title: 'October 2025' });
    expect(series(perRow)?.map(([label]) => label)).toContain('October 2025');
  });

  test('switching X mode keeps Y valid and drops series for per row', () => {
    const { db, when } = datedDatabase();
    const score = db.ds.propertyAdd('end', { type: 'number', name: 'Score' })!;
    const kind = db.ds.propertyAdd('end', { type: 'select', name: 'Kind' })!;
    const view = chartOf(db, {
      x: group(when, 'date-year'),
      y: { fn: 'average', columnId: score },
      series: group(kind, 'select').groupBy,
    });
    view.chartUpdate({ x: view.rowsX() });
    expect(view.chart$.value.y).toEqual({ fn: 'value', columnId: score });
    expect(view.chart$.value.series).toBeNull();

    view.chartUpdate({ x: group(when, 'date-year') });
    expect(view.chart$.value.y).toEqual({ fn: 'sum', columnId: score });
  });

  test('a relation X counts a row in every related row', () => {
    const workspace = createWorkspace();
    const people = createDatabase(workspace, 'people', ['Ada', 'Grace']);
    const talks = createDatabase(workspace, 'talks', ['T1', 'T2', 'T3']);
    const speakers = addRelation(talks, people);
    talks.ds.cellValueChange(talks.rows[0], speakers, people.rows);
    talks.ds.cellValueChange(talks.rows[1], speakers, [people.rows[0]]);
    const view = chartOf(talks, {
      x: group(speakers, 'multi-select'),
    });
    expect(series(view)).toEqual([
      ['Ada', 2],
      ['Grace', 1],
      ['No value', 1],
    ]);
  });

  test('Y sums a formula column and a rollup column', () => {
    const workspace = createWorkspace();
    const items = createDatabase(workspace, 'items', ['I1', 'I2']);
    const price = items.ds.propertyAdd('end', {
      type: 'number',
      name: 'Price',
    })!;
    items.ds.cellValueChange(items.rows[0], price, 2);
    items.ds.cellValueChange(items.rows[1], price, 5);
    const orders = createDatabase(workspace, 'orders', ['O1', 'O2']);
    const kind = orders.ds.propertyAdd('end', {
      type: 'select',
      name: 'Kind',
    })!;
    orders.ds.propertyDataSet(kind, {
      options: [{ id: 'k', value: 'K', color: 'red' }],
    });
    orders.ds.cellValueChange(orders.rows[0], kind, 'k');
    orders.ds.cellValueChange(orders.rows[1], kind, 'k');
    const line = addRelation(orders, items);
    orders.ds.cellValueChange(orders.rows[0], line, items.rows);
    orders.ds.cellValueChange(orders.rows[1], line, [items.rows[0]]);
    const total = orders.ds.propertyAdd('end', {
      type: 'x-rollup',
      name: 'Total',
    })!;
    setRollupData(orders.ds, total, {
      relationPropertyId: line,
      targetPropertyId: price,
      fn: 'sum',
    });
    const double = orders.ds.propertyAdd('end', {
      type: 'x-formula',
      name: 'Double',
    })!;
    const prepared = prepareExpression(orders.ds, double, 'prop("Total") * 2');
    if (!prepared.ok) throw new Error(prepared.message);
    orders.ds.propertyDataSet(double, { expression: prepared.expression });

    const x = group(kind, 'select');
    const byRollup = chartOf(orders, { x, y: { fn: 'sum', columnId: total } });
    const byFormula = chartOf(orders, {
      x,
      y: { fn: 'average', columnId: double },
    });
    expect(series(byRollup)).toContainEqual(['K', 9]);
    expect(series(byFormula)).toContainEqual(['K', 9]);
    expect(byRollup.numberColumns$.value.map(p => p.id)).toEqual(
      expect.arrayContaining([price, total, double].filter(id => id !== price))
    );
  });

  test('series and select colours shape the data, in solid colours', () => {
    const { db, when } = datedDatabase();
    const kind = db.ds.propertyAdd('end', { type: 'select', name: 'Kind' })!;
    db.ds.propertyDataSet(kind, {
      options: [
        { id: 'talk', value: 'Talk', color: cssVarV2('chip/label/purple') },
        { id: 'social', value: 'Social', color: 'var(--affine-tag-red)' },
      ],
    });
    ['talk', 'social', 'talk', 'talk'].forEach((value, i) =>
      db.ds.cellValueChange(db.rows[i], kind, value)
    );
    const view = chartOf(db, {
      x: group(when, 'date-year'),
      series: group(kind, 'select').groupBy,
    });
    const data = view.chartData$.value!;
    expect(data.series).toEqual([
      { key: 'talk', label: 'Talk', color: cssVarV2('calendar/purple') },
      { key: 'social', label: 'Social', color: cssVarV2('calendar/red') },
    ]);
    expect(data.points.map(p => [p.label, p.talk, p.social])).toEqual([
      ['2026', 2, 1],
      ['2027', 1, 0],
    ]);

    const byKind = chartOf(db, { x: group(kind, 'select') });
    const colors = byKind.chartData$.value!.points.map(p => p.color);
    expect(colors).toEqual([
      cssVarV2('calendar/purple'),
      cssVarV2('calendar/red'),
    ]);
    for (const color of [...colors, ...data.series.map(s => s.color)]) {
      expect(color).not.toMatch(/chip-label|affine-tag/);
    }
  });

  test('every option colour maps to a solid colour of the same hue', () => {
    for (const { color, oldColor, name } of selectOptionColors) {
      const hue = name === 'White' ? 'grey' : name.toLowerCase();
      expect(solidColor(color)).toBe(cssVarV2(`calendar/${hue}` as never));
      expect(solidColor(oldColor)).toBe(solidColor(color));
    }
    expect(solidColor('#123456')).toBe('#123456');
  });

  test('a cell edit, a new row and a change in a related doc each give one new data array', () => {
    const workspace = createWorkspace();
    const people = createDatabase(workspace, 'people', ['Ada']);
    const talks = createDatabase(workspace, 'talks', ['T1']);
    const speakers = addRelation(talks, people);
    talks.ds.cellValueChange(talks.rows[0], speakers, people.rows);
    const view = chartOf(talks, {
      x: group(speakers, 'multi-select'),
    });
    const arrays: unknown[] = [];
    const stop = effect(() => {
      arrays.push(view.chartData$.value);
    });
    expect(arrays).toHaveLength(1);

    talks.ds.cellValueChange(talks.rows[0], speakers, []);
    expect(arrays).toHaveLength(2);

    talks.ds.rowAdd('end');
    expect(arrays).toHaveLength(3);

    people.model.children[0]!.text!.insert('!', 3);
    talks.ds.cellValueChange(talks.rows[0], speakers, people.rows);
    expect(arrays).toHaveLength(4);
    const before = arrays.length;
    people.model.children[0]!.text!.insert('?', 4);
    expect(arrays).toHaveLength(before + 1);
    expect(series(view)).toContainEqual(['Ada!?', 1]);
    stop();
  });

  test('a database with an unknown view type still shows its other views', () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', ['A1']);
    const table = db.ds.viewManager.viewAdd('table');
    db.ds.viewDataAdd({
      id: 'future',
      name: 'From a newer client',
      mode: 'x-future-view',
    } as never);
    db.ds.viewManager.setCurrentView('future');

    expect(db.ds.viewMetaGetById('future')).toBeUndefined();
    expect(db.ds.viewManager.views$.value).toEqual([table]);
    expect(db.ds.viewManager.currentView$.value?.id).toBe(table);
    expect(db.ds.viewDataList$.value.map(view => view.id)).toContain('future');
  });

  test('the chart view is offered beside the built in views', () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', []);
    expect(db.ds.viewMetas.map(meta => meta.type)).toEqual([
      'table',
      'kanban',
      'calendar',
      'x-chart',
    ]);
  });
});
