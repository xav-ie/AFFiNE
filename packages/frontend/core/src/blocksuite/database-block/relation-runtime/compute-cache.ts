import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import { computed, type ReadonlySignal } from '@preact/signals-core';

const cache = new WeakMap<
  DatabaseBlockModel,
  Map<string, ReadonlySignal<unknown>>
>();

/**
 * Returns the current value of one cached computed per `(model, key)`.
 *
 * `DataSourceBase.cellValueGet$` builds a fresh computed on every call and the
 * cell, filters, sorts, footer and group-by each call it, so computed property
 * types route their `rawValue.compute` through here to evaluate once per
 * change instead of once per consumer.
 */
export function cachedCompute<T>(
  model: DatabaseBlockModel,
  key: string,
  fn: () => T
): T {
  let byKey = cache.get(model);
  if (!byKey) {
    byKey = new Map();
    cache.set(model, byKey);
  }
  let signal = byKey.get(key);
  if (!signal) {
    signal = computed(fn);
    byKey.set(key, signal);
  }
  return signal.value as T;
}
