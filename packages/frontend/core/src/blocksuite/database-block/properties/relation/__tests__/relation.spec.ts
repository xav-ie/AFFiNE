/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';

import { getStoreManager } from '@affine/core/blocksuite/manager/store';
import {
  DatabaseBlockDataSource,
  EditorHostKey,
  type PropertyMetaConfig,
} from '@blocksuite/affine/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { Text } from '@blocksuite/affine/store';
import { TestWorkspace } from '@blocksuite/affine/store/test';
import { computed, signal } from '@preact/signals-core';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
import * as Y from 'yjs';

import type { RelationDocLoader } from '../../../relation-runtime/loader';
import { relationData } from '../define';
import { mirrorState } from '../mirror-define';
import { FALLBACK_LOAD_TIMEOUT, resolveDatabase } from '../resolve';
import {
  clearStaleMirror,
  removeFromTarget,
  retarget,
  setLimit,
  showOnTarget,
} from '../settings-menu';
import { relationMirrorPropertyConfig, relationPropertyConfig } from '../view';

const extensions = getStoreManager().config.init().value.get('store');

const relationPresets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
];

type Database = {
  docId: string;
  model: DatabaseBlockModel;
  ds: DatabaseBlockDataSource;
  rows: string[];
};

function createWorkspace() {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  workspace.storeExtensions = extensions;
  return workspace;
}

function createDatabase(
  workspace: TestWorkspace,
  docId: string,
  rows: (string | Text)[]
): Database {
  const store = workspace.createDoc(docId).getStore();
  store.load();
  const pageId = store.addBlock('affine:page', { title: new Text(docId) });
  const noteId = store.addBlock('affine:note', {}, pageId);
  const databaseId = store.addBlock(
    'affine:database',
    { title: new Text(`${docId} database`) },
    noteId
  );
  const model = store.getBlock(databaseId)!.model as DatabaseBlockModel;
  return {
    docId,
    model,
    ds: new DatabaseBlockDataSource(model),
    rows: rows.map(text =>
      store.addBlock(
        'affine:paragraph',
        { text: typeof text === 'string' ? new Text(text) : text },
        databaseId
      )
    ),
  };
}

function addRelation(owner: Database, target: Database) {
  const propertyId = owner.ds.propertyAdd('end', {
    type: 'x-relation',
    name: 'Related',
  })!;
  retarget(owner.ds, propertyId, {
    docId: target.docId,
    databaseId: target.model.id,
  });
  return propertyId;
}

const dataOf = (db: Database, propertyId: string) =>
  relationData(db.ds.propertyDataGet(propertyId));

function stringValue(db: Database, rowId: string, propertyId: string) {
  const meta = db.ds.propertyMetaGet(db.ds.propertyTypeGet(propertyId)!)!;
  return meta.config.rawValue.toString({
    value: db.ds.cellValueGet(rowId, propertyId),
    data: db.ds.propertyDataGet(propertyId),
    dataSource: db.ds,
  });
}

function jsonValue(db: Database, rowId: string, propertyId: string) {
  const meta = db.ds.propertyMetaGet(db.ds.propertyTypeGet(propertyId)!)!;
  return meta.config.rawValue.toJson({
    value: db.ds.cellValueGet(rowId, propertyId),
    data: db.ds.propertyDataGet(propertyId),
    dataSource: db.ds,
  });
}

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = relationPresets;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('x-relation', () => {
  test('stores target row ids and reads titles across docs', () => {
    const workspace = createWorkspace();
    workspace.createDoc('linked');
    workspace.meta.setDocMeta('linked', { title: 'Linked page' });
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', [
      'B1',
      new Text([
        {
          insert: ' ',
          attributes: {
            reference: { type: 'LinkedPage', pageId: 'linked' },
          },
        },
      ] as never),
      'B3',
    ]);
    const relation = addRelation(a, b);
    const [a1] = a.rows;
    const [b1, b2, b3] = b.rows;

    a.ds.cellValueChange(a1, relation, [b1, b2, b3, b1]);

    expect(a.ds.cellValueGet(a1, relation)).toEqual([b1, b2, b3]);
    expect(jsonValue(a, a1, relation)).toEqual([b1, b2, b3]);
    expect(stringValue(a, a1, relation)).toBe('B1, Linked page, B3');

    workspace.meta.setDocMeta('linked', { title: 'Renamed page' });
    expect(stringValue(a, a1, relation)).toBe('B1, Renamed page, B3');
  });

  test('a view cell shows target row titles as its string value', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const relation = addRelation(a, b);
    a.ds.cellValueChange(a.rows[0], relation, b.rows);
    const view = a.ds.viewManager.viewGet(a.ds.viewManager.viewAdd('table'))!;

    const cell = view.cellGetOrCreate(a.rows[0], relation);

    expect(cell.stringValue$.value).toBe('B1, B2');
  });

  test('offers the target rows as tag options', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const relation = addRelation(a, b);
    const type = a.ds.propertyDataTypeGet(relation) as unknown as {
      element: { data: { id: string; value: string }[] };
    };
    expect(type.element.data.map(({ id, value }) => ({ id, value }))).toEqual([
      { id: b.rows[0], value: 'B1' },
      { id: b.rows[1], value: 'B2' },
    ]);
  });

  test('drops deleted target rows on read and on the next write', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2', 'B3']);
    const relation = addRelation(a, b);
    const [a1] = a.rows;
    const [b1, b2, b3] = b.rows;
    a.ds.cellValueChange(a1, relation, [b1, b2]);

    b.ds.rowDelete([b1]);

    expect(jsonValue(a, a1, relation)).toEqual([b2]);
    expect(stringValue(a, a1, relation)).toBe('B2');
    expect(a.ds.cellValueGet(a1, relation)).toEqual([b1, b2]);

    a.ds.cellValueChange(a1, relation, [
      ...(a.ds.cellValueGet(a1, relation) as string[]),
      b3,
    ]);
    expect(a.ds.cellValueGet(a1, relation)).toEqual([b2, b3]);
  });

  test("limit 'one' keeps the last id", () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2']);
    const relation = addRelation(a, b);
    const [a1] = a.rows;
    const [b1, b2] = b.rows;

    setLimit(a.ds, relation, 'one');
    a.ds.cellValueChange(a1, relation, [b1, b2]);

    expect(a.ds.cellValueGet(a1, relation)).toEqual([b2]);
  });
});

