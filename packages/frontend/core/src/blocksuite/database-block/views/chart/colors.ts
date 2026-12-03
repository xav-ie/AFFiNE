import { cssVarV2 } from '@toeverything/theme/v2';

/**
 * Theme aware series colours for buckets without an option colour: the
 * calendar event colours, strong enough for line strokes in both themes.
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

export const colorAt = (index: number, own?: string) =>
  own ?? PALETTE[index % PALETTE.length];
