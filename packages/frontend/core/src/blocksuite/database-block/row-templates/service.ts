import type {
  DatabaseBlockDataSource,
  DataSource,
  RowCreateHook,
} from '@blocksuite/affine/blocks/database';
import type {
  DatabaseBlockModel,
  DatabaseRowTemplate,
  DatabaseRowTemplates,
} from '@blocksuite/affine/model';
import { REFERENCE_NODE } from '@blocksuite/affine/shared/consts';
import { nanoid, type Store, type Text } from '@blocksuite/affine/store';

import {
  resolvePreset,
  substitute,
  substituteInText,
  type TemplateVars,
} from './variables';

/** What the service needs from the app; tests pass their own. */
export type RowTemplateDeps = {
  /** Copies a template doc's body into `targetDocId`, or a new doc. */
  duplicate: (templateDocId: string, targetDocId?: string) => Promise<string>;
  currentUser: () => { id: string; name: string } | null;
  /** The workspace's template docs, for "Add template...". */
  templateDocs: () => { id: string; title: string }[];
  /** Creates a new template doc and returns its id. */
  createTemplateDoc: () => string;
  openDoc: (docId: string) => void;
  docTitle: (docId: string) => string | undefined;
  notify: (message: string) => void;
  now?: () => number;
};

/** Column types a template cannot preset: their values are computed. */
export const NOT_PRESETTABLE = new Set([
  'title',
  'created-time',
  'created-by',
  'x-rollup',
  'x-formula',
  'x-relation-mirror',
]);

const EMPTY: DatabaseRowTemplates = { templates: [], defaultId: null };

/** Plain copies, detached from the reactive store proxies. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const rowModel = (dataSource: DatabaseBlockDataSource, rowId: string) =>
  dataSource.model.children.find(child => child.id === rowId);

function setText(text: Text, value: string) {
  if (text.length) text.delete(0, text.length);
  if (value) text.insert(value, 0);
}

const isEmptyValue = (value: unknown) =>
  value == null ||
  value === '' ||
  value === false ||
  (Array.isArray(value) && value.length === 0);

/**
 * Row templates of database blocks: the list on the block's `rowTemplates`
 * prop, applying a template to a row (presets, title, a page copied from the
 * template doc), and the scope that picks the template for the next row.
 */
export class RowTemplateService implements RowCreateHook {
  constructor(readonly deps: RowTemplateDeps) {}

  /** `undefined`: the default template; `null`: blank; else a template id. */
  private pending: string | null | undefined = undefined;

  list(model: DatabaseBlockModel): DatabaseRowTemplates {
    const value = model.props.rowTemplates$.value;
    return value
      ? { templates: value.templates ?? [], defaultId: value.defaultId ?? null }
      : EMPTY;
  }

  template(model: DatabaseBlockModel, id: string) {
    return this.list(model).templates.find(template => template.id === id);
  }

  label(template: DatabaseRowTemplate): string {
    return template.name || this.deps.docTitle(template.docId) || 'Untitled';
  }

  private write(
    model: DatabaseBlockModel,
    update: (current: DatabaseRowTemplates) => DatabaseRowTemplates
  ) {
    const next = update(plain(this.list(model)));
    model.store.transact(() => {
      model.props.rowTemplates = next;
    });
  }

  add(model: DatabaseBlockModel, docId: string): string {
    const id = nanoid();
    this.write(model, current => ({
      ...current,
      templates: [...current.templates, { id, docId, presets: {} }],
    }));
    return id;
  }

  update(
    model: DatabaseBlockModel,
    id: string,
    patch: Partial<Omit<DatabaseRowTemplate, 'id'>>
  ) {
    this.write(model, current => ({
      ...current,
      templates: current.templates.map(template =>
        template.id === id ? { ...template, ...patch } : template
      ),
    }));
  }

  remove(model: DatabaseBlockModel, id: string) {
    this.write(model, current => ({
      templates: current.templates.filter(template => template.id !== id),
      defaultId: current.defaultId === id ? null : current.defaultId,
    }));
  }

  move(model: DatabaseBlockModel, id: string, by: -1 | 1) {
    this.write(model, current => {
      const templates = [...current.templates];
      const from = templates.findIndex(template => template.id === id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= templates.length) return current;
      const [moved] = templates.splice(from, 1);
      templates.splice(to, 0, moved);
      return { ...current, templates };
    });
  }

  setDefault(model: DatabaseBlockModel, id: string | null) {
    this.write(model, current => ({ ...current, defaultId: id }));
  }

  /**
   * Sets a template's presets. Rejects columns whose values are computed or
   * that do not exist.
   */
  setPresets(
    dataSource: DatabaseBlockDataSource,
    id: string,
    presets: Record<string, unknown>
  ) {
    for (const propertyId of Object.keys(presets)) {
      const type = dataSource.propertyTypeGet(propertyId);
      if (!type || NOT_PRESETTABLE.has(type)) {
        throw new Error(
          `A template cannot preset "${dataSource.propertyNameGet(propertyId) || propertyId}"`
        );
      }
    }
    this.update(dataSource.model, id, { presets: plain(presets) });
  }

