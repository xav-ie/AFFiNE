import {
  DatabaseBlockDataSource,
  type Property,
} from '@blocksuite/affine/blocks/database';
import {
  menu,
  type MenuConfig,
} from '@blocksuite/affine/components/context-menu';
import { untracked } from '@preact/signals-core';
import { html } from 'lit';

import {
  ROLLUP_FNS,
  type RollupFn,
  rollupFunctions,
  type RollupGroup,
} from './aggregate';
import { relationTarget, type RollupData, rollupData } from './define';

const RELATION_TYPES = new Set(['x-relation', 'x-relation-mirror']);

export function setRollupData(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  patch: Partial<RollupData>
): void {
  dataSource.propertyDataSet(propertyId, {
    ...rollupData(dataSource.propertyDataGet(propertyId)),
    ...patch,
  });
}

/** The function groups that make sense for a target property type. */
export function groupsFor(
  targetType: string | undefined,
  targetResult: string | undefined
): Set<RollupGroup> {
  const groups = new Set<RollupGroup>(['show', 'count', 'percent']);
  if (
    targetType === 'number' ||
    targetType === 'progress' ||
    (targetType === 'x-rollup' &&
      (targetResult === 'number' || targetResult === 'percent'))
  ) {
    groups.add('number');
  }
  if (
    targetType === 'date' ||
    targetType === 'created-time' ||
    (targetType === 'x-rollup' && targetResult === 'date')
  ) {
    groups.add('date');
  }
  if (targetType === 'checkbox') {
    groups.add('checkbox');
  }
  return groups;
}

const postfix = (text: string) =>
  html`<div style="color: var(--affine-text-secondary-color);font-size: 14px;">
    ${text}
  </div>`;

/**
 * Reads everything untracked when the column menu opens: a re-render between
 * mousedown and click replaces the button under the pointer and drops the
 * click.
 */
export const rollupMenu = (property: Property): MenuConfig[] => {
  const dataSource = property.view.manager.dataSource;
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return [];
  }
  const propertyId = property.id;
  const { data, relations, targets, groups } = untracked(() => {
    const data = rollupData(property.data$.value);
    const relations = dataSource.properties$.value
      .filter(id => RELATION_TYPES.has(dataSource.propertyTypeGet(id) ?? ''))
      .map(id => ({ id, name: dataSource.propertyNameGet(id) }));
    const target = data.relationPropertyId
      ? relationTarget(dataSource, data.relationPropertyId)
      : undefined;
    const targets =
      target?.status === 'ready'
        ? target.dataSource.properties$.value.map(id => ({
            id,
            name: target.dataSource.propertyNameGet(id),
          }))
        : [];
    const targetType =
      target?.status === 'ready' && data.targetPropertyId
        ? target.dataSource.propertyTypeGet(data.targetPropertyId)
        : undefined;
    const targetResult =
      target?.status === 'ready' &&
      data.targetPropertyId &&
      targetType === 'x-rollup'
        ? rollupFunctions[
            rollupData(target.dataSource.propertyDataGet(data.targetPropertyId))
              .fn
          ].result
        : undefined;
    return {
      data,
      relations,
      targets,
      groups: groupsFor(targetType, targetResult),
    };
  });
  const nameOf = (list: { id: string; name: string }[], id: string | null) =>
    list.find(item => item.id === id)?.name ?? 'None';

  return [
    menu.subMenu({
      openOnHover: false,
      name: 'Relation',
      postfix: postfix(nameOf(relations, data.relationPropertyId)),
      options: {
        title: { text: 'Relation' },
        items: relations.map(relation =>
          menu.action({
            name: relation.name,
            isSelected: relation.id === data.relationPropertyId,
            select: () => {
              setRollupData(dataSource, propertyId, {
                relationPropertyId: relation.id,
                targetPropertyId: null,
              });
            },
          })
        ),
      },
    }),
    menu.subMenu({
      openOnHover: false,
      name: 'Property',
      postfix: postfix(nameOf(targets, data.targetPropertyId)),
      options: {
        title: { text: 'Property' },
        items: targets.map(target =>
          menu.action({
            name: target.name,
            isSelected: target.id === data.targetPropertyId,
            select: () => {
              setRollupData(dataSource, propertyId, {
                targetPropertyId: target.id,
              });
            },
          })
        ),
      },
    }),
    menu.subMenu({
      openOnHover: false,
      name: 'Calculate',
      postfix: postfix(rollupFunctions[data.fn].label),
      options: {
        title: { text: 'Calculate' },
        items: ROLLUP_FNS.filter(fn =>
          groups.has(rollupFunctions[fn].group)
        ).map((fn: RollupFn) =>
          menu.action({
            name: rollupFunctions[fn].label,
            isSelected: fn === data.fn,
            select: () => {
              setRollupData(dataSource, propertyId, { fn });
            },
          })
        ),
      },
    }),
  ];
};
