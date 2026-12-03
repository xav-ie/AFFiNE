import {
  DatabaseBlockDataSource,
  type DataSource,
  type RowTemplateMenuProvider,
} from '@blocksuite/affine/blocks/database';
import {
  menu,
  type MenuConfig,
} from '@blocksuite/affine/components/context-menu';
import type { DatabaseRowTemplate } from '@blocksuite/affine/model';
import { untracked } from '@preact/signals-core';

import { settingsSubMenu, settingsToggle } from '../properties/menu-items';
import type { RowTemplateService } from './service';
import { isPresetVar } from './variables';

const asDatabase = (dataSource: DataSource) =>
  dataSource instanceof DatabaseBlockDataSource ? dataSource : undefined;

/** A preset as text, for the read only preset list. */
function presetText(
  dataSource: DatabaseBlockDataSource,
  propertyId: string,
  preset: unknown
): string {
  if (isPresetVar(preset)) {
    return preset.$var === 'today' ? 'Creation date' : 'Creator';
  }
  const type = dataSource.propertyTypeGet(propertyId);
  const meta = type ? dataSource.propertyMetaGet(type) : undefined;
  return (
    meta?.config.rawValue.toString({
      value: preset,
      data: dataSource.propertyDataGet(propertyId),
      dataSource,
    }) ?? String(preset)
  );
}

function manageTemplate(
  service: RowTemplateService,
  dataSource: DatabaseBlockDataSource,
  template: DatabaseRowTemplate
): MenuConfig {
  const model = dataSource.model;
  const current = () => service.template(model, template.id) ?? template;
  const presets = Object.entries(template.presets ?? {});
  const rows = dataSource.rows$.value.map(rowId => ({
    rowId,
    title:
      dataSource.cellValueGet(rowId, 'title')?.toString() || 'Untitled row',
  }));
  const varColumns = dataSource.properties$.value
    .map(id => ({ id, type: dataSource.propertyTypeGet(id) }))
    .filter(column => column.type === 'date' || column.type === 'member');
  const setVar = (
    propertyId: string,
    on: boolean,
    name: 'today' | 'creator'
  ) => {
    const next = { ...current().presets };
    if (on) next[propertyId] = { $var: name };
    else delete next[propertyId];
    service.setPresets(dataSource, template.id, next);
  };

  return settingsSubMenu({
    name: service.label(template),
    options: {
      title: { text: service.label(template) },
      items: [
        menu.group({
          items: [
            menu.input({
              initialValue: template.name ?? '',
              placeholder: `Name (${service.deps.docTitle(template.docId) ?? 'template title'})`,
              disableAutoFocus: true,
              onComplete: name => {
                service.update(model, template.id, {
                  name: name.trim() || undefined,
                });
              },
            }),
            menu.input({
              initialValue: template.title ?? '',
              placeholder: 'Row title, e.g. Meeting: {{today}}',
              disableAutoFocus: true,
              onComplete: title => {
                service.update(model, template.id, {
                  title: title.trim() || undefined,
                });
              },
            }),
          ],
        }),
        menu.group({
          items: [
            settingsToggle({
              name: 'Default template',
              read: () => service.list(model).defaultId === template.id,
              write: on => service.setDefault(model, on ? template.id : null),
            }),
            menu.action({
              name: 'Open template page',
              select: () => service.deps.openDoc(template.docId),
            }),
            menu.action({
              name: 'Move up',
              select: () => service.move(model, template.id, -1),
            }),
            menu.action({
              name: 'Move down',
              select: () => service.move(model, template.id, 1),
            }),
          ],
        }),
        menu.group({
          name: 'Presets',
          items: [
            ...presets.map(([propertyId, preset]) =>
              menu.action({
                name: `${dataSource.propertyNameGet(propertyId) || 'Removed column'}: ${presetText(dataSource, propertyId, preset)}`,
                select: () => false,
              })
            ),
            settingsSubMenu({
              name: 'Take presets from row...',
              options: {
                title: { text: 'Take presets from row' },
                items: rows.map(row =>
                  menu.action({
                    name: row.title,
                    select: () => {
                      service.setPresets(dataSource, template.id, {
                        ...service.presetsFromRow(dataSource, row.rowId),
                        ...Object.fromEntries(
                          Object.entries(current().presets).filter(
                            ([, value]) => isPresetVar(value)
                          )
                        ),
                      });
                    },
                  })
                ),
              },
            }),
            ...varColumns.map(column =>
              column.type === 'date'
                ? settingsToggle({
                    name: `${dataSource.propertyNameGet(column.id)}: use creation date`,
                    read: () => {
                      const preset = current().presets[column.id];
                      return isPresetVar(preset) && preset.$var === 'today';
                    },
                    write: on => setVar(column.id, on, 'today'),
                  })
                : settingsToggle({
                    name: `${dataSource.propertyNameGet(column.id)}: use creator`,
                    read: () => {
                      const preset = current().presets[column.id];
                      return isPresetVar(preset) && preset.$var === 'creator';
                    },
                    write: on => setVar(column.id, on, 'creator'),
                  })
            ),
            menu.action({
              name: 'Clear presets',
              hide: () => presets.length === 0,
              select: () => service.setPresets(dataSource, template.id, {}),
            }),
          ],
        }),
        menu.action({
          name: 'Remove template',
          class: { 'delete-item': true },
          select: () => service.remove(model, template.id),
        }),
      ],
    },
  });
}