  /** The non empty, presettable values of a row, as presets. */
  presetsFromRow(
    dataSource: DatabaseBlockDataSource,
    rowId: string
  ): Record<string, unknown> {
    const presets: Record<string, unknown> = {};
    for (const propertyId of dataSource.properties$.value) {
      const type = dataSource.propertyTypeGet(propertyId);
      if (!type || NOT_PRESETTABLE.has(type)) continue;
      const value = dataSource.cellValueGet(rowId, propertyId);
      if (!isEmptyValue(value)) {
        presets[propertyId] = plain(value);
      }
    }
    return presets;
  }

  /** Runs `add` so the row it creates uses `templateId` (null: blank). */
  withTemplate<T>(templateId: string | null, add: () => T): T {
    const previous = this.pending;
    this.pending = templateId;
    try {
      return add();
    } finally {
      this.pending = previous;
    }
  }

  afterRowAdd(dataSource: DataSource, rowId: string): void {
    const database = dataSource as DatabaseBlockDataSource;
    if (!database.model) return;
    const templateId =
      this.pending === undefined
        ? this.list(database.model).defaultId
        : this.pending;
    if (!templateId) return;
    this.apply(database, rowId, templateId).catch(error => {
      console.error('Failed to apply row template', error);
    });
  }

  private vars(title: string): TemplateVars {
    return {
      now: this.deps.now?.() ?? Date.now(),
      creator: this.deps.currentUser(),
      title,
    };
  }

  private writePresets(
    dataSource: DatabaseBlockDataSource,
    rowId: string,
    template: DatabaseRowTemplate,
    vars: TemplateVars
  ) {
    for (const [propertyId, preset] of Object.entries(template.presets ?? {})) {
      const type = dataSource.propertyTypeGet(propertyId);
      if (!type || NOT_PRESETTABLE.has(type)) continue;
      const value = resolvePreset(preset, vars);
      if (value !== undefined) {
        dataSource.cellValueChange(rowId, propertyId, plain(value));
      }
    }
  }

  /**
   * Applies a template to a new row: presets and title now, then a page
   * copied from the template doc, which the row title then links to.
   * Resolves to the page id, or undefined when the body was not copied.
   * With `keepTitle`, an existing row keeps its title (center peek).
   */
  async apply(
    dataSource: DatabaseBlockDataSource,
    rowId: string,
    templateId: string,
    options: { keepTitle?: boolean } = {}
  ): Promise<string | undefined> {
    const template = this.template(dataSource.model, templateId);
    const row = rowModel(dataSource, rowId);
    if (!template || !row?.text) return;
    const name = this.label(template);
    const existingTitle = row.text.toString();
    const title =
      options.keepTitle && existingTitle
        ? existingTitle
        : substitute(template.title ?? name, this.vars(name));
    const vars = this.vars(title);
    dataSource.doc.transact(() => {
      this.writePresets(dataSource, rowId, template, vars);
      if (row.text) setText(row.text, title);
    });

    let docId: string;
    try {
      docId = await this.copyBody(
        dataSource.doc.workspace,
        template,
        title,
        vars
      );
    } catch (error) {
      console.error(error);
      this.deps.notify(
        `The template "${name}" body was not copied; the row keeps its properties.`
      );
      return;
    }
    const text = rowModel(dataSource, rowId)?.text;
    if (text) {
      dataSource.doc.transact(() => {
        if (text.length) text.delete(0, text.length);
        text.insert(REFERENCE_NODE, 0, {
          reference: { type: 'LinkedPage', pageId: docId },
        } as never);
      });
    }
    return docId;
  }

  /**
   * Applies a template to a row whose page exists and is empty (starter
   * bar): presets on the row, the template body into the page.
   */
  async applyToPage(
    dataSource: DatabaseBlockDataSource,
    rowId: string,
    templateId: string,
    docId: string
  ): Promise<void> {
    const template = this.template(dataSource.model, templateId);
    if (!template) return;
    const title = this.deps.docTitle(docId) ?? '';
    const vars = this.vars(title);
    dataSource.doc.transact(() => {
      this.writePresets(dataSource, rowId, template, vars);
    });
    await this.copyBody(dataSource.doc.workspace, template, title, vars, docId);
  }

  private async copyBody(
    workspace: Store['workspace'],
    template: DatabaseRowTemplate,
    title: string,
    vars: TemplateVars,
    targetDocId?: string
  ): Promise<string> {
    if (!this.deps.templateDocs().some(doc => doc.id === template.docId)) {
      throw new Error(`Template doc ${template.docId} is missing or trashed`);
    }
    const docId = await this.deps.duplicate(template.docId, targetDocId);
    return (
      docId && this.finishPage(workspace, docId, title, vars, !targetDocId)
    );
  }

  /** Sets the copied page's title and substitutes body variables. */
  private finishPage(
    workspace: Store['workspace'],
    docId: string,
    title: string,
    vars: TemplateVars,
    setTitle: boolean
  ): string {
    const doc = workspace.getDoc(docId);
    if (!doc) return docId;
    if (!doc.ready) doc.load();
    const store = doc.getStore({ id: docId });
    store.transact(() => {
      for (const model of store.getAllModels()) {
        if (model.flavour === 'affine:page') {
          const pageTitle = (model.props as { title?: Text }).title;
          if (pageTitle) {
            if (setTitle) setText(pageTitle, title);
            else substituteInText(pageTitle, vars);
          }
          continue;
        }
        if (model.text) substituteInText(model.text, vars);
      }
    });
    if (setTitle) {
      workspace.meta.setDocMeta(docId, { title });
    }
    return docId;
  }
}
