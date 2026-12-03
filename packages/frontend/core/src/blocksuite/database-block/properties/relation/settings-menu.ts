import {
  DatabaseBlockDataSource,
  EditorHostKey,
  type Property,
} from '@blocksuite/affine/blocks/database';
import {
  menu,
  type MenuConfig,
} from '@blocksuite/affine/components/context-menu';
import { untracked } from '@preact/signals-core';
import { html } from 'lit';

import {
  DatabaseCatalogIdentifier,
  type DatabaseEntry,
  storeDatabases,
} from '../../relation-runtime/catalog';
import { settingsSubMenu, settingsToggle } from '../menu-items';
import { type RelationData, relationData, resolveTarget } from './define';
import { mirrorData } from './mirror-define';
import { UNTITLED } from './titles';

const dataOf = (dataSource: DatabaseBlockDataSource, propertyId: string) =>
  relationData(dataSource.propertyDataGet(propertyId));

/** Whether the target column `mirrorId` is the mirror of this relation. */
function isOwnMirror(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  target: DatabaseBlockDataSource,
  mirrorId: string
): boolean {
  if (target.propertyTypeGet(mirrorId) !== 'x-relation-mirror') {
    return false;
  }
  const { source } = mirrorData(target.propertyDataGet(mirrorId));
  return (
    source?.docId === dataSource.doc.doc.id &&
    source.databaseId === dataSource.model.id &&
    source.propertyId === propertyId
  );
}

/**
 * Deletes the mirror column this relation created on its target and forgets
 * it. Does nothing while the target is still loading.
 */
export function removeFromTarget(
  dataSource: DatabaseBlockDataSource,
  propertyId: string
): void {
  const data = dataOf(dataSource, propertyId);
  if (!data.mirrorPropertyId) {
    return;
  }
  const target = resolveTarget(dataSource, data);
  if (target?.status === 'loading') {
    return;
  }
  if (
    target?.status === 'ready' &&
    isOwnMirror(
      dataSource,
      propertyId,
      target.dataSource,
      data.mirrorPropertyId
    )
  ) {
    target.dataSource.propertyDelete(data.mirrorPropertyId);
  }
  dataSource.propertyDataSet(propertyId, { ...data, mirrorPropertyId: null });
}

/** Adds a mirror column for this relation on its target database. */
export function showOnTarget(
  dataSource: DatabaseBlockDataSource,
  propertyId: string
): void {
  const data = dataOf(dataSource, propertyId);
  const target = resolveTarget(dataSource, data);
  if (target?.status !== 'ready' || data.mirrorPropertyId) {
    return;
  }
  const mirrorId = target.dataSource.propertyAdd('end', {
    type: 'x-relation-mirror',
    name: dataSource.model.props.title.toString() || 'Related',
  });
  if (!mirrorId) {
    return;
  }
  target.dataSource.propertyDataSet(mirrorId, {
    source: {
      docId: dataSource.doc.doc.id,
      databaseId: dataSource.model.id,
      propertyId,
    },
  });
  dataSource.propertyDataSet(propertyId, {
    ...data,
    mirrorPropertyId: mirrorId,
  });
}

/** Points the relation at another database, removing its old mirror first. */
export function retarget(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  target: RelationData['target']
): void {
  const data = dataOf(dataSource, propertyId);
  if (
    data.target?.docId === target?.docId &&
    data.target?.databaseId === target?.databaseId
  ) {
    return;
  }
  removeFromTarget(dataSource, propertyId);
  dataSource.propertyDataSet(propertyId, {
    ...dataOf(dataSource, propertyId),
    target,
    mirrorPropertyId: null,
  });
}

export function setLimit(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  limit: RelationData['limit']
): void {
  dataSource.propertyDataSet(propertyId, {
    ...dataOf(dataSource, propertyId),
    limit,
  });
}

/**
 * Forgets a mirror pointer that no longer names this relation's mirror, such
 * as the one a duplicated column inherits from its original.
 */
