import { selectOptionColors } from '@blocksuite/affine/blocks/database';
import { cssVarV2 } from '@toeverything/theme/v2';

/**
 * Theme aware series colours for buckets without an option colour: the
 * calendar event colours, strong enough for line strokes, fills and text in
 * both themes.
 */
export const PALETTE = [
  cssVarV2('calendar/blue'),
  cssVarV2('calendar/green'),
  cssVarV2('calendar/orange'),
  cssVarV2('calendar/purple'),
  cssVarV2('calendar/red'),
  cssVarV2('calendar/teal'),
  cssVarV2('calendar/magenta'),
  cssVarV2('calendar/yellow'),
  cssVarV2('calendar/grey'),
];

/**
 * Tag option colours (current chip label variables and the older tag
 * variables) to the calendar colour of the same hue. Chip label colours are
 * tag backgrounds: pale in the light theme and dark in the dark theme.
 */
const SOLID = new Map(
  selectOptionColors.flatMap(({ oldColor, color, name }) => {
    const hue = name === 'White' ? 'grey' : name.toLowerCase();
    const solid = cssVarV2(`calendar/${hue}` as Parameters<typeof cssVarV2>[0]);
    return [
      [color, solid],
      [oldColor, solid],
    ];
  })
);

/** A drawable colour for an option colour; other colours as they are. */
export const solidColor = (color: string | undefined) =>
  color === undefined ? undefined : (SOLID.get(color) ?? color);

export const colorAt = (index: number, own?: string) =>
  solidColor(own) ?? PALETTE[index % PALETTE.length];
