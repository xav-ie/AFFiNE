import { signal } from '@preact/signals-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SelectGroupView } from '../core/group-by/renderer/select-group.js';
import type { TypeInstance } from '../core/logical/type.js';
import { t } from '../core/logical/type-presets.js';

const popMenu = vi.hoisted(() => vi.fn());

vi.mock('@blocksuite/affine-components/context-menu', async importOriginal => ({
  ...(await importOriginal<object>()),
  popMenu,
}));

if (!customElements.get('data-view-group-title-select-view')) {
  customElements.define('data-view-group-title-select-view', SelectGroupView);
}

const options = [
  { id: 'a', value: 'Alpha', color: 'red' },
  { id: 'b', value: 'Beta', color: 'blue' },
];

async function renderHeader(
  data: Record<string, unknown>,
  tType: TypeInstance,
  value: string
) {
  const updateData = vi.fn();
  const view = document.createElement(
    'data-view-group-title-select-view'
  ) as SelectGroupView;
  view.group = {
    value,
    tType,
    rows: [],
    property: { data$: signal(data), name$: signal('Column') },
    manager: { updateData },
  } as unknown as SelectGroupView['group'];
  view.readonly = false;
  document.body.append(view);
  await view.updateComplete;
  return { view, updateData };
}

function clickTag(view: SelectGroupView) {
  view
    .querySelector<HTMLElement>('.data-view-group-title-select-view')
    ?.click();
}

afterEach(() => {
  document.body.innerHTML = '';
  popMenu.mockClear();
});

describe('select group header', () => {
  it('select: shows the stored option and opens its edit menu', async () => {
    const { view } = await renderHeader(
      { options },
      t.tag.instance(options),
      'b'
    );
    expect(view.querySelector('.tag')?.textContent).toBe('Beta');
    expect(
      view.querySelector('.data-view-group-title-select-view.readonly')
    ).toBeNull();
    clickTag(view);
    expect(popMenu).toHaveBeenCalledTimes(1);
  });

  it('multi-select: shows the stored option and opens its edit menu', async () => {
    const { view } = await renderHeader(
      { options },
      t.array.instance(t.tag.instance(options)),
      'a'
    );
    expect(view.querySelector('.tag')?.textContent).toBe('Alpha');
    clickTag(view);
    expect(popMenu).toHaveBeenCalledTimes(1);
  });

  it('stored options win over the options on the type', async () => {
    const { view } = await renderHeader(
      { options },
      t.array.instance(
        t.tag.instance([{ id: 'a', value: 'Stale', color: 'red' }])
      ),
      'a'
    );
    expect(view.querySelector('.tag')?.textContent).toBe('Alpha');
  });

  it('a column without stored options takes the label from its type, read only', async () => {
    const rows = [{ id: 'row-1', value: 'B1', color: 'grey' }];
    const { view, updateData } = await renderHeader(
      { target: { docId: 'b', databaseId: 'db' }, limit: 'many' },
      t.array.instance(t.tag.instance(rows)),
      'row-1'
    );
    expect(view.querySelector('.tag')?.textContent).toBe('B1');
    expect(
      view.querySelector('.data-view-group-title-select-view.readonly')
    ).not.toBeNull();
    clickTag(view);
    expect(popMenu).not.toHaveBeenCalled();
    expect(updateData).not.toHaveBeenCalled();
  });

  it('an unknown value shows the empty group name', async () => {
    const { view } = await renderHeader(
      { options },
      t.tag.instance(options),
      'missing'
    );
    expect(view.textContent?.trim()).toBe('No Column');
  });
});
