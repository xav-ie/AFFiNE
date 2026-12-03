/** A date value: epoch milliseconds, tagged so it is not a number. */
export type FormulaDate = { readonly kind: 'date'; readonly ms: number };

/** A linked row: a relation or mirror item, whose properties can be read. */
export type FormulaRow = {
  readonly kind: 'row';
  /** Unique across databases. */
  readonly id: string;
  readonly title: string;
  readonly prop: (name: string) => FormulaValue;
};

export type FormulaValue =
  | null
  | number
  | string
  | boolean
  | FormulaDate
  | FormulaRow
  | readonly FormulaValue[];

/** A runtime error, shown in the cell; `toJson` is null and the cell empty. */
export class FormulaError extends Error {}

export const date = (ms: number): FormulaDate => ({ kind: 'date', ms });

export const isDate = (value: FormulaValue): value is FormulaDate =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (value as FormulaDate).kind === 'date';

export const isRow = (value: FormulaValue): value is FormulaRow =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (value as FormulaRow).kind === 'row';

export const isList = (value: FormulaValue): value is readonly FormulaValue[] =>
  Array.isArray(value);

/** Notion's empty(): no value, "", 0, false, an empty list. */
export const isEmpty = (value: FormulaValue): boolean =>
  value == null ||
  value === '' ||
  value === 0 ||
  value === false ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'number' && Number.isNaN(value));
