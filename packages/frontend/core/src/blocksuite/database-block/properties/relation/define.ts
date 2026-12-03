import {
  DatabaseBlockDataSource,
  type DataSource,
  propertyType,
  t,
} from '@blocksuite/affine/blocks/database';
import zod from 'zod';

import { type Resolved, resolveDatabase } from './resolve';
import { rowOptions, rowTitle } from './titles';

export const relationColumnType = propertyType('x-relation');

export const DatabaseRefSchema = zod.object({
  docId: zod.string(),
  databaseId: zod.string(),
});

export const RelationDataSchema = zod.object({
  target: DatabaseRefSchema.nullable(),
  mirrorPropertyId: zod.string().nullable(),
  limit: zod.enum(['many', 'one']),
});

export type RelationData = zod.TypeOf<typeof RelationDataSchema>;

export const defaultRelationData = (): RelationData => ({
  target: null,
  mirrorPropertyId: null,
  limit: 'many',
});

/** Column data as stored, or the defaults when it does not parse. */
export function relationData(data: unknown): RelationData {
  const result = RelationDataSchema.safeParse(data);
  return result.success ? result.data : defaultRelationData();
}

export const RelationIdsSchema = zod.array(zod.string());

export type RelationIds = zod.TypeOf<typeof RelationIdsSchema>;

/** The target database, or undefined when no target is set. */
export function resolveTarget(
  dataSource: DataSource | undefined,
  data: unknown
): Resolved | undefined {
  const { target } = relationData(data);
  if (!target || !(dataSource instanceof DatabaseBlockDataSource)) {
    return;
  }
  return resolveDatabase(dataSource, target);
}

/**
 * Stored ids that still name a row of the target, without duplicates. Empty
 * while the target is loading or missing.
 */
export function liveRelationIds(
  dataSource: DataSource | undefined,
  data: unknown,
  ids: readonly string[]
): RelationIds {
  const target = resolveTarget(dataSource, data);
  if (target?.status !== 'ready') {
    return [];
  }
  const rows = target.model.childMap.value;
  return [...new Set(ids)].filter(id => rows.has(id));
}

/**
 * The ids a relation cell may store: deduplicated, without rows the target no
 * longer has (when it is loaded), and only the last one under `limit: 'one'`.
 */
export function normalizeRelationIds(
  ids: readonly string[],
  data: RelationData,
  target: Resolved | undefined
): RelationIds {
  let result = [...new Set(ids)];
  if (target?.status === 'ready') {
    const rows = target.model.childMap.value;
    result = result.filter(id => rows.has(id));
  }
  return data.limit === 'one' ? result.slice(-1) : result;
}

export const relationPropertyModelConfig = relationColumnType.modelConfig({
  name: 'Relation',
  kanbanGroup: {
    enabled: true,
    mutable: true,
  },
  propertyData: {
    schema: RelationDataSchema,
    default: defaultRelationData,
  },
  rawValue: {
    schema: RelationIdsSchema,
    default: () => [],
    toString: ({ value, data, dataSource }) => {
      const target = resolveTarget(dataSource, data);
      if (target?.status !== 'ready') {
        return '';
      }
      return liveRelationIds(dataSource, data, value)
        .map(id => rowTitle(target.model, id))
        .join(', ');
    },
    fromString: ({ value, data, dataSource }) => {
      const target = resolveTarget(dataSource, data);
      if (target?.status !== 'ready') {
        return { value: [] };
      }
      const byTitle = new Map(
        rowOptions(target.model).map(option => [option.value, option.id])
      );
      const ids = value
        .split(',')
        .map(name => byTitle.get(name.trim()))
        .filter((id): id is string => id != null);
      return {
        value: normalizeRelationIds(ids, relationData(data), target),
      };
    },
    toJson: ({ value, data, dataSource }) =>
      liveRelationIds(dataSource, data, value),
    fromJson: ({ value }) => value,
    setValue: ({ data, newValue, setValue, dataSource }) => {
      setValue(
        normalizeRelationIds(
          newValue,
          relationData(data),
          resolveTarget(dataSource, data)
        )
      );
    },
  },
  jsonValue: {
    schema: RelationIdsSchema,
    type: ({ data, dataSource }) => {
      const target = resolveTarget(dataSource, data);
      return t.array.instance(
        t.tag.instance(
          target?.status === 'ready' ? rowOptions(target.model) : []
        )
      );
    },
    isEmpty: ({ value }) => value.length === 0,
  },
});
