/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';

import {
  DatabaseBlockDataSource,
  type PropertyMetaConfig,
} from '@blocksuite/affine/blocks/database';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  addRelation,
  createDatabase,
  createWorkspace,
  type Database,
  jsonValue,
  stringValue,
} from '../../__tests__/fixture';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../../relation/view';
import { groupsFor, setRollupData } from '../../rollup/settings-menu';
import { rollupPropertyConfig } from '../../rollup/view';
import {
  CYCLE_MESSAGE,
  displayExpression,
  type FormulaCell,
  formulaData,
  prepareExpression,
  propertyFormulaType,
} from '../define';
import { formulaPropertyConfig } from '../view';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
];

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = presets;
});

function addProperty(db: Database, type: string, name = type) {
  return db.ds.propertyAdd('end', { type, name })!;
}

/** Adds a formula column and saves `source` through the editor's checks. */
function addFormula(db: Database, source: string, name = 'Formula') {
  const id = addProperty(db, 'x-formula', name);
  const result = prepareExpression(db.ds, id, source);
  if (!result.ok) throw new Error(result.message);
  db.ds.propertyDataSet(id, { expression: result.expression });
  return id;
}

const cell = (db: Database, rowId: string, id: string) =>
  db.ds.cellValueGet(rowId, id) as FormulaCell;

const isEmpty = (db: Database, rowId: string, id: string) =>
  db.ds.propertyMetaGet('x-formula')!.config.jsonValue.isEmpty({
    value: jsonValue(db, rowId, id),
    dataSource: db.ds,
  });