describe('x-relation-mirror', () => {
  function setup() {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1', 'A2']);
    const b = createDatabase(workspace, 'b', ['B1', 'B2', 'B3']);
    const relation = addRelation(a, b);
    showOnTarget(a.ds, relation);
    const mirror = dataOf(a, relation).mirrorPropertyId!;
    return { workspace, a, b, relation, mirror };
  }

  test('show on target adds a mirror column on the target', () => {
    const { a, b, relation, mirror } = setup();
    expect(b.ds.propertyTypeGet(mirror)).toBe('x-relation-mirror');
    expect(b.ds.propertyDataGet(mirror)).toEqual({
      source: { docId: 'a', databaseId: a.model.id, propertyId: relation },
    });
  });

  test('derives values from the owner and follows owner edits', () => {
    const { a, b, relation, mirror } = setup();
    const [a1, a2] = a.rows;
    const [b1, b2, b3] = b.rows;
    a.ds.cellValueChange(a1, relation, [b1, b3]);
    a.ds.cellValueChange(a2, relation, [b3]);

    expect(b.ds.cellValueGet(b1, mirror)).toEqual([a1]);
    expect(b.ds.cellValueGet(b2, mirror)).toEqual([]);
    expect(b.ds.cellValueGet(b3, mirror)).toEqual([a1, a2]);
    expect(stringValue(b, b3, mirror)).toBe('A1, A2');

    a.ds.cellValueChange(a2, relation, [b1]);
    expect(b.ds.cellValueGet(b1, mirror)).toEqual([a1, a2]);
    expect(b.ds.cellValueGet(b3, mirror)).toEqual([a1]);
  });

  test('editing a mirror cell writes the owner cells', () => {
    const { a, b, relation, mirror } = setup();
    const [a1, a2] = a.rows;
    const [b1, b2, b3] = b.rows;
    a.ds.cellValueChange(a1, relation, [b1, b3]);

    b.ds.cellValueChange(b2, mirror, [a1, a2]);
    expect(a.ds.cellValueGet(a1, relation)).toEqual([b1, b3, b2]);
    expect(a.ds.cellValueGet(a2, relation)).toEqual([b2]);

    b.ds.cellValueChange(b1, mirror, []);
    expect(a.ds.cellValueGet(a1, relation)).toEqual([b3, b2]);
    expect(b.ds.cellValueGet(b1, mirror)).toEqual([]);
  });

  test("editing a mirror respects the owner's limit 'one'", () => {
    const { a, b, relation, mirror } = setup();
    const [a1] = a.rows;
    const [b1, b2] = b.rows;
    setLimit(a.ds, relation, 'one');
    a.ds.cellValueChange(a1, relation, [b1]);

    b.ds.cellValueChange(b2, mirror, [a1]);

    expect(a.ds.cellValueGet(a1, relation)).toEqual([b2]);
    expect(b.ds.cellValueGet(b1, mirror)).toEqual([]);
  });

  test('remove from target deletes the mirror column', () => {
    const { a, b, relation, mirror } = setup();
    removeFromTarget(a.ds, relation);
    expect(b.ds.propertyTypeGet(mirror)).toBeUndefined();
    expect(dataOf(a, relation).mirrorPropertyId).toBeNull();
  });

  test('retargeting removes the mirror from the old target', () => {
    const { workspace, a, b, relation, mirror } = setup();
    const c = createDatabase(workspace, 'c', ['C1']);

    retarget(a.ds, relation, { docId: 'c', databaseId: c.model.id });

    expect(b.ds.propertyTypeGet(mirror)).toBeUndefined();
    expect(dataOf(a, relation)).toMatchObject({
      target: { docId: 'c', databaseId: c.model.id },
      mirrorPropertyId: null,
    });
  });

  test('an orphan mirror shows the removed state', () => {
    const { a, b, relation, mirror } = setup();
    const [a1] = a.rows;
    const [b1] = b.rows;
    a.ds.cellValueChange(a1, relation, [b1]);
    expect(b.ds.cellValueGet(b1, mirror)).toEqual([a1]);

    a.ds.propertyDelete(relation);

    expect(mirrorState(b.ds, b.ds.propertyDataGet(mirror)).status).toBe(
      'removed'
    );
    expect(b.ds.cellValueGet(b1, mirror)).toEqual([]);
  });

  test('a duplicated relation forgets the mirror it does not own', () => {
    const { a, b, relation, mirror } = setup();
    const duplicate = a.ds.propertyDuplicate(relation)!;
    expect(dataOf(a, duplicate).mirrorPropertyId).toBe(mirror);

    clearStaleMirror(a.ds, duplicate);

    expect(dataOf(a, duplicate).mirrorPropertyId).toBeNull();
    clearStaleMirror(a.ds, relation);
    expect(dataOf(a, relation).mirrorPropertyId).toBe(mirror);
    expect(b.ds.propertyTypeGet(mirror)).toBe('x-relation-mirror');
  });
});

