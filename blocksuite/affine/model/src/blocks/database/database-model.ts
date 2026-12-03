import type { Text } from '@blocksuite/store';
import {
  BlockModel,
  BlockSchemaExtension,
  defineBlockSchema,
} from '@blocksuite/store';

import type {
  ColumnDataType,
  SerializedCells,
  ViewBasicDataType,
} from './types.js';

/** A page template rows of this database can be created from. */
export type DatabaseRowTemplate = {
  id: string;
  /** An isTemplate doc whose body new row pages copy. */
  docId: string;
  /** Menu label; the template doc's title when unset. */
  name?: string;
  /** Row title pattern, such as "Regular Meeting: {{today}}". */
  title?: string;
  /** Property id to raw cell value, or `{ $var: 'today' | 'creator' }`. */
  presets: Record<string, unknown>;
};

export type DatabaseRowTemplates = {
  templates: DatabaseRowTemplate[];
  defaultId: string | null;
};

export type DatabaseBlockProps = {
  views: ViewBasicDataType[];
  title: Text;
  cells: SerializedCells;
  columns: Array<ColumnDataType>;
  comments?: Record<string, boolean>;
  rowTemplates?: DatabaseRowTemplates;
};

export class DatabaseBlockModel extends BlockModel<DatabaseBlockProps> {}

export const DatabaseBlockSchema = defineBlockSchema({
  flavour: 'affine:database',
  props: (internal): DatabaseBlockProps => ({
    views: [],
    title: internal.Text(),
    cells: Object.create(null),
    columns: [],
    comments: undefined,
    rowTemplates: undefined,
  }),
  metadata: {
    role: 'hub',
    version: 3,
    parent: ['affine:note'],
    children: ['affine:paragraph', 'affine:list'],
  },
  toModel: () => new DatabaseBlockModel(),
});

export const DatabaseBlockSchemaExtension =
  BlockSchemaExtension(DatabaseBlockSchema);
