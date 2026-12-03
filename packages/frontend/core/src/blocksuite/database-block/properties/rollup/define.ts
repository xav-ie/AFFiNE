import {
  DatabaseBlockDataSource,
  type DataSource,
  propertyType,
  type SelectTag,
  t,
  type TypeInstance,
} from '@blocksuite/affine/blocks/database';
import dayjs from 'dayjs';
import zod from 'zod';

import { cachedCompute } from '../../relation-runtime/compute-cache';
import { liveRelationIds, resolveTarget } from '../relation/define';
import { mirrorIds, mirrorState } from '../relation/mirror-define';
import type { Resolved } from '../relation/resolve';
import { rowTitle } from '../relation/titles';
import {
  aggregate,
  type AggregateResult,
  ROLLUP_FNS,
  type RollupFn,
  rollupFunctions,
  type RowValue,
} from './aggregate';

export const rollupColumnType = propertyType('x-rollup');

export const RollupDataSchema = zod.object({
  relationPropertyId: zod.string().nullable(),
  targetPropertyId: zod.string().nullable(),
  fn: zod.enum(ROLLUP_FNS as [RollupFn, ...RollupFn[]]),
});

export type RollupData = zod.TypeOf<typeof RollupDataSchema>;

export const defaultRollupData = (): RollupData => ({
  relationPropertyId: null,
  targetPropertyId: null,
  fn: 'show_original',
});

export function rollupData(data: unknown): RollupData {
  const result = RollupDataSchema.safeParse(data);
  return result.success ? result.data : defaultRollupData();
}

export const CYCLE_MESSAGE = 'Circular reference';

/** A rollup cell: the aggregate, or why there is none. */
export type RollupValue =
  | AggregateResult
  | { type: 'error'; message: string }
  | { type: 'loading' };

const RollupValueSchema = zod.union([
  zod.object({ type: zod.literal('number'), value: zod.number().nullable() }),
  zod.object({ type: zod.literal('date'), value: zod.number().nullable() }),
  zod.object({ type: zod.literal('list'), value: zod.array(zod.string()) }),
  zod.object({ type: zod.literal('error'), message: zod.string() }),
  zod.object({ type: zod.literal('loading') }),
]);

const RollupJsonSchema = zod.union([
  zod.number(),
  zod.array(zod.string()),
  zod.null(),
]);

type ReadyDatabase = Extract<Resolved, { status: 'ready' }>;

type Related =
  | { status: 'ready'; target: ReadyDatabase; rowIds: string[] }
  | { status: 'loading' }
  | { status: 'missing' };

/** The database a relation or mirror column points at. */
export function relationTarget(
  dataSource: DatabaseBlockDataSource,
  relationPropertyId: string
): Resolved | undefined {
  const type = dataSource.propertyTypeGet(relationPropertyId);
  const data = dataSource.propertyDataGet(relationPropertyId);
  if (type === 'x-relation') {
    return resolveTarget(dataSource, data);
  }
  if (type === 'x-relation-mirror') {
    const state = mirrorState(dataSource, data);
    if (state.status === 'ready') {
      return state.owner;
    }
    return state.status === 'loading'
      ? state
      : { status: 'missing', reason: 'block-missing' };
  }
  return;
}

export function relatedRows(
  dataSource: DatabaseBlockDataSource,
  relationPropertyId: string,
  rowId: string
): Related {
  const target = relationTarget(dataSource, relationPropertyId);
  if (!target || target.status === 'missing') {
    return { status: 'missing' };
  }
  if (target.status === 'loading') {
    return target;
  }
  const rowIds =
    dataSource.propertyTypeGet(relationPropertyId) === 'x-relation'
      ? liveRelationIds(
          dataSource,
          dataSource.propertyDataGet(relationPropertyId),
          (dataSource.cellValueGet(rowId, relationPropertyId) ?? []) as string[]
        )
      : mirrorIds(dataSource, relationPropertyId, rowId);
  return { status: 'ready', target, rowIds };
}

/** Labels of a list value, through the tag options of its type if any. */
function listLabels(type: TypeInstance | undefined, ids: string[]): string[] {
  const element = type && t.array.is(type) ? type.element : undefined;
  const options =
    element && t.tag.is(element) ? (element.data as SelectTag[]) : undefined;
  if (!options) {
    return ids;
  }
  return ids.map(id => options.find(option => option.id === id)?.value ?? id);
}

/**
 * One target row's value of `propertyId`, typed for aggregation: numbers,
 * dates (ms), booleans, option ids, row titles for relations, labels for a
 * rollup's list, and the display string for everything else.
 */
function targetValue(
  target: ReadyDatabase,
  propertyId: string,
  rowId: string
): RowValue | { error: string } {
  const dataSource = target.dataSource;
  const type = dataSource.propertyTypeGet(propertyId);
  const value = dataSource.cellValueGet(rowId, propertyId);
  const data = dataSource.propertyDataGet(propertyId);
  switch (type) {
    case 'number':
    case 'progress':
    case 'date':
    case 'created-time':
      return typeof value === 'number' ? value : null;
    case 'checkbox':
      return value === true;
    case 'select':
      return typeof value === 'string' ? value : null;
    case 'multi-select':
      return Array.isArray(value) ? (value as string[]) : null;
    case 'x-relation': {
      const relation = resolveTarget(dataSource, data);
      if (relation?.status !== 'ready') {
        return null;
      }
      return liveRelationIds(dataSource, data, value as string[]).map(id =>
        rowTitle(relation.model, id)
      );
    }
    case 'x-relation-mirror': {
      const state = mirrorState(dataSource, data);
      if (state.status !== 'ready') {
        return null;
      }
      return (value as string[]).map(id => rowTitle(state.owner.model, id));
    }
    case 'x-rollup': {
      const result = value as RollupValue;
      if (result.type === 'error') {
        return { error: result.message };
      }
      if (result.type === 'loading') {
        return null;
      }
      if (result.type === 'list') {
        return listLabels(
          dataSource.propertyDataTypeGet(propertyId),
          result.value
        );
      }
      return result.value;
    }
    case 'x-formula': {
      const result = value as
        | { type: 'error'; message: string }
        | { type: string; value: RowValue };
      if (result.type === 'error' && 'message' in result) {
        return { error: result.message };
      }
      return 'value' in result ? result.value : null;
    }
    default: {
      const meta = type ? dataSource.propertyMetaGet(type) : undefined;
      return (
        meta?.config.rawValue.toString({ value, data, dataSource }) ?? null
      );
    }
  }
}

