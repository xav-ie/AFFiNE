import {
  effects,
  menu,
  popMenu,
  popupTargetFromElement,
} from '@blocksuite/affine-components/context-menu';
import { html } from 'lit';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

beforeAll(() => {
  if (!customElements.get('affine-menu')) {
    effects();
  }
});

afterEach(() => {
  document.body.innerHTML = '';
});

function open(items: Parameters<typeof popMenu>[1]['options']['items']) {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  return popMenu(popupTargetFromElement(anchor), { options: { items } });
}

/** The events a real mouse click on `target` produces, in order. */
function pointerClick(target: HTMLElement, x = 0, y = 0) {
  const init = { bubbles: true, composed: true, clientX: x, clientY: y };
  target.dispatchEvent(new PointerEvent('pointerdown', init));
  target.dispatchEvent(new MouseEvent('mousedown', init));
  target.focus();
  target.dispatchEvent(new PointerEvent('pointerup', init));
  target.dispatchEvent(new MouseEvent('mouseup', init));
  target.dispatchEvent(new MouseEvent('click', init));
}

describe('menus with embedded editors', () => {
  it('a textarea inside a menu keeps focus after a click', async () => {
    open([() => html`<textarea class="embedded"></textarea>`]);
    await frame();
    await frame();
    const textarea = document.querySelector<HTMLTextAreaElement>('.embedded')!;
    pointerClick(textarea);
    await frame();
    expect(document.activeElement).toBe(textarea);
  });

  it('a click elsewhere in the menu still focuses its search box', async () => {
    open([menu.action({ name: 'Item', select: () => false })]);
    await frame();
    await frame();
    const body = document.querySelector<HTMLElement>('.affine-menu-body')!;
    pointerClick(body);
    expect(
      document.activeElement?.classList.contains('affine-menu-search')
    ).toBe(true);
  });
});

describe('click-only submenus', () => {
  const openSubMenu = async () => {
    open([
      menu.subMenu({
        name: 'Settings',
        openOnHover: false,
        options: { items: [() => html`<textarea class="inner"></textarea>`] },
      }),
      menu.subMenu({
        name: 'Hover',
        options: { items: [menu.action({ name: 'Inner', select: () => {} })] },
      }),
    ]);
    await frame();
    const item = document.querySelector<HTMLElement>('affine-menu-sub-menu')!;
    item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await frame();
  };

  it('a click outside both menus closes the parent too', async () => {
    await openSubMenu();
    expect(document.querySelectorAll('affine-menu')).toHaveLength(2);
    const modal = document
      .querySelector('.inner')!
      .closest('affine-menu')!.parentElement!;
    modal.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        clientX: 5000,
        clientY: 5000,
      })
    );
    await frame();
    expect(document.querySelectorAll('affine-menu')).toHaveLength(0);
  });

  it('a click on the parent menu closes only the submenu', async () => {
    await openSubMenu();
    const modal = document
      .querySelector('.inner')!
      .closest('affine-menu')!.parentElement!;
    const parent = document
      .querySelector('affine-menu')!
      .getBoundingClientRect();
    modal.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        clientX: parent.left,
        clientY: parent.top,
      })
    );
    await frame();
    expect(document.querySelectorAll('affine-menu')).toHaveLength(1);
  });

  it('hovering a click-only item closes a hover submenu that is open', async () => {
    await openSubMenu();
    const [settings, hover] = Array.from(
      document.querySelectorAll<HTMLElement>('affine-menu-sub-menu')
    ) as [HTMLElement, HTMLElement];
    // close the click-only popup, then open the hover one
    settings.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise(resolve => setTimeout(resolve, 120));
    hover.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    expect(document.querySelectorAll('affine-menu').length).toBeGreaterThan(1);
    settings.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    expect(document.querySelectorAll('affine-menu')).toHaveLength(1);
  });
});
