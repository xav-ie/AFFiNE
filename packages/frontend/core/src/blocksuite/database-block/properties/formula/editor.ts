import type { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database';
import { SignalWatcher } from '@blocksuite/affine/global/lit';
import { ShadowlessElement } from '@blocksuite/affine/std';
import { css, html, nothing } from 'lit';
import { property, query, state } from 'lit/decorators.js';

import {
  displayExpression,
  formulaData,
  prepareExpression,
  type PrepareResult,
} from './define';

/** The `prop("…` being typed right before the caret, if any. */
export function propPrefixAt(text: string, caret: number) {
  const match = /prop\(\s*["“]([^"”]*)$/.exec(text.slice(0, caret));
  if (!match) return;
  return { query: match[1], start: caret - match[1].length };
}

/**
 * Formula editor shown in the column menu: the expression with property
 * names, an inline error for what does not parse or resolve, completion of
 * property names inside `prop("`, and Save (also Ctrl or Cmd+Enter).
 */
export class FormulaEditor extends ShadowlessElement {
  static override styles = css`
    x-formula-editor {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
      box-sizing: border-box;
      padding: 4px;
    }
    x-formula-editor textarea {
      font-family: var(--affine-font-code-family, monospace);
      font-size: 13px;
      line-height: 20px;
      min-height: 80px;
      resize: vertical;
      padding: 6px 8px;
      border-radius: 4px;
      border: 1px solid var(--affine-border-color);
      background: var(--affine-background-primary-color);
      color: var(--affine-text-primary-color);
      outline: none;
    }
    x-formula-editor textarea:focus {
      border-color: var(--affine-primary-color);
    }
    x-formula-editor .x-formula-error {
      color: var(--affine-error-color);
      font-size: 12px;
      line-height: 18px;
    }
    x-formula-editor .x-formula-suggestions {
      display: flex;
      flex-direction: column;
      max-height: 160px;
      overflow: auto;
      border: 1px solid var(--affine-border-color);
      border-radius: 4px;
    }
    x-formula-editor .x-formula-suggestion {
      padding: 2px 8px;
      font-size: 13px;
      cursor: pointer;
    }
    x-formula-editor .x-formula-suggestion.active,
    x-formula-editor .x-formula-suggestion:hover {
      background: var(--affine-hover-color);
    }
    x-formula-editor .x-formula-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--affine-text-secondary-color);
    }
    x-formula-editor button {
      padding: 2px 12px;
      border-radius: 4px;
      border: 1px solid var(--affine-border-color);
      background: var(--affine-primary-color);
      color: var(--affine-white);
      cursor: pointer;
    }
    x-formula-editor button:disabled {
      opacity: 0.5;
      cursor: default;
    }
  `;

  @property({ attribute: false })
  accessor dataSource!: DatabaseBlockDataSource;

  @property({ attribute: false })
  accessor propertyId!: string;

  @state()
  accessor source = '';

  @state()
  accessor result: PrepareResult | undefined;

  @state()
  accessor suggestions: string[] = [];

  @state()
  accessor active = 0;

  @state()
  accessor saved = false;

  @query('textarea')
  accessor textarea!: HTMLTextAreaElement;

  override connectedCallback() {
    super.connectedCallback();
    this.source = displayExpression(
      this.dataSource,
      formulaData(this.dataSource.propertyDataGet(this.propertyId)).expression
    );
    this.check();
  }

  override firstUpdated() {
    // The menu focuses its search box one frame after it opens.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.textarea.focus();
        this.textarea.setSelectionRange(this.source.length, this.source.length);
      });
    });
  }

  private check() {
    this.result = this.source.trim()
      ? prepareExpression(this.dataSource, this.propertyId, this.source)
      : { ok: true, expression: '' };
  }

  private propertyNames() {
    return this.dataSource.properties$.value
      .filter(id => id !== this.propertyId)
      .map(id => this.dataSource.propertyNameGet(id));
  }

  private updateSuggestions() {
    const prefix = propPrefixAt(this.source, this.textarea.selectionStart);
    if (!prefix) {
      this.suggestions = [];
      return;
    }
    const query = prefix.query.toLowerCase();
    this.suggestions = this.propertyNames().filter(name =>
      name.toLowerCase().includes(query)
    );
    this.active = 0;
  }

  private readonly onInput = () => {
    this.source = this.textarea.value;
    this.saved = false;
    this.check();
    this.updateSuggestions();
  };

  private complete(name: string) {
    const caret = this.textarea.selectionStart;
    const prefix = propPrefixAt(this.source, caret);
    if (!prefix) return;
    const after = this.source.slice(caret).replace(/^[^"”)]*["”]?\)?/, '');
    const inserted = `${name}")`;
    this.source = this.source.slice(0, prefix.start) + inserted + after;
    this.textarea.value = this.source;
    const position = prefix.start + inserted.length;
    this.textarea.setSelectionRange(position, position);
    this.textarea.focus();
    this.suggestions = [];
    this.check();
  }

  private save() {
    this.check();
    if (!this.result?.ok) return;
    this.dataSource.propertyDataSet(this.propertyId, {
      ...formulaData(this.dataSource.propertyDataGet(this.propertyId)),
      expression: this.result.expression,
    });
    this.saved = true;
    // Close the editor's popup so the column menu under it takes clicks.
    (
      this.closest('affine-menu') as { menu?: { close(): void } } | null
    )?.menu?.close();
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    // The menu handles arrow keys, Enter and Escape for its own items.
    event.stopPropagation();
    if (this.suggestions.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.active =
          (this.active + step + this.suggestions.length) %
          this.suggestions.length;
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        this.complete(this.suggestions[this.active]);
        return;
      }
      if (event.key === 'Escape') {
        this.suggestions = [];
        return;
      }
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.save();
    }
  };

  private renderError() {
    const result = this.result;
    if (!result || result.ok) return nothing;
    const line = this.source.slice(0, result.start).split('\n');
    const where =
      this.source.trim() && result.start < this.source.length
        ? ` (line ${line.length}, column ${(line.at(-1)?.length ?? 0) + 1})`
        : '';
    return html`<div class="x-formula-error">${result.message}${where}</div>`;
  }

  override render() {
    return html`
      <textarea
        spellcheck="false"
        placeholder='if(prop("Done"), "✅", "⏳")'
        .value=${this.source}
        @input=${this.onInput}
        @click=${() => this.updateSuggestions()}
        @keydown=${this.onKeyDown}
      ></textarea>
      ${
        this.suggestions.length
          ? html`<div class="x-formula-suggestions">
              ${this.suggestions.map(
                (name, i) =>
                  html`<div
                    class="x-formula-suggestion ${
                      i === this.active ? 'active' : ''
                    }"
                    @mousedown=${(event: MouseEvent) => {
                      event.preventDefault();
                      this.complete(name);
                    }}
                  >
                    ${name}
                  </div>`
              )}
            </div>`
          : nothing
      }
      ${this.renderError()}
      <div class="x-formula-actions">
        <span>${this.saved ? 'Saved' : 'Ctrl+Enter to save'}</span>
        <button
          ?disabled=${!this.result?.ok}
          @click=${(event: MouseEvent) => {
            event.stopPropagation();
            this.save();
          }}
        >
          Save
        </button>
      </div>
    `;
  }
}

