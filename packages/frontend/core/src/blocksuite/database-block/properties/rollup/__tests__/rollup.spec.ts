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
import { relationData } from '../../relation/define';
import { showOnTarget } from '../../relation/settings-menu';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../../relation/view';
import type { RollupFn } from '../aggregate';
import { CYCLE_MESSAGE } from '../define';
import { setRollupData } from '../settings-menu';
import { rollupPropertyConfig } from '../view';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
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

function addRollup(
  db: Database,
  relationPropertyId: string,
  targetPropertyId: string,
  fn: RollupFn
) {
  const id = addProperty(db, 'x-rollup', 'Rollup');
  setRollupData(db.ds, id, { relationPropertyId, targetPropertyId, fn });
  return id;
}

const isEmpty = (db: Database, rowId: string, propertyId: string) =>
  db.ds.propertyMetaGet('x-rollup')!.config.jsonValue.isEmpty({
    value: jsonValue(db, rowId, propertyId),
    dataSource: db.ds,
  });

describe('x-rollup', () => {
  test('sums a number property across a relation and follows edits', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2', 'B3']);
    const relation = addRelation(a, b);
    const estimate = addProperty(b, 'number', 'Estimate');
    b.ds.cellValueChange(b.rows[0], estimate, 2);
    b.ds.cellValueChange(b.rows[1], estimate, 3);
    b.ds.cellValueChange(b.rows[2], estimate, 100);
    a.ds.cellValueChange(a.rows[0], relation, [b.rows[0], b.rows[1]]);
    const sum = addRollup(a, relation, estimate, 'sum');

    expect(jsonValue(a, a.rows[0], sum)).toBe(5);
    expect(a.ds.propertyDataTypeGet(sum)?.name).toBe('Number');

    b.ds.cellValueChange(b.rows[1], estimate, 10);
    expect(jsonValue(a, a.rows[0], sum)).toBe(12);
    a.ds.cellValueChange(a.rows[0], relation, b.rows);
    expect(jsonValue(a, a.rows[0], sum)).toBe(112);
  });

  test('latest date is a date and percent checked prints a percentage', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const relation = addRelation(a, b);
    const due = addProperty(b, 'date', 'Due');
    const done = addProperty(b, 'checkbox', 'Done');
    b.ds.cellValueChange(b.rows[0], due, Date.UTC(2026, 0, 2, 12));
    b.ds.cellValueChange(b.rows[1], due, Date.UTC(2026, 4, 6, 12));
    b.ds.cellValueChange(b.rows[0], done, true);
    a.ds.cellValueChange(a.rows[0], relation, b.rows);
    const latest = addRollup(a, relation, due, 'latest_date');
    const progress = addRollup(a, relation, done, 'percent_checked');

    expect(jsonValue(a, a.rows[0], latest)).toBe(Date.UTC(2026, 4, 6, 12));
    expect(a.ds.propertyDataTypeGet(latest)?.name).toBe('Date');
    expect(jsonValue(a, a.rows[0], progress)).toBe(50);
    expect(stringValue(a, a.rows[0], progress)).toBe('50%');
  });

  test('show original of a select lists its options as tags', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const relation = addRelation(a, b);
    const status = addProperty(b, 'select', 'Status');
    b.ds.propertyDataSet(status, {
      options: [
        { id: 'todo', value: 'Todo', color: 'red' },
        { id: 'done', value: 'Done', color: 'green' },
      ],
    });
    b.ds.cellValueChange(b.rows[0], status, 'done');
    b.ds.cellValueChange(b.rows[1], status, 'todo');
    a.ds.cellValueChange(a.rows[0], relation, b.rows);
    const shown = addRollup(a, relation, status, 'show_original');

    expect(jsonValue(a, a.rows[0], shown)).toEqual(['done', 'todo']);
    expect(stringValue(a, a.rows[0], shown)).toBe('Done, Todo');
    const type = a.ds.propertyDataTypeGet(shown) as unknown as {
      name: string;
      element: { name: string; data: { value: string }[] };
    };
    expect(type.name).toBe('array');
    expect(type.element.name).toBe('Tag');
    expect(type.element.data.map(option => option.value)).toEqual([
      'Todo',
      'Done',
    ]);
  });

  test('rolls up through a mirror', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1', 'A2']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const relation = addRelation(a, b);
    showOnTarget(a.ds, relation);
    const mirror = relationData(
      a.ds.propertyDataGet(relation)
    ).mirrorPropertyId!;
    const points = addProperty(a, 'number', 'Points');
    a.ds.cellValueChange(a.rows[0], points, 4);
    a.ds.cellValueChange(a.rows[1], points, 6);
    a.ds.cellValueChange(a.rows[0], relation, [b.rows[0]]);
    const titles = addRollup(
      b,
      mirror,
      a.ds.properties$.value[0],
      'show_original'
    );
    const total = addRollup(b, mirror, points, 'sum');

    expect(stringValue(b, b.rows[0], titles)).toBe('A1');
    expect(jsonValue(b, b.rows[0], total)).toBe(4);

    a.ds.cellValueChange(a.rows[1], relation, [b.rows[0]]);
    expect(stringValue(b, b.rows[0], titles)).toBe('A1, A2');
    expect(jsonValue(b, b.rows[0], total)).toBe(10);
  });

  test('a rollup of a rollup across three databases follows a checkbox two levels down', () => {
    const workspace = createWorkspace();
    const projects = createDatabase(workspace, 'projects', ['P1']);
    const milestones = createDatabase(workspace, 'milestones', ['M1', 'M2']);
    const tasks = createDatabase(workspace, 'tasks', ['T1', 'T2', 'T3', 'T4']);
    const done = addProperty(tasks, 'checkbox', 'Done');
    const milestoneTasks = addRelation(milestones, tasks);
    milestones.ds.cellValueChange(milestones.rows[0], milestoneTasks, [
      tasks.rows[0],
      tasks.rows[1],
    ]);
    milestones.ds.cellValueChange(milestones.rows[1], milestoneTasks, [
      tasks.rows[2],
      tasks.rows[3],
    ]);
    const milestoneProgress = addRollup(
      milestones,
      milestoneTasks,
      done,
      'percent_checked'
    );
    const projectMilestones = addRelation(projects, milestones);
    projects.ds.cellValueChange(
      projects.rows[0],
      projectMilestones,
      milestones.rows
    );
    const projectProgress = addRollup(
      projects,
      projectMilestones,
      milestoneProgress,
      'average'
    );

    expect(jsonValue(projects, projects.rows[0], projectProgress)).toBe(0);
    tasks.ds.cellValueChange(tasks.rows[0], done, true);
    expect(jsonValue(projects, projects.rows[0], projectProgress)).toBe(25);
    tasks.ds.cellValueChange(tasks.rows[2], done, true);
    tasks.ds.cellValueChange(tasks.rows[3], done, true);
    expect(jsonValue(projects, projects.rows[0], projectProgress)).toBe(75);
  });

  test('a cycle across databases is an error, not a hang', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const aToB = addRelation(a, b);
    const bToA = addRelation(b, a);
    a.ds.cellValueChange(a.rows[0], aToB, [b.rows[0]]);
    b.ds.cellValueChange(b.rows[0], bToA, [a.rows[0]]);
    const aRollup = addRollup(a, aToB, 'pending', 'sum');
    const bRollup = addRollup(b, bToA, aRollup, 'sum');
    setRollupData(a.ds, aRollup, { targetPropertyId: bRollup });

    expect(a.ds.cellValueGet(a.rows[0], aRollup)).toEqual({
      type: 'error',
      message: CYCLE_MESSAGE,
    });
    expect(b.ds.cellValueGet(b.rows[0], bRollup)).toEqual({
      type: 'error',
      message: CYCLE_MESSAGE,
    });
    expect(jsonValue(a, a.rows[0], aRollup)).toBeNull();
    expect(isEmpty(a, a.rows[0], aRollup)).toBe(true);

    setRollupData(b.ds, bRollup, {
      targetPropertyId: a.ds.properties$.value[0],
      fn: 'count_all',
    });
    expect(jsonValue(b, b.rows[0], bRollup)).toBe(1);
    expect(jsonValue(a, a.rows[0], aRollup)).toBe(1);
  });

  test('filters, sorts and groups go through the value type', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['Few', 'Many', 'None']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2', 'B3']);
    const relation = addRelation(a, b);
    a.ds.cellValueChange(a.rows[0], relation, [b.rows[0]]);
    a.ds.cellValueChange(a.rows[1], relation, b.rows);
    const count = addRollup(
      a,
      relation,
      b.ds.properties$.value[0],
      'count_all'
    );
    const tableId = a.ds.viewManager.viewAdd('table');
    const view = a.ds.viewManager.viewGet(tableId)!;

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
                left: { type: 'ref', name: count },
                function: 'greatThan',
                args: [{ type: 'literal', value: 0 }],
              },
            ],
          },
          sort: {
            sortBy: [{ ref: { type: 'ref', name: count }, desc: true }],
            manuallySort: [],
          },
        }) as never
    );
    expect(view.rows$.value.map(row => row.rowId)).toEqual([
      a.rows[1],
      a.rows[0],
    ]);

    const kanban = a.ds.viewManager.viewGet(
      a.ds.viewManager.viewAdd('kanban')
    )!;
    const groupTrait = (
      kanban as unknown as {
        groupTrait: {
          changeGroup: (id: string) => void;
          groupsDataList$: {
            value?: { key: string; rows: { rowId: string }[] }[];
          };
        };
      }
    ).groupTrait;
    groupTrait.changeGroup(count);
    // Numbers group in buckets of ten: every count here is below ten.
    expect(
      groupTrait.groupsDataList$.value
        ?.filter(group => group.rows.length)
        .map(group => ({
          key: group.key,
          rows: group.rows.map(row => row.rowId).toSorted(),
        }))
    ).toEqual([{ key: 'g:0', rows: a.rows.toSorted() }]);
  });

  test('setting a rollup cell writes nothing', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const relation = addRelation(a, b);
    const count = addRollup(
      a,
      relation,
      b.ds.properties$.value[0],
      'count_all'
    );
    a.ds.cellValueChange(a.rows[0], count, { type: 'number', value: 9 });
    expect(a.model.props.cells$.value[a.rows[0]]?.[count]).toBeUndefined();
  });
});