function addTemplateMenu(
  service: RowTemplateService,
  dataSource: DatabaseBlockDataSource
): MenuConfig {
  const used = new Set(
    service.list(dataSource.model).templates.map(template => template.docId)
  );
  return settingsSubMenu({
    name: 'Add template...',
    options: {
      title: { text: 'Add template' },
      items: [
        menu.group({
          items: service.deps
            .templateDocs()
            .filter(doc => !used.has(doc.id))
            .map(doc =>
              menu.action({
                name: doc.title || 'Untitled',
                select: () => {
                  service.add(dataSource.model, doc.id);
                },
              })
            ),
        }),
        menu.action({
          name: 'New template',
          select: () => {
            const docId = service.deps.createTemplateDoc();
            service.add(dataSource.model, docId);
            service.deps.openDoc(docId);
          },
        }),
      ],
    },
  });
}

/**
 * Template choices for New, the kanban "+" and the center peek, built on
 * the menus of the data-view's `RowTemplateMenuProvider`.
 */
export function createRowTemplateMenu(
  service: RowTemplateService
): RowTemplateMenuProvider {
  return {
    hasTemplates: dataSource => {
      const database = asDatabase(dataSource);
      return !!database && service.list(database.model).templates.length > 0;
    },
    rowMenu: (dataSource, add) => {
      const database = asDatabase(dataSource);
      if (!database) return [];
      const { templates, defaultId } = untracked(() =>
        service.list(database.model)
      );
      return [
        menu.group({
          items: [
            ...templates.map(template =>
              menu.action({
                name:
                  template.id === defaultId
                    ? `${service.label(template)} (default)`
                    : service.label(template),
                select: () => {
                  service.withTemplate(template.id, add);
                },
              })
            ),
            menu.action({
              name: 'Empty',
              select: () => {
                service.withTemplate(null, add);
              },
            }),
          ],
        }),
        menu.group({
          items: [
            addTemplateMenu(service, database),
            settingsSubMenu({
              name: 'Manage templates...',
              options: {
                title: { text: 'Row templates' },
                items: templates.length
                  ? templates.map(template =>
                      manageTemplate(service, database, template)
                    )
                  : [
                      menu.action({
                        name: 'No templates yet',
                        select: () => false,
                      }),
                    ],
              },
            }),
          ],
        }),
      ];
    },
    peekActions: (dataSource, rowId, openDoc) => {
      const database = asDatabase(dataSource);
      if (!database) return [];
      return service.list(database.model).templates.map(template => ({
        name: service.label(template),
        select: () => {
          service
            .apply(database, rowId, template.id, { keepTitle: true })
            .then(docId => {
              if (docId) openDoc(docId);
            })
            .catch(console.error);
        },
      }));
    },
  };
}
