import {
  DatabaseBlockDataSource,
  type DataSource,
  propertyType,
  type SelectTag,
  t,
  validTime,
} from '@blocksuite/affine/blocks/database';
import { signal, untracked } from '@preact/signals-core';
import zod from 'zod';

import { cachedCompute } from '../../relation-runtime/compute-cache';
import { liveRelationIds, resolveTarget } from '../relation/define';
import { mirrorState } from '../relation/mirror-define';
import { rowTitle } from '../relation/titles';
import { rollupFunctions } from '../rollup/aggregate';
import {
  relatedRows,
  relationTarget,
  rollupData,
  type RollupValue,
  targetOptions,
} from '../rollup/define';
import { findCycle } from './deps';
import { evaluateFormula, toNumber, toText, truthy } from './eval';
import { FormulaSyntaxError } from './lexer';
import { type FormulaNode, parseFormula } from './parser';
import { printFormula } from './print';
import {
  type FormulaType,
  FUNCTION_NAMES,
  inferType,
  inferTypeInfo,
  propRefs,
  type TypeInfo,
} from './types';
import {
  date,
  FormulaError,
  type FormulaRow,
  type FormulaValue,
  isDate,
  isList,
} from './values';

export const formulaColumnType = propertyType('x-formula');

export const FormulaDataSchema = zod.object({
  /** Canonical source: property references are by id. */
  expression: zod.string(),
  /** How a number result is shown; the value itself is unchanged. */
  format: zod.enum(['number', 'percent']).optional(),
});

export type FormulaData = zod.TypeOf<typeof FormulaDataSchema>;

export function formulaData(data: unknown): FormulaData {
  const result = FormulaDataSchema.safeParse(data);
  return result.success ? result.data : { expression: '' };
}

/** A cell's value as text, with a number shown in the column's format. */
export function formulaText(cell: FormulaCell, data: FormulaData): string {
  switch (cell.type) {
    case 'error':
      return cell.message;
    case 'date':
      return cell.value == null ? '' : toText(date(cell.value));
    case 'list':
      return cell.value.join(', ');
    case 'number':
      if (cell.value != null && data.format === 'percent') {
        return `${toText(Math.round(cell.value * 10000) / 100)}%`;
      }
      return toText(cell.value);
    default:
      return toText(cell.value);
  }
}

/** A formula cell: the value in its static type, or the error. */
export type FormulaCell =
  | { type: 'number'; value: number | null }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'date'; value: number | null }
  | { type: 'list'; value: string[] }
  | { type: 'error'; message: string };

export const CYCLE_MESSAGE = 'Circular reference';

const MINUTE = 60_000;
const minuteTick = signal(Date.now());
let ticking = false;

/** The current time, re-read by now() and today() once a minute. */
function tickingNow(): number {
  if (!ticking) {
    ticking = true;
    untracked(() => {
      minuteTick.value = Date.now();
    });
    setInterval(() => {
      minuteTick.value = Date.now();
    }, MINUTE);
  }
  return minuteTick.value;
}

const parsed = new Map<string, FormulaNode | FormulaSyntaxError>();

/** The parsed canonical expression, cached; a syntax error if it has one. */
export function parseCached(
  expression: string
): FormulaNode | FormulaSyntaxError {
  let result = parsed.get(expression);
  if (!result) {
    try {
      result = parseFormula(expression);
    } catch (error) {
      if (!(error instanceof FormulaSyntaxError)) throw error;
      result = error;
    }
    parsed.set(expression, result);
  }
  return result;
}

const propertyId = (dataSource: DataSource, ref: string) =>
  dataSource.properties$.value.find(id => id === ref) ??
  dataSource.properties$.value.find(
    id => dataSource.propertyNameGet(id) === ref
  );

const ROLLUP_SHOWS = new Set(['show_original', 'show_unique']);
const RELATION_TYPES = new Set(['x-relation', 'x-relation-mirror']);

/** A rollup that shows the rows of a relation reads as those rows. */
function rollupOfRelation(
  dataSource: DataSource,
  id: string
): { target: DatabaseBlockDataSource; propertyId: string } | undefined {
  const data = rollupData(dataSource.propertyDataGet(id));
  if (
    !(dataSource instanceof DatabaseBlockDataSource) ||
    !ROLLUP_SHOWS.has(data.fn) ||
    !data.relationPropertyId ||
    !data.targetPropertyId
  ) {
    return;
  }
  const target = relationTarget(dataSource, data.relationPropertyId);
  if (
    target?.status !== 'ready' ||
    !RELATION_TYPES.has(
      target.dataSource.propertyTypeGet(data.targetPropertyId) ?? ''
    )
  ) {
    return;
  }
  return { target: target.dataSource, propertyId: data.targetPropertyId };
}