const PREVIEW_LENGTH = 24;

/** The column's formula, as names, in the Formula menu item; live. */
export class FormulaPreview extends SignalWatcher(ShadowlessElement) {
  @property({ attribute: false })
  accessor dataSource!: DatabaseBlockDataSource;

  @property({ attribute: false })
  accessor propertyId!: string;

  override render() {
    const preview = displayExpression(
      this.dataSource,
      formulaData(this.dataSource.propertyDataGet(this.propertyId)).expression
    );
    return html`<div
      style="color: var(--affine-text-secondary-color);font-size: 14px;max-width: 160px;overflow: hidden;text-overflow: ellipsis;white-space: nowrap;"
    >
      ${
        preview
          ? preview.length > PREVIEW_LENGTH
            ? `${preview.slice(0, PREVIEW_LENGTH)}…`
            : preview
          : 'Empty'
      }
    </div>`;
  }
}

if (!customElements.get('x-formula-preview')) {
  customElements.define('x-formula-preview', FormulaPreview);
}

if (!customElements.get('x-formula-editor')) {
  customElements.define('x-formula-editor', FormulaEditor);
}

declare global {
  interface HTMLElementTagNameMap {
    'x-formula-editor': FormulaEditor;
    'x-formula-preview': FormulaPreview;
  }
}
