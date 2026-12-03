/** Workspaces and databases for the database property specs. */
import { getStoreManager } from '@affine/core/blocksuite/manager/store';
import { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { Text } from '@blocksuite/affine/store';
import { TestWorkspace } from '@blocksuite/affine/store/test';

import { retarget } from '../relation/settings-menu';

const extensions = getStoreManager().config.init().value.get('store');

export type Database = {
  docId: string;
  model: DatabaseBlockModel;
  ds: DatabaseBlockDataSource;
  rows: string[];
};

export function createWorkspace() {
  const workspace = new TestWorkspace({ id: 'test' });
  workspace.meta.initialize();
  workspace.storeExtensions = extensions;
  return workspace;
}

export function createDatabase(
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

export function addRelation(owner: Database, target: Database) {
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

export function stringValue(db: Database, rowId: string, propertyId: string) {
  const meta = db.ds.propertyMetaGet(db.ds.propertyTypeGet(propertyId)!)!;
  return meta.config.rawValue.toString({
    value: db.ds.cellValueGet(rowId, propertyId),
    data: db.ds.propertyDataGet(propertyId),
    dataSource: db.ds,
  });
}

export function jsonValue(db: Database, rowId: string, propertyId: string) {
  const meta = db.ds.propertyMetaGet(db.ds.propertyTypeGet(propertyId)!)!;
  return meta.config.rawValue.toJson({
    value: db.ds.cellValueGet(rowId, propertyId),
    data: db.ds.propertyDataGet(propertyId),
    dataSource: db.ds,
  });
}