const rowInfo = (dataSource: DataSource, visiting: Set<string>): TypeInfo => ({
  type: 'string',
  row: name => {
    const id = propertyId(dataSource, name);
    return id ? propertyTypeInfo(dataSource, id, visiting) : { type: 'any' };
  },
});

/** What a property reads as in a formula, including the rows it links. */
export function propertyTypeInfo(
  dataSource: DataSource,
  id: string,
  visiting: Set<string> = new Set()
): TypeInfo {
  const type = dataSource.propertyTypeGet(id);
  const data = dataSource.propertyDataGet(id);
  switch (type) {
    case 'number':
    case 'progress':
      return { type: 'number' };
    case 'checkbox':
      return { type: 'boolean' };
    case 'date':
    case 'created-time':
      return { type: 'date' };
    case 'multi-select':
    case 'member':
      return { type: 'list', element: { type: 'string' } };
    case 'x-relation': {
      const target =
        dataSource instanceof DatabaseBlockDataSource
          ? resolveTarget(dataSource, data)
          : undefined;
      return {
        type: 'list',
        element:
          target?.status === 'ready'
            ? rowInfo(target.dataSource, visiting)
            : { type: 'any' },
      };
    }
    case 'x-relation-mirror': {
      const state = mirrorState(dataSource, data);
      return {
        type: 'list',
        element:
          state.status === 'ready'
            ? rowInfo(state.owner.dataSource, visiting)
            : { type: 'any' },
      };
    }
    case 'x-rollup': {
      const linked = rollupOfRelation(dataSource, id);
      if (linked) {
        return propertyTypeInfo(linked.target, linked.propertyId, visiting);
      }
      const result = rollupFunctions[rollupData(data).fn].result;
      if (result === 'list') {
        return { type: 'list', element: { type: 'string' } };
      }
      return { type: result === 'percent' ? 'number' : result };
    }
    case 'x-formula': {
      if (visiting.has(id)) return { type: 'any' };
      const node = parseCached(formulaData(data).expression);
      if (node instanceof FormulaSyntaxError) return { type: 'any' };
      const next = new Set(visiting).add(id);
      return inferTypeInfo(node, ref =>
        propertyTypeInfo(dataSource, ref, next)
      );
    }
    default:
      return { type: 'string' };
  }
}

/** The formula type a property reads as. */
export function propertyFormulaType(
  dataSource: DataSource,
  id: string
): FormulaType {
  return propertyTypeInfo(dataSource, id).type;
}

const linkedRow = (
  dataSource: DatabaseBlockDataSource,
  rowId: string,
  title: string
): FormulaRow => ({
  kind: 'row',
  id: `${dataSource.model.id}:${rowId}`,
  title,
  prop: name => {
    const id = propertyId(dataSource, name);
    if (!id) {
      throw new FormulaError(`No property "${name}" on "${title}"`);
    }
    return readProperty(dataSource, rowId, id);
  },
});

