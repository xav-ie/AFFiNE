import type { Text } from '@blocksuite/affine/store';
import dayjs from 'dayjs';

/** What template variables resolve to for one row creation. */
export type TemplateVars = {
  now: number;
  creator: { id: string; name: string } | null;
  title: string;
};

export type PresetVar = { $var: 'today' | 'creator' };

export const isPresetVar = (value: unknown): value is PresetVar =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  ((value as PresetVar).$var === 'today' ||
    (value as PresetVar).$var === 'creator');

/**
 * A preset as the raw cell value to write: `today` is the start of today in
 * local time, `creator` the creating user as a member list. Undefined when it
 * resolves to nothing (no signed in user).
 */
export function resolvePreset(value: unknown, vars: TemplateVars): unknown {
  if (!isPresetVar(value)) return value;
  if (value.$var === 'today') return dayjs(vars.now).startOf('day').valueOf();
  return vars.creator ? [vars.creator.id] : undefined;
}

const PATTERN = /\{\{\s*(today|date|creator|title)\s*\}\}/g;

/** `{{today}}`, `{{date}}`, `{{creator}}` and `{{title}}` in `text`. */
export function substitute(text: string, vars: TemplateVars): string {
  return text.replace(PATTERN, (_, name: string) => {
    switch (name) {
      case 'today':
        return dayjs(vars.now).format('YYYY-MM-DD');
      case 'date':
        return dayjs(vars.now).format('MMMM D, YYYY');
      case 'creator':
        return vars.creator?.name ?? '';
      default:
        return vars.title;
    }
  });
}

/**
 * Substitutes variables inside the plain inserts of a rich text, keeping
 * each insert's attributes. Inline nodes (references, mentions) are kept.
 */
export function substituteInText(text: Text, vars: TemplateVars): void {
  const deltas = text.toDelta();
  let offset = 0;
  const edits: {
    index: number;
    length: number;
    insert: string;
    attributes?: Record<string, unknown>;
  }[] = [];
  for (const delta of deltas) {
    const insert = delta.insert;
    if (typeof insert !== 'string') continue;
    for (const match of insert.matchAll(PATTERN)) {
      edits.push({
        index: offset + (match.index ?? 0),
        length: match[0].length,
        insert: substitute(match[0], vars),
        attributes: delta.attributes as Record<string, unknown> | undefined,
      });
    }
    offset += insert.length;
  }
  for (const edit of edits.reverse()) {
    if (edit.insert) {
      text.replace(edit.index, edit.length, edit.insert, edit.attributes);
    } else {
      text.delete(edit.index, edit.length);
    }
  }
}
