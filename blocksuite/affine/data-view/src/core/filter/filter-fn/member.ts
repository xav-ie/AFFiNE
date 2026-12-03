import { signal } from '@preact/signals-core';

import { ct } from '../../logical/composite-type.js';
import type { DataTypeOf } from '../../logical/data-type.js';
import { t } from '../../logical/type-presets.js';
import { tRef, tVar } from '../../logical/type-variable.js';
import { createFilter } from './create.js';

/** "Me" in a member filter: whoever is signed in when the filter runs. */
export const ME = { $var: 'me' } as const;

/** A member filter value item: a user id, or {@link ME}. */
export type MemberRef = string | typeof ME;

export const isMe = (ref: unknown): ref is typeof ME =>
  typeof ref === 'object' &&
  ref !== null &&
  (ref as { $var?: unknown }).$var === ME.$var;

/**
 * The signed in user's id, set by the app. Read when a filter runs, so one
 * "Me" view shows each person their own rows.
 */
export const currentUserId$ = signal<string | undefined>(undefined);

/** User ids of a filter value, "Me" resolved; nothing for "Me" signed out. */
export function resolveMembers(refs: readonly unknown[]): string[] {
  return refs.flatMap(ref => {
    if (typeof ref === 'string') return [ref];
    if (isMe(ref)) {
      const me = currentUserId$.value;
      return me ? [me] : [];
    }
    return [];
  });
}

/** A user's display name through the column type's user service. */
export function memberName(
  type: DataTypeOf<typeof t.user> | undefined,
  id: string
): string {
  const info = type?.data?.userService.userInfo$(id).value;
  if (!info) return 'Unknown member';
  if ('removed' in info && info.removed) return 'Deleted user';
  return ('name' in info && info.name) || 'Unnamed';
}

/** Chip text: member names, "Me" for the variable. */
export function membersToString(
  refs: readonly unknown[],
  type: DataTypeOf<typeof t.user> | undefined
): string {
  return refs
    .flatMap(ref =>
      isMe(ref)
        ? ['Me']
        : typeof ref === 'string'
          ? [memberName(type, ref)]
          : []
    )
    .join(', ');
}

const memberName_ = 'member' as const;

/**
 * Filters for Members columns (array of users). The value is a list of user
 * ids and {@link ME}; an empty list matches every row, as the tag filters do.
 */
export const memberFilter = [
  createFilter({
    name: 'x-member-contains-one-of',
    vars: [tVar(memberName_, t.user.instance())] as const,
    self: ct.array.instance(tRef(memberName_)),
    args: [ct.array.instance(tRef(memberName_))] as const,
    label: 'Contains one of',
    shortString: v =>
      v ? `: ${membersToString(v.value, v.type.element)}` : undefined,
    impl: (self, value) => {
      if (!value.length) return true;
      const ids = resolveMembers(value);
      return !!self && ids.some(id => self.includes(id));
    },
    defaultValue: args => {
      const [first] = resolveMembers(args[0]);
      return first ? [first] : undefined;
    },
  }),
  createFilter({
    name: 'x-member-does-not-contain-one-of',
    vars: [tVar(memberName_, t.user.instance())] as const,
    self: ct.array.instance(tRef(memberName_)),
    args: [ct.array.instance(tRef(memberName_))] as const,
    label: 'Does not contain one of',
    shortString: v =>
      v ? `: Not ${membersToString(v.value, v.type.element)}` : undefined,
    impl: (self, value) => {
      if (!value.length) return true;
      const ids = resolveMembers(value);
      return !self || ids.every(id => !self.includes(id));
    },
  }),
];
