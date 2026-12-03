import {
  DatabaseBlockDataSource,
  type DataSource,
  propertyType,
  t,
  updateCell,
} from '@blocksuite/affine/blocks/database';
import zod from 'zod';

import { cachedCompute } from '../../relation-runtime/compute-cache';
import {
  normalizeRelationIds,
  type RelationData,
  relationData,
  RelationIdsSchema,
  resolveTarget,
} from './define';
import { mirrorIndex, type Resolved, resolveDatabase } from './resolve';
import { rowOptions, rowTitle } from './titles';

export const relationMirrorColumnType = propertyType('x-relation-mirror');

export const MirrorDataSchema = zod.object({
  source: zod
    .object({
      docId: zod.string(),
      databaseId: zod.string(),
      propertyId: zod.string(),
    })
    .nullable(),
});

export type MirrorData = zod.TypeOf<typeof MirrorDataSchema>;

export function mirrorData(data: unknown): MirrorData {
  const result = MirrorDataSchema.safeParse(data);
  return result.success ? result.data : { source: null };
}

export type MirrorState =
  | {
      status: 'ready';
      owner: Extract<Resolved, { status: 'ready' }>;
      ownerPropertyId: string;
      ownerData: RelationData;
    }
  | { status: 'loading' }
  | { status: 'removed' };

/**
 * The owner relation a mirror derives from. `removed` unless the owner column
 * still exists, is still an `x-relation`, and still targets the mirror's own
 * database.
 */
export function mirrorState(
  dataSource: DataSource | undefined,
  data: unknown
): MirrorState {
  const { source } = mirrorData(data);
  if (!source || !(dataSource instanceof DatabaseBlockDataSource)) {
    return { status: 'removed' };
  }
  const owner = resolveDatabase(dataSource, source);
  if (owner.status === 'loading') {
    return owner;
  }
  if (owner.status === 'missing') {
    return { status: 'removed' };
  }
  const column = owner.model.props.columns$.value.find(
    column => column.id === source.propertyId
  );
  if (column?.type !== 'x-relation') {
    return { status: 'removed' };
  }
  const ownerData = relationData(column.data);
  if (
    ownerData.target?.docId !== dataSource.doc.doc.id ||
    ownerData.target.databaseId !== dataSource.model.id
  ) {
    return { status: 'removed' };
  }
  return {
    status: 'ready',
    owner,
    ownerPropertyId: source.propertyId,
    ownerData,
  };
}

/** Owner rows whose relation cell contains `rowId`. */
export function mirrorIds(
  dataSource: DataSource | undefined,
  propertyId: string,
  rowId: string
): string[] {
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return [];
  }
  return cachedCompute(
    dataSource.model,
    `${propertyId}:${rowId}`,
    () => {
      const state = mirrorState(
        dataSource,
        dataSource.propertyDataGet(propertyId)
      );
      if (state.status !== 'ready') {
        return [];
      }
      return (
        mirrorIndex(state.owner.model, state.ownerPropertyId).get(rowId) ?? []
      );
    },
    () => []
  );
}

/**
 * Rewrites the owner relation cells so that exactly the owner rows in `next`
 * contain `rowId`, in one transaction on the owner store.
 */
export function writeMirror(
  dataSource: DataSource | undefined,
  data: unknown,
  rowId: string,
  next: readonly string[]
): void {
  const state = mirrorState(dataSource, data);
  if (state.status !== 'ready') {
    return;
  }
  const { owner, ownerPropertyId, ownerData } = state;
  const ownerTarget = resolveTarget(owner.dataSource, ownerData);
  const current = new Set(
    mirrorIndex(owner.model, ownerPropertyId).get(rowId) ?? []
  );
  const wanted = new Set(next);
  const rows = owner.model.childMap.value;
  owner.model.store.transact(() => {
    for (const sourceRowId of new Set([...current, ...wanted])) {
      if (current.has(sourceRowId) === wanted.has(sourceRowId)) {
        continue;
      }
      if (!rows.has(sourceRowId)) {
        continue;
      }
      const stored = owner.dataSource.cellValueGet(
        sourceRowId,
        ownerPropertyId
      ) as string[];
      const ids = wanted.has(sourceRowId)
        ? [...stored, rowId]
        : stored.filter(id => id !== rowId);
      updateCell(owner.model, sourceRowId, {
        columnId: ownerPropertyId,
        value: normalizeRelationIds(ids, ownerData, ownerTarget),
      });
    }
  });
}

/** The owner database of a ready mirror, for titles and tag options. */
function ownerModel(dataSource: DataSource | undefined, data: unknown) {
  const state = mirrorState(dataSource, data);
  return state.status === 'ready' ? state.owner.model : undefined;
}

export const relationMirrorPropertyModelConfig =
  relationMirrorColumnType.modelConfig({
    name: 'Relation mirror',
    hide: true,
    kanbanGroup: {
      enabled: true,
      mutable: true,
    },
    propertyData: {
      schema: MirrorDataSchema,
      default: () => ({ source: null }),
    },
    rawValue: {
      schema: RelationIdsSchema,
      default: () => [],
      compute: ({ rowId, propertyId, dataSource }) =>
        mirrorIds(dataSource, propertyId, rowId),
      toString: ({ value, data, dataSource }) => {
        const owner = ownerModel(dataSource, data);
        return owner ? value.map(id => rowTitle(owner, id)).join(', ') : '';
      },
      fromString: ({ value, data, dataSource }) => {
        const owner = ownerModel(dataSource, data);
        if (!owner) {
          return { value: [] };
        }
        const byTitle = new Map(
          rowOptions(owner).map(option => [option.value, option.id])
        );
        return {
          value: value
            .split(',')
            .map(name => byTitle.get(name.trim()))
            .filter((id): id is string => id != null),
        };
      },
      toJson: ({ value }) => value,
      fromJson: ({ value }) => value,
      setValue: ({ rowId, data, newValue, dataSource }) => {
        if (rowId) {
          writeMirror(dataSource, data, rowId, newValue);
        }
      },
    },
    jsonValue: {
      schema: RelationIdsSchema,
      type: ({ data, dataSource }) => {
        const owner = ownerModel(dataSource, data);
        return t.array.instance(t.tag.instance(owner ? rowOptions(owner) : []));
      },
      isEmpty: ({ value }) => value.length === 0,
    },
  });
