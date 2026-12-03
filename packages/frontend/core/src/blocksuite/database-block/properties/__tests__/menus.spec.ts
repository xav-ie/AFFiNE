/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';

import {
  DatabaseBlockDataSource,
  type Property,
  type PropertyMetaConfig,
} from '@blocksuite/affine/blocks/database';
import {
  effects,
  popMenu,
  popupTargetFromElement,
} from '@blocksuite/affine/components/context-menu';
import { computed } from '@preact/signals-core';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';

import { formulaData, prepareExpression } from '../formula/define';
import { FormulaEditor, FormulaPreview } from '../formula/editor';
import { formulaMenu } from '../formula/settings-menu';
import { formulaPropertyConfig } from '../formula/view';
import { SETTINGS_POPUP_MIDDLEWARE } from '../menu-items';
import { relationData } from '../relation/define';
import { relationMenu } from '../relation/settings-menu';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from '../relation/view';
import { rollupPropertyConfig } from '../rollup/view';
import {
  addRelation,
  createDatabase,
  createWorkspace,
  type Database,
} from './fixture';

const presets: PropertyMetaConfig<string, any, any, any>[] = [
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
];

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

beforeAll(() => {
  // The shared test setup stubs customElements; menus need the real one.
  vi.unstubAllGlobals();
  if (!customElements.get('affine-menu')) {
    effects();
  }
  if (!customElements.get('x-formula-preview')) {
    customElements.define('x-formula-preview', FormulaPreview);
  }
  if (!customElements.get('x-formula-editor')) {
    customElements.define('x-formula-editor', FormulaEditor);
  }
});

beforeEach(() => {
  DatabaseBlockDataSource.externalProperties.value = presets;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0)
  );
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/** The column menu items of `id`, as the column header shows them. */
function property(db: Database, id: string): Property {
  return {
    id,
    data$: computed(() => db.ds.propertyDataGet(id)),
    view: { manager: { dataSource: db.ds } },
  } as unknown as Property;
}

async function openMenu(items: ReturnType<typeof formulaMenu>) {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  const { menu } = popMenu(popupTargetFromElement(anchor), {
    options: { items },
  });
  await (menu.menuElement as unknown as { updateComplete: Promise<unknown> })
    .updateComplete;
  await frame();
}

function click(name: string) {
  const button = Array.from(
    document.querySelectorAll<HTMLElement>('affine-menu-button')
  ).find(element => element.textContent?.trim().startsWith(name));
  if (!button) {
    throw new Error(
      `No menu item ${name} in ${document.body.innerHTML.slice(0, 400)}`
    );
  }
  button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

describe('column settings menus', () => {
  test('a formula saved while the menu is open survives "Show as percent"', async () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', ['A1']);
    const formula = db.ds.propertyAdd('end', { type: 'x-formula', name: 'F' })!;
    await openMenu(formulaMenu(property(db, formula)));

    // What the editor's Save does, after the menu opened.
    const saved = prepareExpression(db.ds, formula, '1 / 3');
    if (!saved.ok) throw new Error(saved.message);
    db.ds.propertyDataSet(formula, { expression: saved.expression });
    click('Show as percent');

    expect(formulaData(db.ds.propertyDataGet(formula))).toEqual({
      expression: '1 / 3',
      format: 'percent',
    });
  });

  test('the Formula item previews the saved formula without reopening', async () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', ['A1']);
    const formula = db.ds.propertyAdd('end', { type: 'x-formula', name: 'F' })!;
    await openMenu(formulaMenu(property(db, formula)));
    const item = document.querySelector('affine-menu-sub-menu')!;
    expect(item.textContent).toContain('Empty');
    db.ds.propertyDataSet(formula, { expression: '1 + 2' });
    await frame();
    await (
      item.querySelector('x-formula-preview') as HTMLElement & {
        updateComplete: Promise<unknown>;
      }
    ).updateComplete;
    expect(item.textContent).toContain('1 + 2');
  });

  test('relation toggles read the column data when clicked', async () => {
    const workspace = createWorkspace();
    const a = createDatabase(workspace, 'a', ['A1']);
    const b = createDatabase(workspace, 'b', ['B1']);
    const relation = addRelation(a, b);
    await openMenu(relationMenu(property(a, relation)));

    // Changed elsewhere after the menu opened.
    a.ds.propertyDataSet(relation, {
      ...relationData(a.ds.propertyDataGet(relation)),
      limit: 'one',
    });
    click('Limit to one row');
    expect(relationData(a.ds.propertyDataGet(relation)).limit).toBe('many');
  });

  test('saving in the formula editor closes its popup', async () => {
    const workspace = createWorkspace();
    const db = createDatabase(workspace, 'a', ['A1']);
    const formula = db.ds.propertyAdd('end', { type: 'x-formula', name: 'F' })!;
    await openMenu(formulaMenu(property(db, formula)));
    document
      .querySelector('affine-menu-sub-menu')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await frame();
    const editor = document.querySelector('x-formula-editor') as FormulaEditor;
    await editor.updateComplete;
    expect(document.querySelectorAll('affine-menu')).toHaveLength(2);
    const textarea = editor.querySelector('textarea')!;
    textarea.value = '1 + 1';
    textarea.dispatchEvent(new Event('input'));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true })
    );
    await frame();
    expect(formulaData(db.ds.propertyDataGet(formula)).expression).toBe(
      '1 + 1'
    );
    expect(document.querySelectorAll('affine-menu')).toHaveLength(1);
  });

  test('settings popups flip and shift to stay inside the viewport', () => {
    expect(
      SETTINGS_POPUP_MIDDLEWARE.map(middleware => middleware.name)
    ).toEqual(['offset', 'flip', 'shift']);
  });
});
