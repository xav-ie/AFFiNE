import { notify } from '@affine/component';
import { AuthService } from '@affine/core/modules/cloud';
import { DocsService } from '@affine/core/modules/doc';
import { TemplateDocService } from '@affine/core/modules/template-doc';
import { WorkbenchService } from '@affine/core/modules/workbench';
import type { FrameworkProvider } from '@toeverything/infra';

import { RowTemplateService } from './service';

const services = new WeakMap<FrameworkProvider, RowTemplateService>();

/** The row template service of a workspace's framework, created once. */
export function getRowTemplateService(
  framework: FrameworkProvider
): RowTemplateService {
  let service = services.get(framework);
  if (!service) {
    const docs = () => framework.get(DocsService);
    service = new RowTemplateService({
      duplicate: (templateDocId, targetDocId) =>
        docs().duplicateFromTemplate(templateDocId, targetDocId),
      currentUser: () => {
        const account =
          framework.getOptional(AuthService)?.session.account$.value;
        return account ? { id: account.id, name: account.label } : null;
      },
      templateDocs: () =>
        framework
          .get(TemplateDocService)
          .list.getTemplateDocs()
          .map(doc => ({ id: doc.id, title: doc.title$.value })),
      createTemplateDoc: () => {
        const record = docs().createDoc();
        record.setProperty('isTemplate', true);
        return record.id;
      },
      openDoc: docId => {
        framework.get(WorkbenchService).workbench.openDoc(docId);
      },
      docTitle: docId => docs().list.doc$(docId).value?.title$.value,
      notify: message => {
        notify.error({ title: 'Row template', message });
      },
    });
    services.set(framework, service);
  }
  return service;
}

export { RowTemplateService } from './service';
