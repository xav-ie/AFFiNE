import { computed, signal } from '@preact/signals-core';
import { afterEach, describe, expect, it } from 'vitest';

import type { Variable } from '../core/expression/types.js';
import { evalFilter } from '../core/filter/eval.js';
import { filterMatcher } from '../core/filter/filter-fn/matcher.js';
import {
  currentUserId$,
  ME,
  type MemberRef,
} from '../core/filter/filter-fn/member.js';
import { generateDefaultValues } from '../core/filter/generate-default-values.js';
import { literalItemsMatcher } from '../core/filter/literal/matcher.js';
import type { FilterGroup, SingleFilter } from '../core/filter/types.js';
import { t } from '../core/logical/type-presets.js';
import { FilterConditionView } from '../widget-presets/quick-setting-bar/filter/condition-view.js';

const names: Record<string, string> = { ada: 'Ada', grace: 'Grace' };
const userService = {
  currentUserInfo$: signal(null),
  userInfo$: (id: string) => signal(names[id] ? { id, name: names[id] } : null),
  isLoading$: () => signal(false),
  error$: () => signal(null),
  revalidateUserInfo: () => {},
};
const searches: string[] = [];
const userListService = {
  users$: signal([
    { id: 'ada', name: 'Ada' },
    { id: 'grace', name: 'Grace' },
  ]),
  isLoading$: signal(false),
  searchText$: signal(''),
  hasMore$: signal(false),
  loadMore: () => {},
  search: (text: string) => {
    searches.push(text);
  },
};
const membersType = t.array.instance(
  t.user.instance({ userService, userListService } as never)
);

const condition = (fn: string, value: MemberRef[]): SingleFilter => ({
  type: 'filter',
  left: { type: 'ref', name: 'members' },
  function: fn,
  args: [{ type: 'literal', value }],
});
const group = (filter: SingleFilter): FilterGroup => ({
  type: 'group',
  op: 'and',
  conditions: [filter],
});
const CONTAINS = 'x-member-contains-one-of';
const NOT_CONTAINS = 'x-member-does-not-contain-one-of';

const rows = {
  ada: ['ada'],
  both: ['ada', 'grace'],
  grace: ['grace'],
  none: [],
};
const matching = (filter: SingleFilter) =>
  Object.entries(rows)
    .filter(([, members]) => evalFilter(group(filter), { members }))
    .map(([name]) => name);

afterEach(() => {
  currentUserId$.value = undefined;
});

describe('member filters', () => {
  it('are offered for Members columns, beside is empty', () => {
    const names = filterMatcher
      .filterListBySelfType(membersType)
      .map(filter => filter.name);
    expect(names).toEqual(expect.arrayContaining([CONTAINS, NOT_CONTAINS]));
    expect(names).not.toContain('containsOneOf');
  });

  it('match user ids', () => {
    expect(matching(condition(CONTAINS, ['grace']))).toEqual(['both', 'grace']);
    expect(matching(condition(NOT_CONTAINS, ['grace']))).toEqual([
      'ada',
      'none',
    ]);
    expect(matching(condition(CONTAINS, []))).toEqual(Object.keys(rows));
  });

  it('resolve Me to whoever is signed in when the filter runs', () => {
    const filter = condition(CONTAINS, [ME]);
    currentUserId$.value = 'ada';
    expect(matching(filter)).toEqual(['ada', 'both']);
    currentUserId$.value = 'grace';
    expect(matching(filter)).toEqual(['both', 'grace']);
    currentUserId$.value = undefined;
    expect(matching(filter)).toEqual([]);
    expect(matching(condition(NOT_CONTAINS, [ME]))).toEqual(Object.keys(rows));
  });

  it('re-run a view when the signed in user changes', () => {
    const shown = computed(() => matching(condition(CONTAINS, [ME])));
    currentUserId$.value = 'ada';
    expect(shown.value).toEqual(['ada', 'both']);
    currentUserId$.value = 'grace';
    expect(shown.value).toEqual(['both', 'grace']);
  });

  it('give a new row the member a contains filter asks for', () => {
    expect(
      generateDefaultValues(group(condition(CONTAINS, ['grace'])), [])
    ).toEqual({ members: ['grace'] });
    currentUserId$.value = 'ada';
    expect(generateDefaultValues(group(condition(CONTAINS, [ME])), [])).toEqual(
      { members: ['ada'] }
    );
    expect(
      generateDefaultValues(group(condition(NOT_CONTAINS, ['grace'])), [])
    ).toEqual({});
  });

  it('are ignored by a client that does not know them', () => {
    expect(
      evalFilter(
        group({ ...condition(CONTAINS, ['x']), function: 'x-later' }),
        {
          members: [],
        }
      )
    ).toBe(true);
  });

  it('offer Me and the workspace members in the value picker', () => {
    const items = literalItemsMatcher.getItems(
      membersType,
      signal([ME]),
      () => {}
    );
    expect(items.length).toBeGreaterThan(0);
    expect(searches).toContain('');
  });
});

describe('member filter chip label', () => {
  if (!customElements.get('filter-condition-view')) {
    customElements.define('filter-condition-view', FilterConditionView);
  }

  const label = (filter: SingleFilter) => {
    const view = document.createElement(
      'filter-condition-view'
    ) as FilterConditionView;
    view.vars = signal<Variable[]>([
      {
        id: 'members',
        name: 'Assignee',
        type: membersType,
        propertyType: 'member',
      },
    ]);
    view.value = signal([filter]);
    view.index = 0;
    return view.text$.value;
  };

  it('names the members and Me', () => {
    expect(label(condition(CONTAINS, ['ada', ME]))).toBe('Assignee: Ada, Me');
    expect(label(condition(NOT_CONTAINS, ['grace']))).toBe(
      'Assignee: Not Grace'
    );
    expect(label(condition(CONTAINS, ['gone']))).toBe(
      'Assignee: Unknown member'
    );
  });
});
