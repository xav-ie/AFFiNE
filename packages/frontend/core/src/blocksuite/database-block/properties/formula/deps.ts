import type { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database';

import { relationTarget, rollupData } from '../rollup/define';
import { FormulaSyntaxError } from './lexer';
import { parseFormula } from './parser';
import { propRefs } from './types';

/**
 * The properties of this database that `id` reads directly: a formula's
 * references, and a rollup's relation plus its target property when the
 * relation points back at this database.
 */
function dependencies(
  dataSource: DatabaseBlockDataSource,
  id: string
): string[] {
  const data = dataSource.propertyDataGet(id);
  switch (dataSource.propertyTypeGet(id)) {
    case 'x-formula': {
      const expression = (data as { expression?: string }).expression ?? '';
      try {
        return propRefs(parseFormula(expression));
      } catch (error) {
        if (error instanceof FormulaSyntaxError) return [];
        throw error;
      }
    }
    case 'x-rollup': {
      const { relationPropertyId, targetPropertyId } = rollupData(data);
      if (!relationPropertyId) return [];
      const target = relationTarget(dataSource, relationPropertyId);
      const sameDatabase =
        target?.status === 'ready' && target.model === dataSource.model;
      return sameDatabase && targetPropertyId
        ? [relationPropertyId, targetPropertyId]
        : [relationPropertyId];
    }
    default:
      return [];
  }
}

/**
 * The cycle that saving `id` with references `refs` would close, as the
 * property ids along it from `id` back to `id`, or undefined.
 */
export function findCycle(
  dataSource: DatabaseBlockDataSource,
  id: string,
  refs: string[]
): string[] | undefined {
  const done = new Set<string>();
  const visit = (current: string, path: string[]): string[] | undefined => {
    const next = current === id ? refs : dependencies(dataSource, current);
    for (const ref of next) {
      if (ref === id) return [...path, ref];
      if (done.has(ref) || path.includes(ref)) continue;
      const found = visit(ref, [...path, ref]);
      if (found) return found;
    }
    done.add(current);
    return;
  };
  return visit(id, [id]);
}
