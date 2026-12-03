import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { cssVarV2 } from '@toeverything/theme/v2';

import { trackDocMetas } from './resolve';

export const UNTITLED = 'Untitled';

type Reference = { pageId?: string; title?: string };

type Delta = { insert?: unknown; attributes?: { reference?: Reference } };

/**
 * Rich text as read text: linked doc references become the linked doc's
 * current title (or the alias the reference carries). Reactive on doc metas.
 */
export function referenceText(
  deltas: readonly Delta[],
  workspace: DatabaseBlockModel['store']['workspace']
): string {
  let text = '';
  for (const delta of deltas) {
    const reference = delta.attributes?.reference;
    if (reference?.pageId) {
      if (reference.title) {
        text += reference.title;
      } else {
        trackDocMetas(workspace);
        text += workspace.meta.getDocMeta(reference.pageId)?.title || UNTITLED;
      }
    } else if (typeof delta.insert === 'string') {
      text += delta.insert;
    }
  }
  return text;
}

/** A row title's deltas; reactive on the row text. */
export function rowTitleDeltas(
  model: DatabaseBlockModel,
  rowId: string
): Delta[] {
  const row = model.children[model.childMap.value.get(rowId) ?? -1];
  return (row?.text?.deltas$.value ?? []) as Delta[];
}

/**
 * A row's title as shown in a relation chip: its text, with linked doc
 * references read as the linked doc's title. Reactive on the row text and
 * on doc metas.
 */
export function rowTitle(model: DatabaseBlockModel, rowId: string): string {
  return (
    referenceText(rowTitleDeltas(model, rowId), model.store.workspace).trim() ||
    UNTITLED
  );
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
