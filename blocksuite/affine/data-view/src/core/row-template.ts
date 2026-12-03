import type { MenuConfig } from '@blocksuite/affine-components/context-menu';
import { createIdentifier } from '@blocksuite/global/di';

import type { DataSource } from './data-source/base.js';

/**
 * Called after every row a view adds, before the view applies its own
 * defaults (filter values, the clicked group), so those win over it.
 */
export interface RowCreateHook {
  afterRowAdd(dataSource: DataSource, rowId: string): void;
}

export const RowCreateHookIdentifier = createIdentifier<RowCreateHook>(
  'data-view-row-create-hook'
);

/** Row template choices, for the UIs that create rows. */
export interface RowTemplateMenuProvider {
  /** Whether this database has templates to choose from. Reactive. */
  hasTemplates(dataSource: DataSource): boolean;
  /**
   * Items to create a row from a template, blank, or to manage templates.
   * `add` creates the row; it is run inside the chosen template's scope.
   */
  rowMenu(dataSource: DataSource, add: () => void): MenuConfig[];
  /** Ways to create the page of a row that has none, for the center peek. */
  peekActions(
    dataSource: DataSource,
    rowId: string,
    openDoc: (docId: string) => void
  ): { name: string; select: () => void }[];
}

export const RowTemplateMenuProviderIdentifier =
  createIdentifier<RowTemplateMenuProvider>('data-view-row-template-menu');