export function clearStaleMirror(
  dataSource: DatabaseBlockDataSource,
  propertyId: string
): void {
  const data = dataOf(dataSource, propertyId);
  if (!data.mirrorPropertyId) {
    return;
  }
  const target = resolveTarget(dataSource, data);
  if (target?.status === 'loading') {
    return;
  }
  if (
    target?.status === 'ready' &&
    isOwnMirror(
      dataSource,
      propertyId,
      target.dataSource,
      data.mirrorPropertyId
    )
  ) {
    return;
  }
  dataSource.propertyDataSet(propertyId, { ...data, mirrorPropertyId: null });
}

function candidates(dataSource: DatabaseBlockDataSource): DatabaseEntry[] {
  const catalog = dataSource
    .serviceGet(EditorHostKey)
    ?.std.getOptional(DatabaseCatalogIdentifier);
  const workspace = dataSource.doc.workspace;
  return (
    catalog ? catalog.databases$.value : storeDatabases(dataSource.doc)
  ).filter(entry => !workspace.meta.getDocMeta(entry.docId)?.trash);
}

function databaseLabel(
  dataSource: DatabaseBlockDataSource,
  entry: { docId: string; databaseId: string; title?: string }
): string {
  if (
    entry.docId === dataSource.doc.doc.id &&
    entry.databaseId === dataSource.model.id
  ) {
    return 'This database';
  }
  const docTitle =
    dataSource.doc.workspace.meta.getDocMeta(entry.docId)?.title || UNTITLED;
  return `${docTitle} / ${entry.title || 'Untitled database'}`;
}

/**
 * Reads the column data and database list without tracking them: the column
 * menu calls this while rendering, and a re-render between mousedown and
 * click replaces the button under the pointer and drops the click.
 */
export const relationMenu = (property: Property): MenuConfig[] => {
  const dataSource = property.view.manager.dataSource;
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return [];
  }
  const propertyId = property.id;
  queueMicrotask(() => clearStaleMirror(dataSource, propertyId));
  const { data, target, databases } = untracked(() => {
    const data = relationData(property.data$.value);
    return {
      data,
      target: resolveTarget(dataSource, data),
      databases: candidates(dataSource).map(entry => ({
        ...entry,
        label: databaseLabel(dataSource, entry),
      })),
    };
  });
  const current = data.target;
  const targetLabel = current
    ? (databases.find(
        entry =>
          entry.docId === current.docId &&
          entry.databaseId === current.databaseId
      )?.label ??
      databaseLabel(dataSource, {
        ...current,
        title:
          target?.status === 'ready'
            ? target.model.props.title.toString()
            : undefined,
      }))
    : 'None';
  const items: MenuConfig[] = [
    settingsSubMenu({
      name: 'Related to',
      postfix: html`<div
        style="color: var(--affine-text-secondary-color);font-size: 14px;"
      >
        ${targetLabel}
      </div>`,
      options: {
        title: { text: 'Related database' },
        items: databases.map(entry =>
          menu.action({
            name: entry.label,
            isSelected:
              data.target?.docId === entry.docId &&
              data.target?.databaseId === entry.databaseId,
            select: () => {
              retarget(dataSource, propertyId, {
                docId: entry.docId,
                databaseId: entry.databaseId,
              });
            },
          })
        ),
      },
    }),
  ];
  if (target?.status === 'ready') {
    items.push(
      settingsToggle({
        name: 'Show on target',
        read: () => dataOf(dataSource, propertyId).mirrorPropertyId != null,
        write: on => {
          if (on) {
            showOnTarget(dataSource, propertyId);
          } else {
            removeFromTarget(dataSource, propertyId);
          }
        },
      })
    );
  }
  if (data.mirrorPropertyId != null) {
    items.push(
      menu.action({
        name: 'Remove from target',
        select: () => {
          removeFromTarget(dataSource, propertyId);
        },
      })
    );
  }
  items.push(
    settingsToggle({
      name: 'Limit to one row',
      read: () => dataOf(dataSource, propertyId).limit === 'one',
      write: on => {
        setLimit(dataSource, propertyId, on ? 'one' : 'many');
      },
    })
  );
  return items;
};
