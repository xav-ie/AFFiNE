import { menu } from '@blocksuite/affine-components/context-menu';
import { unsafeCSSVarV2 } from '@blocksuite/affine-shared/theme';
import { CheckBoxCheckSolidIcon, CheckBoxUnIcon } from '@blocksuite/icons/lit';
import { html } from 'lit';

import { t } from '../../logical/type-presets.js';
import { isMe, ME, memberName, type MemberRef } from '../filter-fn/member.js';
import {
  isSameRelativeDate,
  parseRelativeCount,
  relativeCountText,
  relativeDateLabel,
  relativeDatePresets,
} from '../relative-date.js';
import { createLiteral } from './create.js';
import type { LiteralItemsConfig } from './types.js';

export const allLiteralConfig: LiteralItemsConfig[] = [
  createLiteral({
    type: t.date.instance(),
    getItems: (_type, value, onChange) => {
      return [
        () => {
          return html` <date-picker
            .padding="${8}"
            .size="${20}"
            .value="${value.value}"
            .onChange="${(date: Date) => {
              onChange(date.getTime());
            }}"
          ></date-picker>`;
        },
      ];
    },
  }),
  createLiteral({
    type: t.relativeDate.instance(),
    getItems: (_type, value, onChange) => {
      const days = (direction: 'past' | 'next') =>
        menu.input({
          initialValue:
            value.value?.kind === 'days' && value.value.direction === direction
              ? relativeCountText(value.value)
              : '',
          placeholder:
            direction === 'past'
              ? 'Past N days, weeks, months or years'
              : 'Next N days, weeks, months or years',
          onChange: text => {
            const parsed = parseRelativeCount(text, direction);
            if (parsed) {
              onChange(parsed);
            }
          },
        });
      return [
        menu.group({
          items: relativeDatePresets.map(preset =>
            menu.action({
              name: relativeDateLabel(preset),
              isSelected: isSameRelativeDate(value.value, preset),
              select: () => {
                onChange(preset);
              },
            })
          ),
        }),
        menu.group({ items: [days('past'), days('next')] }),
      ];
    },
  }),
  createLiteral({
    type: t.boolean.instance(),
    getItems: (_type, _value, _onChange) => {
      return [
        // menu.action({
        //   name: 'Unchecked',
        //   isSelected: !value.value,
        //   select: () => {
        //     onChange(false);
        //     return false;
        //   },
        // }),
        // menu.action({
        //   name: 'Checked',
        //   isSelected: !!value.value,
        //   select: () => {
        //     onChange(true);
        //     return false;
        //   },
        // }),
      ];
    },
  }),
  createLiteral({
    type: t.string.instance(),
    getItems: (_type, value, onChange) => {
      return [
        menu.input({
          initialValue: value.value ?? '',
          onChange: onChange,
          placeholder: 'Type a value...',
        }),
      ];
    },
  }),
  createLiteral({
    type: t.number.instance(),
    getItems: (_type, value, onChange) => {
      return [
        menu.input({
          initialValue: value.value?.toString(10) ?? '',
          placeholder: 'Type a value...',
          onChange: text => {
            const number = Number.parseFloat(text);
            if (Number.isNaN(number)) {
              return;
            }
            onChange(number);
          },
        }),
      ];
    },
  }),
  createLiteral({
    type: t.array.instance(t.user.instance()),
    getItems: (type, value, onChange) => {
      const users = type.element.data?.userListService;
      users?.search('');
      const current = () => (value.value ?? []) as MemberRef[];
      const same = (a: MemberRef, b: MemberRef) =>
        a === b || (isMe(a) && isMe(b));
      const member = (ref: MemberRef, name: string) => {
        const selected = current().some(item => same(item, ref));
        return menu.action({
          name,
          prefix: selected
            ? CheckBoxCheckSolidIcon({ style: `color:#1E96EB` })
            : CheckBoxUnIcon(),
          select: () => {
            const list = current();
            onChange(
              (selected
                ? list.filter(item => !same(item, ref))
                : [...list, ref]) as string[]
            );
            return false;
          },
        });
      };
      return [
        menu.input({
          placeholder: 'Search members',
          disableAutoFocus: true,
          onChange: text => users?.search(text),
        }),
        menu.dynamic(() => {
          const listed = users?.users$.value ?? [];
          const listedIds = new Set(listed.map(user => user.id));
          // Picked members the current search does not list stay visible.
          const others = current().filter(
            (ref): ref is string =>
              typeof ref === 'string' && !listedIds.has(ref)
          );
          return [
            menu.group({
              items: [
                member(ME, 'Me'),
                ...others.map(id => member(id, memberName(type.element, id))),
                ...listed.map(user =>
                  member(
                    user.id,
                    ('name' in user && user.name) ||
                      memberName(type.element, user.id)
                  )
                ),
              ],
            }),
          ];
        }),
      ];
    },
  }),
  createLiteral({
    type: t.array.instance(t.tag.instance()),
    getItems: (type, value, onChange) => {
      const set = new Set(value.value);
      return [
        menu.group({
          items:
            type.element.data?.map(tag => {
              const selected = set.has(tag.id);
              const prefix = selected
                ? CheckBoxCheckSolidIcon({ style: `color:#1E96EB` })
                : CheckBoxUnIcon();
              return menu.action({
                name: tag.value,
                prefix,
                label: () =>
                  html`<span
                    style="
             background-color: ${tag.color};
             padding:0 8px;
             border-radius:4px;
             font-size: 14px;
             line-height: 22px;
             border:1px solid ${unsafeCSSVarV2('layer/insideBorder/border')};
"
                    >${tag.value}</span
                  >`,
                select: () => {
                  if (selected) {
                    set.delete(tag.id);
                  } else {
                    set.add(tag.id);
                  }
                  onChange([...set]);
                  return false;
                },
              });
            }) ?? [],
        }),
      ];
    },
  }),
  createLiteral({
    type: t.tag.instance(),
    getItems: (type, value, onChange) => {
      return [
        menu.group({
          items:
            type.data?.map(tag => {
              return menu.action({
                name: tag.value,
                label: () =>
                  html`<span
                    style="
             background-color: ${tag.color};
             padding:0 8px;
             border-radius:4px;
             font-size: 14px;
             line-height: 22px;
             border:1px solid ${unsafeCSSVarV2('layer/insideBorder/border')};
"
                    >${tag.value}</span
                  >`,
                isSelected: value.value === tag.id,
                select: () => {
                  onChange(tag.id);
                  return false;
                },
              });
            }) ?? [],
        }),
      ];
    },
  }),
];
