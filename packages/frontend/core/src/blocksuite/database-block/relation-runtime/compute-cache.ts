import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { computed, type ReadonlySignal } from '@preact/signals-core';

const cache = new WeakMap<
  DatabaseBlockModel,
  Map<string, ReadonlySignal<unknown>>
>();

/** Keys `${docId}:${modelId}:${key}` of the computed values being evaluated. */
const evaluating = new Set<string>();

/** Preact throws this when a computed reads itself while it evaluates. */
const isSignalCycle = (error: unknown) =>
  error instanceof Error && error.message === 'Cycle detected';

/**
 * Returns the current value of one cached computed per `(model, key)`.
 *
 * `DataSourceBase.cellValueGet$` builds a fresh computed on every call and the
 * cell, filters, sorts, footer and group-by each call it, so computed property
 * types route their `rawValue.compute` through here to evaluate once per
 * change instead of once per consumer.
 *
 * Computed values can read each other across databases (a rollup of a rollup)
 * and so can form a cycle. Re-entering a value that is being evaluated, or
 * preact's own cycle error, returns `onCycle()` instead of hanging or throwing.
 */
export function cachedCompute<T>(
  model: DatabaseBlockModel,
  key: string,
  fn: () => T,
  onCycle: () => T
): T {
  let byKey = cache.get(model);
  if (!byKey) {
    byKey = new Map();
    cache.set(model, byKey);
  }
  let signal = byKey.get(key);
  if (!signal) {
    const guardKey = `${model.store.doc.id}:${model.id}:${key}`;
    signal = computed(() => {
      if (evaluating.has(guardKey)) {
        return onCycle();
      }
      evaluating.add(guardKey);
      try {
        return fn();
      } finally {
        evaluating.delete(guardKey);
      }
    });
    byKey.set(key, signal);
  }
  try {
    return signal.value as T;
  } catch (error) {
    if (isSignalCycle(error)) {
      return onCycle();
    }
    throw error;
  }
}
