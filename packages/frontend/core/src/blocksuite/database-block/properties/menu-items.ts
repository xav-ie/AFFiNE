import {
  menu,
  type MenuConfig,
} from '@blocksuite/affine/components/context-menu';
import { flip, offset, shift } from '@floating-ui/dom';
import { untracked } from '@preact/signals-core';

type SubMenuConfig = Parameters<typeof menu.subMenu>[0];

/** Keeps a settings popup next to its item and inside the viewport. */
export const SETTINGS_POPUP_MIDDLEWARE = [
  offset(4),
  flip({ fallbackPlacements: ['left-start', 'bottom-end', 'top-end'] }),
  shift({ padding: 8, crossAxis: true }),
];

/**
 * A settings submenu of a column menu. It opens on click, so moving the
 * pointer down through the stacked settings does not swap the open one, and
 * its popup stays inside the viewport.
 */
export const settingsSubMenu = (config: SubMenuConfig): MenuConfig =>
  menu.subMenu({
    ...config,
    openOnHover: false,
    middleware: SETTINGS_POPUP_MIDDLEWARE,
  });

/**
 * A check-marked item for an on and off setting. Its state is read from the
 * column data when the menu shows it and again when it is clicked, so a
 * change made since the menu opened (such as saving a formula) is kept.
 */
export const settingsToggle = (config: {
  name: string;
  read: () => boolean;
  write: (on: boolean) => void;
}): MenuConfig =>
  menu.action({
    name: config.name,
    isSelected: untracked(config.read),
    select: () => {
      config.write(!config.read());
    },
  });
