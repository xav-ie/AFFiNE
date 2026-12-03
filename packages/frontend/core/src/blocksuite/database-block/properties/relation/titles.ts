import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { cssVarV2 } from '@toeverything/theme/v2';

import { trackDocMetas } from './resolve';

export const UNTITLED = 'Untitled';

type Reference = { pageId?: string; title?: string };

/**
 * A row's title as shown in a relation chip: its text, with linked doc
 * references replaced by the linked doc's current title (or the alias the
 * reference carries). Reactive on the row text and on doc metas.
 */
export function rowTitle(model: DatabaseBlockModel, rowId: string): string {
  const row = model.children[model.childMap.value.get(rowId) ?? -1];
  const deltas = (row?.text?.deltas$.value ?? []) as {
    insert?: unknown;
    attributes?: { reference?: Reference };
  }[];
  let title = '';
  for (const delta of deltas) {
    const reference = delta.attributes?.reference;
    if (reference?.pageId) {
      if (reference.title) {
        title += reference.title;
      } else {
        const workspace = model.store.workspace;
        trackDocMetas(workspace);
        title += workspace.meta.getDocMeta(reference.pageId)?.title || UNTITLED;
      }
    } else if (typeof delta.insert === 'string') {
      title += delta.insert;
    }
  }
  return title.trim() || UNTITLED;
}

export const RELATION_TAG_COLOR = cssVarV2('chip/label/grey');

/** The rows of a database as tag options, for filters and group-by. */
export function rowOptions(model: DatabaseBlockModel) {
  return model.children.map(row => ({
    id: row.id,
    value: rowTitle(model, row.id),
    color: RELATION_TAG_COLOR,
  }));
}
