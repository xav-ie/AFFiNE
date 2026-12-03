import { AuthService } from '@affine/core/modules/cloud';
import {
  currentUserId$,
  DatabaseBlockDataSource,
  ExternalGroupByConfigProvider,
  RowCreateHookIdentifier,
  RowTemplateMenuProviderIdentifier,
} from '@blocksuite/affine/blocks/database';
import type { ExtensionType } from '@blocksuite/affine/store';
import { CalendarExternalSourceProvider } from '@blocksuite/data-view/view-presets';
import type { FrameworkProvider } from '@toeverything/infra';

import { createWorkspaceCalendarExternalSource } from '../../database-block/calendar/workspace-calendar-source';
import { groupByConfigList } from '../../database-block/group-by';
import { propertiesPresets } from '../../database-block/properties';
import {
  createDatabaseCatalog,
  DatabaseCatalogIdentifier,
} from '../../database-block/relation-runtime/catalog';
import {
  createRelationDocLoader,
  RelationDocLoaderIdentifier,
} from '../../database-block/relation-runtime/loader';
import { getRowTemplateService } from '../../database-block/row-templates';
import { createRowTemplateMenu } from '../../database-block/row-templates/menu';
import { chartViewMeta } from '../../database-block/views/chart/view';

const trackedFrameworks = new WeakSet<FrameworkProvider>();

/** Keeps member filters' "Me" on the signed in account. */
function trackCurrentUser(framework: FrameworkProvider) {
  if (trackedFrameworks.has(framework)) return;
  const auth = framework.getOptional(AuthService);
  if (!auth) return;
  trackedFrameworks.add(framework);
  auth.session.account$.subscribe(account => {
    currentUserId$.value = account?.id;
  });
}

export function patchDatabaseBlockConfigService(
  framework?: FrameworkProvider
): ExtensionType {
  //TODO use service
  DatabaseBlockDataSource.externalProperties.value = propertiesPresets;
  DatabaseBlockDataSource.externalViews.value = [chartViewMeta];
  return {
    setup: di => {
      groupByConfigList.forEach(config => {
        di.addValue(ExternalGroupByConfigProvider(config.name), config);
      });
      const source = createWorkspaceCalendarExternalSource(framework);
      di.addValue(CalendarExternalSourceProvider(source.id), source);
      if (framework) {
        trackCurrentUser(framework);
        di.addValue(
          RelationDocLoaderIdentifier,
          createRelationDocLoader(framework)
        );
        di.addValue(
          DatabaseCatalogIdentifier,
          createDatabaseCatalog(framework)
        );
        const rowTemplates = getRowTemplateService(framework);
        di.addValue(RowCreateHookIdentifier, rowTemplates);
        di.addValue(
          RowTemplateMenuProviderIdentifier,
          createRowTemplateMenu(rowTemplates)
        );
      }
    },
  };
}
