import type { PropertyMetaConfig } from '@blocksuite/affine/blocks/database';

import { createdByPropertyConfig } from './created-by/view';
import { filePropertyConfig } from './file/view';
import { formulaPropertyConfig } from './formula/view';
import { memberPropertyConfig } from './member/view';
import {
  relationMirrorPropertyConfig,
  relationPropertyConfig,
} from './relation/view';
import { rollupPropertyConfig } from './rollup/view';

export const propertiesPresets: PropertyMetaConfig<string, any, any, any>[] = [
  filePropertyConfig,
  memberPropertyConfig,
  createdByPropertyConfig,
  relationPropertyConfig,
  relationMirrorPropertyConfig,
  rollupPropertyConfig,
  formulaPropertyConfig,
];