/** One property of one row, as a formula value. */
export function readProperty(
  dataSource: DatabaseBlockDataSource,
  rowId: string,
  id: string
): FormulaValue {
  const type = dataSource.propertyTypeGet(id);
  const value = dataSource.cellValueGet(rowId, id);
  const data = dataSource.propertyDataGet(id);
  switch (type) {
    case 'number':
    case 'progress':
      return typeof value === 'number' ? value : null;
    case 'checkbox':
      return value === true;
    case 'date':
    case 'created-time':
      return typeof value === 'number' ? date(value) : null;
    case 'select': {
      const options = (data as { options?: SelectTag[] }).options ?? [];
      return options.find(option => option.id === value)?.value ?? null;
    }
    case 'multi-select': {
      const options = (data as { options?: SelectTag[] }).options ?? [];
      return ((value as string[] | undefined) ?? []).map(
        id => options.find(option => option.id === id)?.value ?? id
      );
    }
    case 'x-relation': {
      const target = resolveTarget(dataSource, data);
      if (target?.status !== 'ready') return [];
      return liveRelationIds(dataSource, data, (value ?? []) as string[]).map(
        id => linkedRow(target.dataSource, id, rowTitle(target.model, id))
      );
    }
    case 'x-relation-mirror': {
      const state = mirrorState(dataSource, data);
      if (state.status !== 'ready') return [];
      const owner = state.owner;
      return ((value ?? []) as string[]).map(id =>
        linkedRow(owner.dataSource, id, rowTitle(owner.model, id))
      );
    }
    case 'x-rollup': {
      const linked = rollupOfRelation(dataSource, id);
      if (linked) {
        const related = relatedRows(
          dataSource,
          rollupData(data).relationPropertyId ?? '',
          rowId
        );
        if (related.status !== 'ready') return [];
        const rows = related.rowIds.flatMap(
          rowId =>
            readProperty(
              linked.target,
              rowId,
              linked.propertyId
            ) as FormulaRow[]
        );
        return rollupData(data).fn === 'show_unique'
          ? rows.filter(
              (row, i) => rows.findIndex(other => other.id === row.id) === i
            )
          : rows;
      }
      const result = value as RollupValue;
      switch (result.type) {
        case 'error':
          throw new FormulaError(result.message);
        case 'loading':
          return null;
        case 'date':
          return result.value == null ? null : date(result.value);
        case 'list': {
          const options = targetOptions(dataSource, rollupData(data));
          return result.value.map(
            id => options?.find(option => option.id === id)?.value ?? id
          );
        }
        default:
          return result.value;
      }
    }
    case 'x-formula': {
      const cell = value as FormulaCell;
      if (cell.type === 'error') throw new FormulaError(cell.message);
      if (cell.type === 'date') {
        return cell.value == null ? null : date(cell.value);
      }
      return cell.value;
    }
    default: {
      const meta = type ? dataSource.propertyMetaGet(type) : undefined;
      return meta?.config.rawValue.toString({ value, data, dataSource }) ?? '';
    }
  }
}

/** Converts a value to the formula's static type, as cells store it. */
export function toCell(value: FormulaValue, type: FormulaType): FormulaCell {
  switch (type) {
    case 'number': {
      const number = toNumber(value);
      if (value != null && number == null) {
        throw new FormulaError(`Expected a number, got "${toText(value)}"`);
      }
      return { type, value: number };
    }
    case 'date':
      if (value != null && !isDate(value)) {
        throw new FormulaError(`Expected a date, got "${toText(value)}"`);
      }
      if (value != null && validTime(value.ms) == null) {
        throw new FormulaError('The date is out of range');
      }
      return { type, value: value == null ? null : value.ms };
    case 'boolean':
      return { type, value: truthy(value) };
    case 'list':
      return {
        type,
        value: (isList(value) ? value : value == null ? [] : [value]).map(
          toText
        ),
      };
    default:
      return { type: 'string', value: toText(value) };
  }
}

function evaluateCell(
  dataSource: DatabaseBlockDataSource,
  id: string,
  rowId: string
): FormulaCell {
  const { expression } = formulaData(dataSource.propertyDataGet(id));
  if (!expression.trim()) {
    return { type: 'string', value: '' };
  }
  const node = parseCached(expression);
  if (node instanceof FormulaSyntaxError) {
    return { type: 'error', message: node.message };
  }
  try {
    const value = evaluateFormula(node, {
      prop: ref => {
        if (!dataSource.propertyTypeGet(ref)) {
          throw new FormulaError('A referenced property was deleted');
        }
        return readProperty(dataSource, rowId, ref);
      },
      now: tickingNow,
    });
    return toCell(value, propertyFormulaType(dataSource, id));
  } catch (error) {
    if (error instanceof FormulaError) {
      return { type: 'error', message: error.message };
    }
    throw error;
  }
}

/** The formula's value for `rowId`, cached and guarded against cycles. */
export function formulaValue(
  dataSource: DataSource | undefined,
  id: string,
  rowId: string
): FormulaCell {
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return { type: 'error', message: 'Not in a database' };
  }
  return cachedCompute<FormulaCell>(
    dataSource.model,
    `${id}:${rowId}`,
    () => evaluateCell(dataSource, id, rowId),
    () => ({ type: 'error', message: CYCLE_MESSAGE })
  );
}

export type PrepareResult =
  | { ok: true; expression: string }
  | { ok: false; message: string; start: number; end: number };