describe('resolveDatabase', () => {
  /** Workspace `b` holds the target; `a` sees doc `b` but has not loaded it. */
  function unloadedTarget() {
    const remote = createWorkspace();
    const b = createDatabase(remote, 'b', ['B1']);
    const local = createWorkspace();
    const a = createDatabase(local, 'a', ['A1']);
    const localB = local.createDoc('b');
    const sync = () =>
      Y.applyUpdate(
        localB.spaceDoc,
        Y.encodeStateAsUpdate(remote.getDoc('b')!.spaceDoc)
      );
    return { a, b, localB, sync };
  }

  test('loading, then ready once the doc loads, in the same computed', async () => {
    const { a, b, localB, sync } = unloadedTarget();
    const ref = { docId: 'b', databaseId: b.model.id };
    let runs = 0;
    const status = computed(() => {
      runs++;
      return resolveDatabase(a.ds, ref).status;
    });

    expect(localB.ready).toBe(false);
    expect(status.value).toBe('loading');
    await Promise.resolve();
    expect(localB.ready).toBe(true);

    sync();

    expect(status.value).toBe('ready');
    expect(runs).toBe(2);
  });

  test('without a loader a block still absent after the timeout is missing', () => {
    vi.useFakeTimers();
    const { a } = unloadedTarget();
    const status = computed(
      () => resolveDatabase(a.ds, { docId: 'b', databaseId: 'nope' }).status
    );
    expect(status.value).toBe('loading');
    vi.advanceTimersByTime(FALLBACK_LOAD_TIMEOUT);
    expect(status.value).toBe('missing');
  });

  test('with a loader, missing once the doc is settled', () => {
    const { a } = unloadedTarget();
    const settled = signal(false);
    const prioritize = vi.fn();
    const loader: RelationDocLoader = {
      settled$: () => settled,
      prioritize,
    };
    a.ds.serviceSet(EditorHostKey, {
      std: { getOptional: () => loader },
    } as never);
    const resolved = computed(() =>
      resolveDatabase(a.ds, { docId: 'b', databaseId: 'nope' })
    );

    expect(resolved.value).toEqual({ status: 'loading' });
    expect(prioritize).toHaveBeenCalledWith('b');
    settled.value = true;
    expect(resolved.value).toEqual({
      status: 'missing',
      reason: 'block-missing',
    });
  });

  test('deleted and trashed docs', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const ref = { docId: 'b', databaseId: b.model.id };
    expect(resolveDatabase(a.ds, ref).status).toBe('ready');
    workspace.meta.setDocMeta('b', { trash: true });
    expect(resolveDatabase(a.ds, ref)).toEqual({
      status: 'missing',
      reason: 'doc-trashed',
    });
    workspace.removeDoc('b');
    expect(resolveDatabase(a.ds, ref)).toEqual({
      status: 'missing',
      reason: 'doc-deleted',
    });
  });
});

describe('stock behaviour', () => {
  test('without the presets nothing is read or written', () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const relation = addRelation(a, b);
    showOnTarget(a.ds, relation);
    const mirror = dataOf(a, relation).mirrorPropertyId!;
    a.ds.cellValueChange(a.rows[0], relation, [b.rows[0]]);
    const docA = workspace.getDoc('a')!.spaceDoc;
    const docB = workspace.getDoc('b')!.spaceDoc;
    const before = [Y.encodeStateVector(docA), Y.encodeStateVector(docB)];

    DatabaseBlockDataSource.externalProperties.value = [];

    expect(a.ds.cellValueGet(a.rows[0], relation)).toBeUndefined();
    expect(b.ds.cellValueGet(b.rows[0], mirror)).toBeUndefined();
    expect(a.ds.propertyDataTypeGet(relation)).toBeUndefined();
    expect([Y.encodeStateVector(docA), Y.encodeStateVector(docB)]).toEqual(
      before
    );
  });
});
