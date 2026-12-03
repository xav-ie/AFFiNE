import './editor';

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

import { displayExpression, formulaData } from './define';

const PREVIEW_LENGTH = 24;

/** The Formula submenu: an editor for the column's expression. */
export const formulaMenu = (property: Property): MenuConfig[] => {
  const dataSource = property.view.manager.dataSource;
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return [];
  }
  const propertyId = property.id;
  const preview = untracked(() =>
    displayExpression(dataSource, formulaData(property.data$.value).expression)
  );
  const data = untracked(() => formulaData(property.data$.value));
  return [
    menu.subMenu({
      name: 'Formula',
      openOnHover: false,
      postfix: html`<div
        style="color: var(--affine-text-secondary-color);font-size: 14px;max-width: 160px;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;"
      >
        ${
          preview
            ? preview.length > PREVIEW_LENGTH
              ? `${preview.slice(0, PREVIEW_LENGTH)}…`
              : preview
            : 'Empty'
        }
      </div>`,
      options: {
        title: { text: 'Formula' },
        items: [
          () =>
            html`<x-formula-editor
              .dataSource=${dataSource}
              .propertyId=${propertyId}
            ></x-formula-editor>`,
        ],
      },
    }),
    menu.action({
      name: 'Show as percent',
      isSelected: data.format === 'percent',
      select: () => {
        dataSource.propertyDataSet(propertyId, {
          ...data,
          format: data.format === 'percent' ? 'number' : 'percent',
        });
      },
    }),
  ];
};