const emptyResult = (fn: RollupFn): AggregateResult => {
  switch (rollupFunctions[fn].result) {
    case 'list':
      return { type: 'list', value: [] };
    case 'date':
      return { type: 'date', value: null };
    default:
      return { type: 'number', value: null };
  }
};

function evaluateRollup(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  rowId: string
): RollupValue {
  const { relationPropertyId, targetPropertyId, fn } = rollupData(
    dataSource.propertyDataGet(propertyId)
  );
  if (!relationPropertyId || !targetPropertyId) {
    return emptyResult(fn);
  }
  const related = relatedRows(dataSource, relationPropertyId, rowId);
  if (related.status === 'loading') {
    return { type: 'loading' };
  }
  if (
    related.status === 'missing' ||
    !related.target.dataSource.propertyTypeGet(targetPropertyId)
  ) {
    return emptyResult(fn);
  }
  const values: RowValue[] = [];
  for (const id of related.rowIds) {
    const value = targetValue(related.target, targetPropertyId, id);
    if (value && typeof value === 'object' && 'error' in value) {
      return { type: 'error', message: value.error };
    }
    values.push(value as RowValue);
  }
  return aggregate(fn, values);
}

/** The rollup of `rowId`, cached and guarded against cycles. */
export function rollupValue(
  dataSource: DataSource | undefined,
  propertyId: string,
  rowId: string
): RollupValue {
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return { type: 'error', message: 'Not in a database' };
  }
  return cachedCompute<RollupValue>(
    dataSource.model,
    `${propertyId}:${rowId}`,
    () => evaluateRollup(dataSource, propertyId, rowId),
    () => ({ type: 'error', message: CYCLE_MESSAGE })
  );
}

/** Tag options of the target property, when show original lists its options. */
export function targetOptions(
  dataSource: DataSource | undefined,
  data: RollupData
): SelectTag[] | undefined {
  if (
    !(dataSource instanceof DatabaseBlockDataSource) ||
    !data.relationPropertyId ||
    !data.targetPropertyId
  ) {
    return;
  }
  const target = relationTarget(dataSource, data.relationPropertyId);
  if (target?.status !== 'ready') {
    return;
  }
  const type = target.dataSource.propertyTypeGet(data.targetPropertyId);
  if (type !== 'select' && type !== 'multi-select') {
    return;
  }
  const options = (
    target.dataSource.propertyDataGet(data.targetPropertyId) as {
      options?: SelectTag[];
    }
  ).options;
  return options ?? [];
}

const formatNumber = (value: number) =>
  Number.isInteger(value)
    ? String(value)
    : String(Math.round(value * 100) / 100);

/** The value as shown in a cell and copied as text. */
export function rollupText(
  value: RollupValue,
  data: RollupData,
  options: SelectTag[] | undefined
): string {
  switch (value.type) {
    case 'number':
      if (value.value == null) {
        return '';
      }
      return rollupFunctions[data.fn].result === 'percent'
        ? `${formatNumber(value.value)}%`
        : formatNumber(value.value);
    case 'date':
      return value.value == null ? '' : dayjs(value.value).format('YYYY-MM-DD');
    case 'list':
      return value.value
        .map(id => options?.find(option => option.id === id)?.value ?? id)
        .join(', ');
    case 'error':
      return value.message;
    case 'loading':
      return '';
  }
}

export const rollupPropertyModelConfig = rollupColumnType.modelConfig({
  name: 'Rollup',
  kanbanGroup: {
    enabled: true,
    mutable: false,
  },
  propertyData: {
    schema: RollupDataSchema,
    default: defaultRollupData,
  },
  rawValue: {
    schema: RollupValueSchema,
    default: (): RollupValue => ({ type: 'number', value: null }),
    compute: ({ rowId, propertyId, dataSource }) =>
      rollupValue(dataSource, propertyId, rowId),
    toString: ({ value, data, dataSource }) =>
      rollupText(
        value,
        rollupData(data),
        targetOptions(dataSource, rollupData(data))
      ),
    fromString: () => ({ value: undefined }),
    toJson: ({ value, data }) => {
      if (value.type === 'error') {
        return null;
      }
      if (value.type === 'loading') {
        return rollupFunctions[rollupData(data).fn].result === 'list'
          ? []
          : null;
      }
      return value.value;
    },
    setValue: () => {},
  },
  jsonValue: {
    schema: RollupJsonSchema,
    type: ({ data, dataSource }) => {
      const config = rollupData(data);
      switch (rollupFunctions[config.fn].result) {
        case 'list': {
          const options = targetOptions(dataSource, config);
          return options
            ? t.array.instance(t.tag.instance(options))
            : t.array.instance(t.string.instance());
        }
        case 'date':
          return t.date.instance();
        default:
          return t.number.instance();
      }
    },
    isEmpty: ({ value }) =>
      value == null || (Array.isArray(value) && value.length === 0),
  },
});
