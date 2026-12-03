import { Popover, uniReactRoot } from '@affine/component';
import {
  type Cell,
  type CellRenderProps,
  createIcon,
  type DataViewCellLifeCycle,
} from '@blocksuite/affine/blocks/database';
import { computed, type ReadonlySignal, signal } from '@preact/signals-core';
import {
  type ChangeEvent,
  forwardRef,
  type ForwardRefRenderFunction,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import {
  liveRelationIds,
  type RelationData,
  relationData,
  type RelationIds,
  relationPropertyModelConfig,
  resolveTarget,
} from './define';
import {
  type MirrorData,
  mirrorState,
  relationMirrorPropertyModelConfig,
} from './mirror-define';
import { relationMenu } from './settings-menu';
import * as styles from './style.css';
import { rowOptions } from './titles';

type Option = { id: string; value: string };

type CellState =
  | { status: 'ready'; options: Option[] }
  | { status: 'loading' }
  | { status: 'missing'; label: string; onDelete?: () => void };

const MISSING_LABELS = {
  'doc-deleted': 'Target doc deleted',
  'doc-trashed': 'Target doc in trash',
  'block-missing': 'Target database removed',
} as const;

/** What a relation or mirror cell shows and how it writes. */
class RelationCellManager {
  constructor(
    readonly state$: ReadonlySignal<CellState>,
    readonly ids$: ReadonlySignal<RelationIds>,
    readonly limit$: ReadonlySignal<RelationData['limit']>,
    private readonly cell: Cell<RelationIds, RelationIds, any>
  ) {}

  search$ = signal('');

  titles$ = computed(() => {
    const state = this.state$.value;
    const options = state.status === 'ready' ? state.options : [];
    return new Map(options.map(option => [option.id, option.value]));
  });

  filtered$ = computed(() => {
    const state = this.state$.value;
    if (state.status !== 'ready') {
      return [];
    }
    const query = this.search$.value.trim().toLowerCase();
    return query
      ? state.options.filter(option =>
          option.value.toLowerCase().includes(query)
        )
      : state.options;
  });

  get readonly() {
    return this.cell.property.readonly$.value;
  }

  toggle = (id: string) => {
    const ids = this.ids$.value;
    if (ids.includes(id)) {
      this.cell.valueSet(ids.filter(v => v !== id));
    } else if (this.limit$.value === 'one') {
      this.cell.valueSet([id]);
    } else {
      this.cell.valueSet([...ids, id]);
    }
  };
}

const Chips = ({
  manager,
  onRemove,
}: {
  manager: RelationCellManager;
  onRemove?: (id: string) => void;
}) => {
  const state = useSignalValue(manager.state$);
  const ids = useSignalValue(manager.ids$);
  const titles = useSignalValue(manager.titles$);
  if (state.status === 'loading') {
    return <div className={styles.mutedChip}>Loading...</div>;
  }
  if (state.status === 'missing') {
    return (
      <div className={styles.mutedChip}>
        <span className={styles.chipLabel}>{state.label}</span>
        {state.onDelete ? (
          <span
            className={styles.removedAction}
            onClick={e => {
              e.stopPropagation();
              state.onDelete?.();
            }}
          >
            Delete
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <>
      {ids.map(id => (
        <div key={id} className={styles.chip}>
          <span className={styles.chipLabel}>{titles.get(id)}</span>
          {onRemove ? (
            <span
              className={styles.deleteIcon}
              onClick={e => {
                e.stopPropagation();
                onRemove(id);
              }}
            >
              ✕
            </span>
          ) : null}
        </div>
      ))}
    </>
  );
};

const RowPicker = ({
  manager,
  onClose,
}: {
  manager: RelationCellManager;
  onClose: () => void;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const ids = useSignalValue(manager.ids$);
  const filtered = useSignalValue(manager.filtered$);
  const search = useSignalValue(manager.search$);
  const state = useSignalValue(manager.state$);

  useEffect(() => {
    manager.search$.value = '';
    inputRef.current?.focus();
  }, [manager]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = manager.filtered$.value[0];
      if (first) {
        manager.toggle(first.id);
        manager.search$.value = '';
      }
    } else if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'Backspace' && manager.search$.value === '') {
      const last = manager.ids$.value.at(-1);
      if (last) {
        manager.toggle(last);
      }
    }
  };

  return (
    <div
      data-peek-view-wrapper="true"
      className={styles.picker}
      onClick={() => inputRef.current?.focus()}
    >
      <div className={styles.pickerInputContainer}>
        <Chips manager={manager} onRemove={manager.toggle} />
        <input
          ref={inputRef}
          className={styles.pickerInput}
          placeholder={ids.length ? '' : 'Search rows...'}
          value={search}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            manager.search$.value = e.target.value;
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className={styles.pickerList}>
        {state.status !== 'ready' ? null : filtered.length === 0 ? (
          <div className={styles.pickerEmpty}>No rows</div>
        ) : (
          filtered.map(option => (
            <div
              key={option.id}
              className={styles.pickerItem}
              onClick={e => {
                e.stopPropagation();
                manager.toggle(option.id);
              }}
            >
              <span className={styles.pickerItemLabel}>{option.value}</span>
              {ids.includes(option.id) ? '✓' : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

const createRelationCell = (
  createManager: (
    props: CellRenderProps<any, RelationIds, RelationIds>
  ) => RelationCellManager
) => {
  const RelationCellComponent: ForwardRefRenderFunction<
    DataViewCellLifeCycle,
    CellRenderProps<any, RelationIds, RelationIds>
  > = (props, ref): ReactNode => {
    const manager = useMemo(
      () => createManager(props), // oxlint-disable-line react-hooks-js/preserve-manual-memoization
      [] // oxlint-disable-line react/exhaustive-deps
    );
    useImperativeHandle(
      ref,
      () => ({
        beforeEnterEditMode: () => !manager.readonly,
        beforeExitEditingMode: () => {},
        afterEnterEditingMode: () => {},
        focusCell: () => true,
        blurCell: () => true,
        forceUpdate: () => {},
      }),
      [manager]
    );
    const isEditing = useSignalValue(props.isEditing$);
    const state = useSignalValue(manager.state$);
    return (
      <div style={{ overflow: 'hidden' }}>
        <Popover
          open={isEditing && state.status === 'ready'}
          onOpenChange={open => props.selectCurrentCell(open)}
          contentOptions={{ className: styles.popoverContent }}
          content={
            <RowPicker
              manager={manager}
              onClose={() => props.selectCurrentCell(false)}
            />
          }
        >
          <div></div>
        </Popover>
        <div className={styles.cellContainer}>
          <Chips manager={manager} />
        </div>
      </div>
    );
  };
  return forwardRef(RelationCellComponent);
};

const RelationCell = createRelationCell(({ cell }) => {
  const dataSource = cell.view.manager.dataSource;
  const data$ = computed(() => cell.property.data$.value);
  const state$ = computed<CellState>(() => {
    const target = resolveTarget(dataSource, data$.value);
    if (!target) {
      return { status: 'missing', label: 'No target database' };
    }
    if (target.status === 'ready') {
      return { status: 'ready', options: rowOptions(target.model) };
    }
    if (target.status === 'loading') {
      return target;
    }
    return { status: 'missing', label: MISSING_LABELS[target.reason] };
  });
  return new RelationCellManager(
    state$,
    computed(() =>
      liveRelationIds(dataSource, data$.value, cell.value$.value ?? [])
    ),
    computed(() => relationData(data$.value).limit),
    cell
  );
});

const RelationMirrorCell = createRelationCell(({ cell }) => {
  const dataSource = cell.view.manager.dataSource;
  const state$ = computed<CellState>(() => {
    const state = mirrorState(
      dataSource,
      cell.property.data$.value as MirrorData
    );
    if (state.status === 'ready') {
      return { status: 'ready', options: rowOptions(state.owner.model) };
    }
    if (state.status === 'loading') {
      return state;
    }
    return {
      status: 'missing',
      label: 'Relation removed',
      onDelete: () => cell.property.delete?.(),
    };
  });
  return new RelationCellManager(
    state$,
    computed(() => cell.value$.value ?? []),
    signal('many'),
    cell
  );
});

export const relationPropertyConfig =
  relationPropertyModelConfig.createPropertyMeta({
    icon: createIcon('DualLinkIcon'),
    cellRenderer: {
      view: uniReactRoot.createUniComponent(RelationCell),
    },
    menu: relationMenu,
  });

export const relationMirrorPropertyConfig =
  relationMirrorPropertyModelConfig.createPropertyMeta({
    icon: createIcon('LinkIcon'),
    cellRenderer: {
      view: uniReactRoot.createUniComponent(RelationMirrorCell),
    },
  });