/**
 * Checks what the user typed and turns it into the canonical form: names in
 * `prop("…")` become property ids. Rejects syntax errors, unknown functions
 * and properties, and cycles through formulas and rollups of this database.
 */
export function prepareExpression(
  dataSource: DatabaseBlockDataSource,
  id: string,
  source: string
): PrepareResult {
  let node: FormulaNode;
  try {
    node = parseFormula(source);
  } catch (error) {
    if (error instanceof FormulaSyntaxError) {
      return {
        ok: false,
        message: error.message,
        start: error.start,
        end: error.end,
      };
    }
    throw error;
  }
  const problems: { message: string; start: number; end: number }[] = [];
  const resolve = (node: FormulaNode): FormulaNode => {
    switch (node.kind) {
      case 'prop': {
        const ref = propertyId(dataSource, node.ref);
        if (!ref) {
          problems.push({
            message: `No property named "${node.ref}"`,
            start: node.start,
            end: node.end,
          });
          return node;
        }
        return { ...node, ref };
      }
      case 'call':
        if (
          !FUNCTION_NAMES.includes(node.name) &&
          !(node.method && node.name === 'prop')
        ) {
          problems.push({
            message: `Unknown function ${node.name}()`,
            start: node.start,
            end: node.end,
          });
        }
        return { ...node, args: node.args.map(resolve) };
      case 'list':
        return { ...node, items: node.items.map(resolve) };
      case 'unary':
        return { ...node, arg: resolve(node.arg) };
      case 'binary':
        return {
          ...node,
          left: resolve(node.left),
          right: resolve(node.right),
        };
      case 'conditional':
        return {
          ...node,
          test: resolve(node.test),
          consequent: resolve(node.consequent),
          otherwise: resolve(node.otherwise),
        };
      default:
        return node;
    }
  };
  const resolved = resolve(node);
  const [problem] = problems;
  if (problem) {
    return { ok: false, ...problem };
  }
  const cycle = findCycle(dataSource, id, propRefs(resolved));
  if (cycle) {
    return {
      ok: false,
      message: `Circular reference: ${cycle
        .map(ref => dataSource.propertyNameGet(ref))
        .join(' → ')}`,
      start: 0,
      end: source.length,
    };
  }
  return { ok: true, expression: printFormula(resolved) };
}

/** The canonical expression with property ids printed as current names. */
export function displayExpression(
  dataSource: DataSource,
  expression: string
): string {
  if (!expression.trim()) return '';
  const node = parseCached(expression);
  if (node instanceof FormulaSyntaxError) return expression;
  return printFormula(node, ref =>
    dataSource.propertyTypeGet(ref) ? dataSource.propertyNameGet(ref) : ref
  );
}

const JSON_TYPES = {
  number: () => t.number.instance(),
  date: () => t.date.instance(),
  boolean: () => t.boolean.instance(),
  list: () => t.array.instance(t.string.instance()),
  string: () => t.string.instance(),
  any: () => t.string.instance(),
};

export const formulaPropertyModelConfig = formulaColumnType.modelConfig({
  name: 'Formula',
  kanbanGroup: {
    enabled: true,
    mutable: false,
  },
  propertyData: {
    schema: FormulaDataSchema,
    default: () => ({ expression: '' }),
  },
  rawValue: {
    schema: zod.custom<FormulaCell>(() => true),
    default: (): FormulaCell => ({ type: 'string', value: '' }),
    compute: ({ rowId, propertyId, dataSource }) =>
      formulaValue(dataSource, propertyId, rowId),
    toString: ({ value, data }) => formulaText(value, formulaData(data)),
    fromString: () => ({ value: undefined }),
    toJson: ({ value }) => (value.type === 'error' ? null : value.value),
    setValue: () => {},
  },
  jsonValue: {
    schema: zod.union([
      zod.number(),
      zod.string(),
      zod.boolean(),
      zod.array(zod.string()),
      zod.null(),
    ]),
    type: ({ data, dataSource }) => {
      const node = parseCached(formulaData(data).expression);
      if (node instanceof FormulaSyntaxError) return t.string.instance();
      return JSON_TYPES[
        inferType(node, ref => propertyTypeInfo(dataSource, ref))
      ]();
    },
    isEmpty: ({ value }) =>
      value == null ||
      value === '' ||
      (Array.isArray(value) && value.length === 0),
    formatNumber: ({ value, data }) =>
      formulaText({ type: 'number', value }, formulaData(data)),
  },
});
