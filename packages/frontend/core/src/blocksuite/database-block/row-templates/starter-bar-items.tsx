import { MenuItem, MenuSeparator } from '@affine/component';
import { useAsyncCallback } from '@affine/core/components/hooks/affine-async-hooks';
import { DocDatabaseBacklinksService } from '@affine/core/modules/doc-info/services/doc-database-backlinks';
import type { DatabaseRow } from '@affine/core/modules/doc-info/types';
import { TemplateIcon } from '@blocksuite/icons/rc';
import { computed } from '@preact/signals-core';
import {
  LiveData,
  useFramework,
  useLiveData,
  useService,
} from '@toeverything/infra';
import { useMemo } from 'react';
import type { Observable } from 'rxjs';

import { useSignalValue } from '../../../modules/doc-info/utils';
import { getRowTemplateService } from '.';

const RowTemplates = ({
  docId,
  row$,
  onApplied,
}: {
  docId: string;
  row$: Observable<DatabaseRow | undefined>;
  onApplied: () => void;
}) => {
  const framework = useFramework();
  const service = getRowTemplateService(framework);
  const row = useLiveData(
    useMemo(() => LiveData.from(row$, undefined), [row$])
  );
  const templates = useSignalValue(
    useMemo(
      () =>
        computed(() =>
          row ? service.list(row.dataSource.model).templates : []
        ),
      [row, service]
    )
  );
  const apply = useAsyncCallback(
    async (templateId: string) => {
      if (!row) return;
      await service.applyToPage(row.dataSource, row.id, templateId, docId);
      onApplied();
    },
    [docId, onApplied, row, service]
  );
  if (!row || !templates.length) return null;
  return (
    <>
      {templates.map(template => (
        <MenuItem
          key={template.id}
          prefixIcon={<TemplateIcon />}
          onClick={() => apply(template.id)}
          data-testid={`row-template-${template.id}`}
        >
          {service.label(template)} · {row.databaseName || 'Database'}
        </MenuItem>
      ))}
      <MenuSeparator />
    </>
  );
};

/**
 * The templates of the databases this doc is a row page of, listed first in
 * the starter bar's Template menu. Picking one copies its body into this
 * doc and applies its presets to the row.
 */
export const DatabaseRowTemplateItems = ({
  docId,
  onApplied,
}: {
  docId: string;
  onApplied: () => void;
}) => {
  const backlinks = useService(DocDatabaseBacklinksService);
  const rows = useLiveData(
    useMemo(
      () => LiveData.from(backlinks.watchDbBacklinkRows$(docId), []),
      [backlinks, docId]
    )
  );
  return (
    <>
      {rows.map(row => (
        <RowTemplates
          key={`${row.docId}:${row.databaseBlockId}:${row.rowId}`}
          docId={docId}
          row$={row.row$}
          onApplied={onApplied}
        />
      ))}
    </>
  );
};
