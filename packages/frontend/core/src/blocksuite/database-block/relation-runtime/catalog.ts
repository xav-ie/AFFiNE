import { DocsSearchService } from '@affine/core/modules/docs-search';
import { createIdentifier } from '@blocksuite/affine/global/di';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import type { Store } from '@blocksuite/affine/store';
import { type ReadonlySignal, signal } from '@preact/signals-core';
import type { FrameworkProvider } from '@toeverything/infra';

export type DatabaseEntry = {
  docId: string;
  databaseId: string;
  title: string;
};

/** Lists the databases a relation can target. */
export interface DatabaseCatalog {
  readonly databases$: ReadonlySignal<DatabaseEntry[]>;
}

export const DatabaseCatalogIdentifier = createIdentifier<DatabaseCatalog>(
  'x-relation-database-catalog'
);

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

/**
 * Every database block in the workspace, as the indexer sees it. Subscribes
 * on creation so the list is ready by the time a menu reads it.
 */
export function createDatabaseCatalog(
  framework: FrameworkProvider
): DatabaseCatalog {
  const databases$ = signal<DatabaseEntry[]>([]);
  framework
    .get(DocsSearchService)
    .indexer.search$(
      'block',
      { type: 'match', field: 'flavour', match: 'affine:database' },
      {
        fields: ['docId', 'blockId', 'content'],
        pagination: { limit: 1000 },
      }
    )
    .subscribe(({ nodes }) => {
      databases$.value = nodes.map(node => ({
        docId: first(node.fields.docId),
        databaseId: first(node.fields.blockId),
        title: first(node.fields.content),
      }));
    });
  return { databases$ };
}

/** The databases of one store, for when no catalog is registered. */
export function storeDatabases(store: Store): DatabaseEntry[] {
  return (
    store.getModelsByFlavour('affine:database') as DatabaseBlockModel[]
  ).map(model => ({
    docId: store.doc.id,
    databaseId: model.id,
    title: model.props.title.toString(),
  }));
}
