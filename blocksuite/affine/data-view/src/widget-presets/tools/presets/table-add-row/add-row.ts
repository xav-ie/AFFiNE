import {
  popMenu,
  popupTargetFromElement,
} from '@blocksuite/affine-components/context-menu';
import { unsafeCSSVarV2 } from '@blocksuite/affine-shared/theme';
import { IS_MOBILE } from '@blocksuite/global/env';
import { ArrowDownSmallIcon, PlusIcon } from '@blocksuite/icons/lit';
import { css, html, nothing } from 'lit';

import { RowTemplateMenuProviderIdentifier } from '../../../../core/row-template.js';
import { WidgetBase } from '../../../../core/widget/widget-base.js';

const styles = css`
  .new-record {
    font-weight: 500;
  }

  .new-record svg {
    font-size: 20px;
    color: ${unsafeCSSVarV2('icon/primary')};
  }

  .new-record-group {
    display: flex;
    align-items: center;
  }

  .new-record-templates svg {
    font-size: 16px;
    color: ${unsafeCSSVarV2('icon/primary')};
  }
`;

export class DataViewHeaderToolsAddRow extends WidgetBase {
  static override styles = styles;

  private readonly onAddNewRecord = () => {
    if (this.readonly$.value) return;
    this.dataViewLogic.addRow?.('start');
  };

  private readonly onOpenTemplates = (event: MouseEvent) => {
    if (this.readonly$.value) return;
    const dataSource = this.view.manager.dataSource;
    const provider = dataSource.serviceGet(RowTemplateMenuProviderIdentifier);
    if (!provider) return;
    popMenu(popupTargetFromElement(event.currentTarget as HTMLElement), {
      options: {
        items: provider.rowMenu(dataSource, () => {
          this.dataViewLogic.addRow?.('start');
        }),
      },
    });
  };

  private get readonly$() {
    return this.view.readonly$;
  }

  override render() {
    if (this.readonly$.value) {
      return;
    }
    return html`<div class="new-record-group">
      <data-view-component-button
        class="affine-database-toolbar-item new-record"
        .onClick="${this.onAddNewRecord}"
        .icon="${PlusIcon()}"
        .text="${
          IS_MOBILE
            ? html`<span style="font-weight: 500">New</span>`
            : html`<span style="font-weight: 500">New Record</span>`
        }"
      >
      </data-view-component-button>
      ${
        this.view.manager.dataSource.serviceGet(
          RowTemplateMenuProviderIdentifier
        )
          ? html`<data-view-component-button
              class="affine-database-toolbar-item new-record-templates"
              data-testid="new-record-templates"
              .onClick="${this.onOpenTemplates}"
              .icon="${ArrowDownSmallIcon()}"
            ></data-view-component-button>`
          : nothing
      }
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'data-view-header-tools-add-row': DataViewHeaderToolsAddRow;
  }
}
