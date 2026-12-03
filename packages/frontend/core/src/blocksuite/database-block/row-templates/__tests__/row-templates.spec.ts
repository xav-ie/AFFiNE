/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';

import { getAFFiNEWorkspaceSchema } from '@affine/core/modules/workspace/global-schema';
import {
  DatabaseBlockDataSource,
  type PropertyMetaConfig,
  RowCreateHookIdentifier,
} from '@blocksuite/affine/blocks/database';
import { replaceIdMiddleware } from '@blocksuite/affine/shared/adapters';
import { Slice, Text, Transformer } from '@blocksuite/affine/store';
import type { TestWorkspace } from '@blocksuite/affine/store/test';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Y from 'yjs';

import {
  createDatabase,
  createWorkspace,
  type Database,
} from '../../properties/__tests__/fixture';
import { formulaPropertyConfig } from '../../properties/formula/view';
import { memberPropertyConfig } from '../../properties/member/view';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../../properties/relation/view';
import { rollupPropertyConfig } from '../../properties/rollup/view';
import { RowTemplateService } from '../service';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
  memberPropertyConfig,
];

/** Wednesday 2026-12-02 15:30 local time. */
const NOW = new Date(2026, 11, 2, 15, 30).getTime();

beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    callback();
    return 0;
  });
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = presets;
});

/** A template doc: title, a paragraph with variables, a synced embed. */
function createTemplateDoc(
  workspace: TestWorkspace,
  id: string,
  sharedDocId: string
) {
  const store = workspace.createDoc(id).getStore();
  store.load();
  const page = store.addBlock('affine:page', { title: new Text('Template') });
  store.addBlock('affine:surface', {}, page);
  const note = store.addBlock('affine:note', {}, page);
  const paragraph = store.addBlock(
    'affine:paragraph',
    { text: new Text('Meeting on {{date}} by {{creator}} for {{title}}') },
    note
  );
  const embed = store.addBlock(
    'affine:embed-synced-doc',
    { pageId: sharedDocId },
    note
  );
  workspace.meta.setDocMeta(id, { title: 'Regular Meeting' });
  return { store, paragraph, embed };
}

/** `DocsService.duplicateFromTemplate`, over a test workspace. */
function duplicateWith(workspace: TestWorkspace) {
  let count = 0;
  return async (templateDocId: string, targetDocId?: string) => {
    const docId = targetDocId ?? `page-${++count}`;
    let target = workspace.getDoc(docId)?.getStore({ id: docId });
    if (!target) {
      target = workspace.createDoc(docId).getStore({ id: docId });
      target.load();
      target.addBlock('affine:page', { title: new Text('') });
    }
    const source = workspace
      .getDoc(templateDocId)!
      .getStore({ id: templateDocId });
    const transformer = new Transformer({
      schema: getAFFiNEWorkspaceSchema(),
      blobCRUD: workspace.blobSync,
      docCRUD: {
        create: (id: string) => workspace.createDoc(id).getStore({ id }),
        get: (id: string) => workspace.getDoc(id)?.getStore({ id }) ?? null,
        delete: (id: string) => workspace.removeDoc(id),
      },
      middlewares: [replaceIdMiddleware(workspace.idGenerator)],
    });
    const snapshot = transformer.sliceToSnapshot(
      Slice.fromModels(source, [...(source.root?.children ?? [])])
    )!;
    await transformer.snapshotToSlice(snapshot, target, target.root?.id);
    return docId;
  };
}