describe('x-formula', () => {
  test('now() and today() move with a minute tick', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 2, 15, 30) });
    try {
      const workspace = createWorkspace();
      const a = createDatabase(workspace, 'a', ['A1']);
      const clock = addFormula(a, 'formatDate(now(), "HH:mm")');
      expect(jsonValue(a, a.rows[0], clock)).toBe('15:30');
      vi.advanceTimersByTime(60_000);
      expect(jsonValue(a, a.rows[0], clock)).toBe('15:31');
    } finally {
      vi.useRealTimers();
    }
  });

  test('stores property ids, shows names, and survives a rename', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const price = addProperty(a, 'number', 'Price');
    const qty = addProperty(a, 'number', 'Qty');
    a.ds.cellValueChange(a.rows[0], price, 2.5);
    a.ds.cellValueChange(a.rows[0], qty, 4);
    const total = addFormula(a, 'prop("Price") * prop("Qty")', 'Total');

    expect(formulaData(a.ds.propertyDataGet(total)).expression).toBe(
      `prop("${price}") * prop("${qty}")`
    );
    expect(jsonValue(a, a.rows[0], total)).toBe(10);

    a.ds.propertyNameSet(price, 'Unit price');
    expect(
      displayExpression(
        a.ds,
        formulaData(a.ds.propertyDataGet(total)).expression
      )
    ).toBe('prop("Unit price") * prop("Qty")');
    expect(jsonValue(a, a.rows[0], total)).toBe(10);

    a.ds.cellValueChange(a.rows[0], qty, 10);
    expect(jsonValue(a, a.rows[0], total)).toBe(25);
  });

  test('reads relations, related rows and rollups, and follows their changes', () => {
    const workspace = createWorkspace();
    const events = createDatabase(workspace, 'events', ['Nov', 'Dec']);
    const people = createDatabase(workspace, 'people', ['Ada']);
    const rsvps = addProperty(events, 'number', 'RSVPs');
    events.ds.cellValueChange(events.rows[0], rsvps, 40);
    events.ds.cellValueChange(events.rows[1], rsvps, 55);
    const attended = addRelation(people, events);
    people.ds.propertyNameSet(attended, 'Events');
    people.ds.cellValueChange(people.rows[0], attended, [events.rows[0]]);
    const total = addProperty(people, 'x-rollup', 'Total RSVPs');
    setRollupData(people.ds, total, {
      relationPropertyId: attended,
      targetPropertyId: rsvps,
      fn: 'sum',
    });
    const names = addFormula(
      people,
      'prop("Events").map(current).join(" + ")',
      'Names'
    );
    const sum = addFormula(
      people,
      'prop("Events").map(current.prop("RSVPs")).sum()',
      'Sum'
    );
    const viaRollup = addFormula(people, 'prop("Total RSVPs") * 2', 'Double');

    expect(jsonValue(people, people.rows[0], names)).toBe('Nov');
    expect(jsonValue(people, people.rows[0], sum)).toBe(40);
    expect(jsonValue(people, people.rows[0], viaRollup)).toBe(80);

    people.ds.cellValueChange(people.rows[0], attended, events.rows);
    expect(jsonValue(people, people.rows[0], names)).toBe('Nov + Dec');
    expect(jsonValue(people, people.rows[0], sum)).toBe(95);
    expect(jsonValue(people, people.rows[0], viaRollup)).toBe(190);

    events.ds.cellValueChange(events.rows[1], rsvps, 60);
    expect(jsonValue(people, people.rows[0], sum)).toBe(100);
    expect(jsonValue(people, people.rows[0], viaRollup)).toBe(200);
  });

  test('value types drive filters and sorts', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['Small', 'Big', 'Mid']);
    const size = addProperty(a, 'number', 'Size');
    [1, 30, 7].forEach((value, i) =>
      a.ds.cellValueChange(a.rows[i], size, value)
    );
    const double = addFormula(a, 'prop("Size") * 2', 'Double');
    const label = addFormula(a, 'prop("Size") > 5 ? "big" : "small"', 'Label');
    const when = addFormula(
      a,
      'dateAdd(today(), prop("Size"), "days")',
      'When'
    );
    const flag = addFormula(a, 'prop("Size") > 5', 'Flag');
    const parts = addFormula(a, 'split("a,b", ",")', 'Parts');

    const typeName = (id: string) => a.ds.propertyDataTypeGet(id)?.name;
    expect(typeName(double)).toBe('Number');
    expect(typeName(label)).toBe('String');
    expect(typeName(when)).toBe('Date');
    expect(typeName(flag)).toBe('Boolean');
    expect(typeName(parts)).toBe('array');

    const tableId = a.ds.viewManager.viewAdd('table');
    a.ds.viewDataUpdate(
      tableId,
      () =>
        ({
          filter: {
            type: 'group',
            op: 'and',
            conditions: [
              {
                type: 'filter',
                left: { type: 'ref', name: double },
                function: 'greatThan',
                args: [{ type: 'literal', value: 5 }],
              },
            ],
          },
          sort: {
            sortBy: [{ ref: { type: 'ref', name: double }, desc: true }],
            manuallySort: [],
          },
        }) as never
    );
    expect(
      a.ds.viewManager.viewGet(tableId)!.rows$.value.map(row => row.rowId)
    ).toEqual([a.rows[1], a.rows[2]]);
  });

  test('a runtime error shows in the cell and is empty for filters', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const zero = addProperty(a, 'number', 'Zero');
    a.ds.cellValueChange(a.rows[0], zero, 0);
    const broken = addFormula(a, '1 / prop("Zero")');
    expect(cell(a, a.rows[0], broken)).toEqual({
      type: 'error',
      message: 'Division by zero',
    });
    expect(stringValue(a, a.rows[0], broken)).toBe('Division by zero');
    expect(jsonValue(a, a.rows[0], broken)).toBeNull();
    expect(isEmpty(a, a.rows[0], broken)).toBe(true);
  });

  test('saving rejects unknown names, functions, syntax and same-database cycles', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const first = addFormula(a, '1', 'First');
    const second = addFormula(a, 'prop("First") + 1', 'Second');

    expect(prepareExpression(a.ds, first, 'prop("Nope")')).toMatchObject({
      ok: false,
      message: 'No property named "Nope"',
      start: 0,
    });
    expect(prepareExpression(a.ds, first, '1 + nope(2)')).toMatchObject({
      ok: false,
      message: 'Unknown function nope()',
      start: 4,
    });
    expect(prepareExpression(a.ds, first, '1 +')).toMatchObject({
      ok: false,
      message: 'The formula ends too early',
    });
    expect(prepareExpression(a.ds, first, 'prop("Second") * 2')).toMatchObject({
      ok: false,
      message: 'Circular reference: First → Second → First',
    });
    expect(prepareExpression(a.ds, first, 'prop("First")')).toMatchObject({
      ok: false,
      message: 'Circular reference: First → First',
    });
    expect(prepareExpression(a.ds, second, 'prop("First") * 3')).toMatchObject({
      ok: true,
    });
  });

  test('a cycle message names every column on the path', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const circ2 = addFormula(a, '1', 'Circ2');
    addFormula(a, 'prop("Circ2") + 1', 'Circ1');
    expect(prepareExpression(a.ds, circ2, 'prop("Circ1")')).toMatchObject({
      ok: false,
      message: 'Circular reference: Circ2 → Circ1 → Circ2',
    });
  });

  test('footer numbers of a percent formula use its format', () => {
    const formatNumber = formulaPropertyConfig.config.jsonValue.formatNumber!;
    expect(
      formatNumber({
        value: 0.66,
        data: { expression: '', format: 'percent' } as never,
      })
    ).toBe('66%');
    expect(formatNumber({ value: 1.5, data: { expression: '' } })).toBe('1.5');
  });

  test('a cycle through a rollup of a self relation is rejected at save', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1', 'A2']);
    const parent = addRelation(a, a);
    const formula = addFormula(a, '1', 'Score');
    const total = addProperty(a, 'x-rollup', 'Total');
    setRollupData(a.ds, total, {
      relationPropertyId: parent,
      targetPropertyId: formula,
      fn: 'sum',
    });
    expect(prepareExpression(a.ds, formula, 'prop("Total") + 1')).toMatchObject(
      {
        ok: false,
        message: 'Circular reference: Score → Total → Score',
      }
    );
  });

  test('a cycle across databases is caught at runtime', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const aToB = addRelation(a, b);
    a.ds.cellValueChange(a.rows[0], aToB, [b.rows[0]]);
    const bToA = addRelation(b, a);
    b.ds.cellValueChange(b.rows[0], bToA, [a.rows[0]]);
    const aFormula = addFormula(a, '1', 'AF');
    const bRollup = addProperty(b, 'x-rollup', 'B total');
    setRollupData(b.ds, bRollup, {
      relationPropertyId: bToA,
      targetPropertyId: aFormula,
      fn: 'sum',
    });
    const aRollup = addProperty(a, 'x-rollup', 'A total');
    setRollupData(a.ds, aRollup, {
      relationPropertyId: aToB,
      targetPropertyId: bRollup,
      fn: 'sum',
    });
    // Not a same-database cycle, so saving is allowed; evaluation stops it.
    const result = prepareExpression(a.ds, aFormula, 'prop("A total") + 1');
    expect(result.ok).toBe(true);
    if (result.ok)
      a.ds.propertyDataSet(aFormula, { expression: result.expression });

    expect(cell(a, a.rows[0], aFormula)).toEqual({
      type: 'error',
      message: CYCLE_MESSAGE,
    });
  });

  test('a rollup aggregates the typed values of a formula', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const size = addProperty(b, 'number', 'Size');
    b.ds.cellValueChange(b.rows[0], size, 2);
    b.ds.cellValueChange(b.rows[1], size, 5);
    const double = addFormula(b, 'prop("Size") * 2', 'Double');
    const big = addFormula(b, 'prop("Size") > 3', 'Big');
    const relation = addRelation(a, b);
    a.ds.cellValueChange(a.rows[0], relation, b.rows);
    const sum = addProperty(a, 'x-rollup', 'Sum');
    setRollupData(a.ds, sum, {
      relationPropertyId: relation,
      targetPropertyId: double,
      fn: 'sum',
    });
    const share = addProperty(a, 'x-rollup', 'Share');
    setRollupData(a.ds, share, {
      relationPropertyId: relation,
      targetPropertyId: big,
      fn: 'percent_checked',
    });
    expect(jsonValue(a, a.rows[0], sum)).toBe(14);
    expect(jsonValue(a, a.rows[0], share)).toBe(50);
    expect([...groupsFor(propertyFormulaType(b.ds, double))]).toContain(
      'number'
    );
    expect([...groupsFor(propertyFormulaType(b.ds, big))]).toContain(
      'checkbox'
    );
  });

  test('setting a formula cell writes nothing', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const formula = addFormula(a, '1');
    a.ds.cellValueChange(a.rows[0], formula, { type: 'number', value: 3 });
    expect(a.model.props.cells$.value[a.rows[0]]?.[formula]).toBeUndefined();
    expect(jsonValue(a, a.rows[0], formula)).toBe(1);
  });
});
