import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const cellContainer = style({
  width: '100%',
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px',
  overflow: 'hidden',
  fontSize: '14px',
  lineHeight: '22px',
  color: cssVarV2.text.primary,
});

export const number = style({
  width: '100%',
  textAlign: 'right',
});

export const tag = style({
  padding: '0 6px',
  borderRadius: '4px',
  maxWidth: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  border: `1px solid ${cssVarV2.layer.insideBorder.blackBorder}`,
});

export const muted = style({
  color: cssVarV2.text.secondary,
});

export const error = style({
  color: cssVarV2.status.error,
  cursor: 'help',
});