function setup() {
  const workspace = createWorkspace();
  const shared = workspace.createDoc('shared').getStore();
  shared.load();
  shared.addBlock('affine:page', { title: new Text('Shared agenda') });
  const template = createTemplateDoc(workspace, 'template', 'shared');
  const db = createDatabase(workspace, 'meetings', ['Old meeting']);
  const notify = vi.fn();
  const service = new RowTemplateService({
    duplicate: duplicateWith(workspace),
    currentUser: () => ({ id: 'user-1', name: 'Ada' }),
    templateDocs: () => [{ id: 'template', title: 'Regular Meeting' }],
    createTemplateDoc: () => 'new-template',
    openDoc: () => {},
    docTitle: id => workspace.meta.getDocMeta(id)?.title,
    notify,
    now: () => NOW,
  });
  db.ds.serviceSet(RowCreateHookIdentifier, service);
  const type = db.ds.propertyAdd('end', { type: 'select', name: 'Type' })!;
  db.ds.propertyDataSet(type, {
    options: [
      { id: 'regular', value: 'Regular', color: 'grey' },
      { id: 'social', value: 'Social', color: 'grey' },
    ],
  });
  const when = db.ds.propertyAdd('end', { type: 'date', name: 'When' })!;
  const host = db.ds.propertyAdd('end', { type: 'member', name: 'Host' })!;
  const templateId = service.add(db.model, 'template');
  service.update(db.model, templateId, {
    title: 'Regular Meeting: {{today}}',
  });
  service.setPresets(db.ds, templateId, {
    [type]: 'regular',
    [when]: { $var: 'today' },
    [host]: { $var: 'creator' },
  });
  return {
    workspace,
    db,
    service,
    templateId,
    template,
    notify,
    ids: { type, when, host },
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const view = (db: Database, mode: 'table' | 'kanban' = 'table') =>
  db.ds.viewManager.viewGet(db.ds.viewManager.viewAdd(mode))!;

const rowText = (db: Database, rowId: string) =>
  db.model.children.find(child => child.id === rowId)?.text;

const linkedPage = (db: Database, rowId: string) =>
  (
    rowText(db, rowId)?.toDelta()[0]?.attributes as
      | { reference?: { pageId: string } }
      | undefined
  )?.reference?.pageId;

describe('row templates', () => {
  test('a template sets presets and resolves variables', async () => {
    const { db, service, templateId, ids } = setup();
    const rowId = service.withTemplate(templateId, () =>
      view(db).rowAdd('end')
    );
    expect(db.ds.cellValueGet(rowId, ids.type)).toBe('regular');
    expect(db.ds.cellValueGet(rowId, ids.when)).toBe(
      new Date(2026, 11, 2).getTime()
    );
    expect(db.ds.cellValueGet(rowId, ids.host)).toEqual(['user-1']);
    expect(rowText(db, rowId)?.toString()).toBe('Regular Meeting: 2026-12-02');
    await flush();
  });

  test('computed columns cannot be preset', () => {
    const { db, service, templateId } = setup();
    const formula = db.ds.propertyAdd('end', { type: 'x-formula', name: 'F' })!;
    expect(() =>
      service.setPresets(db.ds, templateId, { [formula]: 1 })
    ).toThrowError('A template cannot preset "F"');
    expect(() =>
      service.setPresets(db.ds, templateId, { 'no-such-column': 1 })
    ).toThrowError();
  });

  test('the page copies the template body: synced embeds stay embeds', async () => {
    const { workspace, db, service, templateId, template } = setup();
    const rowId = service.withTemplate(templateId, () =>
      view(db).rowAdd('end')
    );
    await flush();
    await flush();
    const pageId = linkedPage(db, rowId)!;
    expect(pageId).toBeTruthy();
    expect(rowText(db, rowId)?.length).toBe(1);

    const page = workspace.getDoc(pageId)!.getStore({ id: pageId });
    const root = page.root!;
    expect((root.props as { title: Text }).title.toString()).toBe(
      'Regular Meeting: 2026-12-02'
    );
    expect(workspace.meta.getDocMeta(pageId)?.title).toBe(
      'Regular Meeting: 2026-12-02'
    );
    const embed = page.getModelsByFlavour('affine:embed-synced-doc')[0]!;
    expect((embed.props as { pageId: string }).pageId).toBe('shared');
    expect(embed.id).not.toBe(template.embed);
    const paragraph = page.getModelsByFlavour('affine:paragraph')[0]!;
    expect(paragraph.id).not.toBe(template.paragraph);
    expect(paragraph.text?.toString()).toBe(
      'Meeting on December 2, 2026 by Ada for Regular Meeting: 2026-12-02'
    );
    // The template itself is unchanged.
    expect(
      template.store.getModelById(template.paragraph)?.text?.toString()
    ).toBe('Meeting on {{date}} by {{creator}} for {{title}}');
  });

  test('the default template applies to every new row; withTemplate only to its add', async () => {
    const { db, service, templateId, ids } = setup();
    const table = view(db);
    const blank = table.rowAdd('end');
    expect(db.ds.cellValueGet(blank, ids.type)).toBeNull();

    service.setDefault(db.model, templateId);
    const byDefault = table.rowAdd('end');
    expect(db.ds.cellValueGet(byDefault, ids.type)).toBe('regular');

    const empty = service.withTemplate(null, () => table.rowAdd('end'));
    expect(db.ds.cellValueGet(empty, ids.type)).toBeNull();
    const after = table.rowAdd('end');
    expect(db.ds.cellValueGet(after, ids.type)).toBe('regular');
    await flush();
  });

  test('the clicked group and filter defaults win over presets', async () => {
    const { db, service, templateId, ids } = setup();
    const kanban = view(db, 'kanban') as ReturnType<typeof view> & {
      groupTrait: { changeGroup(id: string): void };
      addCard(position: 'end', group: string): string;
    };
    kanban.groupTrait.changeGroup(ids.type);
    const card = service.withTemplate(templateId, () =>
      kanban.addCard('end', 'social')
    );
    expect(db.ds.cellValueGet(card, ids.type)).toBe('social');

    const tableId = db.ds.viewManager.viewAdd('table');
    db.ds.viewDataUpdate(
      tableId,
      () =>
        ({
          filter: {
            type: 'group',
            op: 'and',
            conditions: [
              {
                type: 'filter',
                left: { type: 'ref', name: ids.type },
                function: 'is',
                args: [{ type: 'literal', value: 'social' }],
              },
            ],
          },
        }) as never
    );
    const row = service.withTemplate(templateId, () =>
      db.ds.viewManager.viewGet(tableId)!.rowAdd('end')
    );
    expect(db.ds.cellValueGet(row, ids.type)).toBe('social');
    await flush();
  });

  test('a missing template doc keeps the presets and says the body was not copied', async () => {
    const { db, service, templateId, notify, ids } = setup();
    service.update(db.model, templateId, { docId: 'trashed' });
    const rowId = service.withTemplate(templateId, () =>
      view(db).rowAdd('end')
    );
    await flush();
    expect(db.ds.cellValueGet(rowId, ids.type)).toBe('regular');
    expect(linkedPage(db, rowId)).toBeUndefined();
    expect(notify).toHaveBeenCalledOnce();
  });

  test('presets can be taken from a row', () => {
    const { db, service, templateId, ids } = setup();
    const row = db.rows[0];
    db.ds.cellValueChange(row, ids.type, 'social');
    const presets = service.presetsFromRow(db.ds, row);
    expect(presets).toEqual({ [ids.type]: 'social' });
    service.setPresets(db.ds, templateId, presets);
    expect(service.template(db.model, templateId)?.presets).toEqual(presets);
  });

  test('templates can be renamed, reordered, defaulted and removed', () => {
    const { db, service, templateId } = setup();
    const second = service.add(db.model, 'template');
    service.update(db.model, second, { name: 'Social' });
    service.move(db.model, second, -1);
    expect(service.list(db.model).templates.map(t => t.id)).toEqual([
      second,
      templateId,
    ]);
    service.setDefault(db.model, second);
    service.remove(db.model, second);
    expect(service.list(db.model)).toMatchObject({
      templates: [{ id: templateId }],
      defaultId: null,
    });
    expect(service.label(service.list(db.model).templates[0])).toBe(
      'Regular Meeting'
    );
  });

  test('a starter bar pick copies the body into the existing page and sets presets', async () => {
    const { workspace, db, service, templateId, ids } = setup();
    const page = workspace.createDoc('row-page').getStore({ id: 'row-page' });
    page.load();
    page.addBlock('affine:page', { title: new Text('Old meeting') });
    workspace.meta.setDocMeta('row-page', { title: 'Old meeting' });
    await service.applyToPage(db.ds, db.rows[0], templateId, 'row-page');
    expect(db.ds.cellValueGet(db.rows[0], ids.type)).toBe('regular');
    const paragraph = page.getModelsByFlavour('affine:paragraph')[0];
    expect(paragraph?.text?.toString()).toBe(
      'Meeting on December 2, 2026 by Ada for Old meeting'
    );
    expect((page.root!.props as { title: Text }).title.toString()).toBe(
      'Old meeting'
    );
  });
});

describe('stock behaviour', () => {
  test('without the hook a row is blank and rowTemplates stays as it was', () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', []);
    const service = new RowTemplateService({
      duplicate: async () => '',
      currentUser: () => null,
      templateDocs: () => [],
      createTemplateDoc: () => '',
      openDoc: () => {},
      docTitle: () => undefined,
      notify: () => {},
    });
    const type = db.ds.propertyAdd('end', { type: 'number', name: 'N' })!;
    const id = service.add(db.model, 'template');
    service.setPresets(db.ds, id, { [type]: 7 });
    service.setDefault(db.model, id);
    const yBlock = db.model.store.doc.yBlocks.get(db.model.id)!;
    const stored = JSON.stringify(
      (yBlock.get('prop:rowTemplates') as Y.Map<unknown>).toJSON()
    );

    const rowId = db.ds.viewManager
      .viewGet(db.ds.viewManager.viewAdd('table'))!
      .rowAdd('end');

    expect(db.ds.cellValueGet(rowId, type)).toBeNull();
    expect(
      JSON.stringify(
        (yBlock.get('prop:rowTemplates') as Y.Map<unknown>).toJSON()
      )
    ).toBe(stored);
  });
});
