import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { globalStyle, style } from '@vanilla-extract/css';

export const root = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  padding: '8px 0',
  fontSize: '14px',
  color: cssVarV2.text.primary,
});

export const toolbar = style({
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  flexWrap: 'wrap',
});

export const button = style({
  padding: '2px 10px',
  borderRadius: '6px',
  border: `1px solid ${cssVar('borderColor')}`,
  background: 'transparent',
  color: cssVarV2.text.primary,
  cursor: 'pointer',
  fontSize: '13px',
});

export const notice = style({
  fontSize: '12px',
  color: cssVarV2.text.secondary,
});

export const empty = style({
  padding: '32px 0',
  textAlign: 'center',
  color: cssVarV2.text.secondary,
});

export const chart = style({
  width: '100%',
  height: '360px',
});

export const settings = style({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  gap: '6px 12px',
  alignItems: 'center',
  padding: '10px 12px',
  borderRadius: '8px',
  border: `1px solid ${cssVar('borderColor')}`,
  background: cssVarV2.layer.background.secondary,
  maxWidth: '560px',
});

globalStyle(`${settings} select, ${settings} input[type="number"]`, {
  fontSize: '13px',
  padding: '2px 6px',
  borderRadius: '4px',
  border: `1px solid ${cssVar('borderColor')}`,
  background: cssVarV2.layer.background.primary,
  color: cssVarV2.text.primary,
});

export const label = style({
  color: cssVarV2.text.secondary,
  fontSize: '13px',
});

export const checks = style({
  display: 'flex',
  gap: '12px',
  flexWrap: 'wrap',
});

globalStyle(`${checks} input[type="checkbox"]`, {
  appearance: 'auto',
  display: 'inline-block',
  width: '14px',
  height: '14px',
  margin: 0,
  verticalAlign: 'middle',
  accentColor: cssVarV2.button.primary,
});
