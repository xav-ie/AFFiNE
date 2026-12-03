import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const cellContainer = style({
  width: '100%',
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px',
  overflow: 'hidden',
});

export const chip = style({
  display: 'flex',
  alignItems: 'center',
  gap: '4px',
  maxWidth: '100%',
  padding: '0 6px',
  borderRadius: '4px',
  fontSize: '14px',
  lineHeight: '22px',
  color: cssVarV2.text.primary,
  backgroundColor: cssVarV2.layer.background.secondary,
  border: `1px solid ${cssVarV2.layer.insideBorder.blackBorder}`,
});

export const chipLabel = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const mutedChip = style([
  chip,
  {
    color: cssVarV2.text.secondary,
    backgroundColor: 'transparent',
    borderStyle: 'dashed',
  },
]);

export const deleteIcon = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '16px',
  height: '16px',
  fontSize: '12px',
  cursor: 'pointer',
  borderRadius: '2px',
  color: cssVarV2.icon.primary,
  ':hover': {
    backgroundColor: cssVarV2.layer.background.tertiary,
  },
});

export const removedAction = style({
  cursor: 'pointer',
  textDecoration: 'underline',
});

export const popoverContent = style({
  padding: '0',
});

export const picker = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  padding: '8px',
  width: '260px',
});

export const pickerInputContainer = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px',
  padding: '4px',
  borderRadius: '4px',
  alignItems: 'center',
  border: `1px solid ${cssVarV2.layer.insideBorder.blackBorder}`,
  ':focus-within': {
    borderColor: cssVarV2.layer.insideBorder.primaryBorder,
    boxShadow: cssVar('activeShadow'),
  },
});

export const pickerInput = style({
  flex: '1',
  minWidth: '100px',
  border: 'none',
  outline: 'none',
  backgroundColor: 'transparent',
  fontSize: '14px',
  lineHeight: '22px',
  padding: '0',
  color: cssVarV2.text.primary,
});

export const pickerList = style({
  display: 'flex',
  flexDirection: 'column',
  maxHeight: '300px',
  overflow: 'auto',
});

export const pickerItem = style({
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '4px 8px',
  borderRadius: '4px',
  cursor: 'pointer',
  fontSize: '14px',
  lineHeight: '22px',
  color: cssVarV2.text.primary,
  ':hover': {
    backgroundColor: cssVarV2.layer.background.hoverOverlay,
  },
});

export const pickerItemLabel = style({
  flex: '1',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const pickerEmpty = style({
  padding: '4px 8px',
  fontSize: '14px',
  color: cssVarV2.text.secondary,
});
