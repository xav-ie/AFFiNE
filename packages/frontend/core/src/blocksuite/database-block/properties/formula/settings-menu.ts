import './editor';

import {
  DatabaseBlockDataSource,
  type Property,
} from '@blocksuite/affine/blocks/database';
import type { MenuConfig } from '@blocksuite/affine/components/context-menu';
import { html } from 'lit';

import { settingsSubMenu, settingsToggle } from '../menu-items';
import { formulaData } from './define';

/** The Formula editor submenu and the percent display option. */
export const formulaMenu = (property: Property): MenuConfig[] => {
  const dataSource = property.view.manager.dataSource;
  if (!(dataSource instanceof DatabaseBlockDataSource)) {
    return [];
  }
  const propertyId = property.id;
  const current = () => formulaData(dataSource.propertyDataGet(propertyId));
  return [
    settingsSubMenu({
      name: 'Formula',
      postfix: html`<x-formula-preview
        .dataSource=${dataSource}
        .propertyId=${propertyId}
      ></x-formula-preview>`,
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
    settingsToggle({
      name: 'Show as percent',
      read: () => current().format === 'percent',
      write: on => {
        dataSource.propertyDataSet(propertyId, {
          ...current(),
          format: on ? 'percent' : 'number',
        });
      },
    }),
  ];
};
