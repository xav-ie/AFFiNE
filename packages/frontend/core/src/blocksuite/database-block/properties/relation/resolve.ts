import {
  DatabaseBlockDataSource,
  EditorHostKey,
} from '@blocksuite/affine/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import type { Doc, Store, Workspace } from '@blocksuite/affine/store';
import {
  computed,
  type ReadonlySignal,
  signal,
  untracked,
} from '@preact/signals-core';

import {
  type RelationDocLoader,
  RelationDocLoaderIdentifier,
} from '../../relation-runtime/loader';

export type DatabaseRef = { docId: string; databaseId: string };

export type MissingReason = 'doc-deleted' | 'doc-trashed' | 'block-missing';

export type Resolved =
  | {
      status: 'ready';
      model: DatabaseBlockModel;
      dataSource: DatabaseBlockDataSource;
    }
  | { status: 'loading' }
  | { status: 'missing'; reason: MissingReason };

/** Without a loader, a block still absent this long after load is missing. */
export const FALLBACK_LOAD_TIMEOUT = 10_000;

const metaVersions = new WeakMap<Workspace, ReadonlySignal<number>>();

/** Read inside a computed to re-run it when any doc meta changes. */
export function trackDocMetas(workspace: Workspace): void {
  let version = metaVersions.get(workspace);
  if (!version) {
    const value = signal(0);
    const bump = () => {
      value.value++;
    };
    workspace.meta.docMetaAdded.subscribe(bump);
    workspace.meta.docMetaRemoved.subscribe(bump);
    workspace.meta.docMetaUpdated.subscribe(bump);
    metaVersions.set(workspace, value);
    version = value;
  }
  void version.value;
}

const loadDeadlines = new WeakMap<Doc, ReadonlySignal<boolean>>();

/**
 * Starts loading `doc` once, outside the calling computed, and returns a
 * signal that turns true when the fallback timeout has passed.
 */
function ensureLoading(
  doc: Doc,
  loader: RelationDocLoader | null
): ReadonlySignal<boolean> {
  let passed = loadDeadlines.get(doc);
  if (!passed) {
    const value = signal(false);
    setTimeout(() => {
      value.value = true;
    }, FALLBACK_LOAD_TIMEOUT);
    if (!doc.ready) {
      queueMicrotask(() => doc.load());
    }
    loader?.prioritize(doc.id);
    loadDeadlines.set(doc, value);
    passed = value;
  }
  return passed;
}

export function relationDocLoader(
  dataSource: DatabaseBlockDataSource
): RelationDocLoader | null {
  return (
    dataSource
      .serviceGet(EditorHostKey)
      ?.std.getOptional(RelationDocLoaderIdentifier) ?? null
  );
}

const dataSources = new WeakMap<DatabaseBlockModel, DatabaseBlockDataSource>();

/**
 * One data source per target model, shared by every relation that reads it.
 * It inherits the editor host of the data source that first asked for it, so
 * relations read through it still find the loader.
 */
export function dataSourceFor(
  model: DatabaseBlockModel,
  from: DatabaseBlockDataSource
): DatabaseBlockDataSource {
  if (from.model === model) {
    return from;
  }
  let dataSource = dataSources.get(model);
  if (!dataSource) {
    const host = from.serviceGet(EditorHostKey);
    dataSource = new DatabaseBlockDataSource(model, created => {
      if (host) {
        created.serviceSet(EditorHostKey, host);
      }
    });
    dataSources.set(model, dataSource);
  }
  return dataSource;
}

function ready(
  block: { flavour: string; model: unknown } | undefined,
  from: DatabaseBlockDataSource
): Resolved | undefined {
  if (block?.flavour !== 'affine:database') {
    return;
  }
  const model = block.model as DatabaseBlockModel;
  return { status: 'ready', model, dataSource: dataSourceFor(model, from) };
}

/**
 * Finds a database block by doc and block id, loading its doc if needed.
 * Reactive: inside a computed it re-runs when the doc loads, the block
 * appears or disappears, or the doc is trashed or deleted.
 */
export function resolveDatabase(
  from: DatabaseBlockDataSource,
  ref: DatabaseRef
): Resolved {
  const fromStore = from.doc;
  if (ref.docId === fromStore.doc.id) {
    return (
      ready(fromStore.getBlock$(ref.databaseId), from) ?? {
        status: 'missing',
        reason: 'block-missing',
      }
    );
  }

  const workspace = fromStore.workspace;
  trackDocMetas(workspace);
  const doc = workspace.getDoc(ref.docId);
  if (!doc) {
    return { status: 'missing', reason: 'doc-deleted' };
  }
  if (doc.meta?.trash) {
    return { status: 'missing', reason: 'doc-trashed' };
  }

  const loader = relationDocLoader(from);
  const { store, deadline } = untracked(() => ({
    // The app's editor store for a doc has the doc's id. Sharing it matters:
    // a store does not apply local writes made through another store on the
    // same Y.Doc, so a second store would miss edits made in an open editor.
    store: doc.getStore({ id: doc.id }) as Store,
    deadline: ensureLoading(doc, loader),
  }));
  const found = ready(store.getBlock$(ref.databaseId), from);
  if (found) {
    return found;
  }
  const settled = loader
    ? untracked(() => loader.settled$(doc.id)).value
    : deadline.value;
  return settled
    ? { status: 'missing', reason: 'block-missing' }
    : { status: 'loading' };
}

const mirrorIndexes = new WeakMap<
  DatabaseBlockModel,
  Map<string, ReadonlySignal<Map<string, string[]>>>
>();

/**
 * Target row id to the owner rows whose `propertyId` relation cell contains
 * it, in owner row order. One computed per owner column, so every mirror cell
 * is a lookup that re-runs only when the owner changes.
 */
export function mirrorIndex(
  owner: DatabaseBlockModel,
  propertyId: string
): Map<string, string[]> {
  let byProperty = mirrorIndexes.get(owner);
  if (!byProperty) {
    byProperty = new Map();
    mirrorIndexes.set(owner, byProperty);
  }
  let index = byProperty.get(propertyId);
  if (!index) {
    index = computed(() => {
      const cells = owner.props.cells$.value;
      const result = new Map<string, string[]>();
      for (const row of owner.children) {
        const ids = cells[row.id]?.[propertyId]?.value;
        if (!Array.isArray(ids)) {
          continue;
        }
        for (const id of new Set(ids)) {
          if (typeof id !== 'string') {
            continue;
          }
          const sources = result.get(id);
          if (sources) {
            sources.push(row.id);
          } else {
            result.set(id, [row.id]);
          }
        }
      }
      return result;
    });
    byProperty.set(propertyId, index);
  }
  return index.value;
}
