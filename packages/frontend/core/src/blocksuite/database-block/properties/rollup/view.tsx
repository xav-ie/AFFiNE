import { uniReactRoot } from '@affine/component';
import {
  type CellRenderProps,
  createIcon,
  type DataViewCellLifeCycle,
} from '@blocksuite/affine/blocks/database';
import { computed } from '@preact/signals-core';
import {
  forwardRef,
  type ForwardRefRenderFunction,
  type ReactNode,
  useImperativeHandle,
  useMemo,
} from 'react';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import {
  type RollupData,
  rollupData,
  rollupPropertyModelConfig,
  rollupText,
  type RollupValue,
  targetOptions,
} from './define';
import { rollupMenu } from './settings-menu';
import * as styles from './style.css';

type Props = CellRenderProps<RollupData, RollupValue, unknown>;

const RollupCellComponent: ForwardRefRenderFunction<
  DataViewCellLifeCycle,
  Props
> = ({ cell }, ref): ReactNode => {
  useImperativeHandle(
    ref,
    () => ({
      beforeEnterEditMode: () => false,
      beforeExitEditingMode: () => {},
      afterEnterEditingMode: () => {},
      focusCell: () => true,
      blurCell: () => true,
      forceUpdate: () => {},
    }),
    []
  );
  const view$ = useMemo(
    () =>
      computed(() => {
        const data = rollupData(cell.property.data$.value);
        const options = targetOptions(cell.view.manager.dataSource, data);
        return { value: cell.value$.value, data, options };
      }),
    [cell]
  );
  const { value, data, options } = useSignalValue(view$);

  if (!value || value.type === 'loading') {
    return <div className={styles.muted}>Loading...</div>;
  }
  if (value.type === 'error') {
    return (
      <div className={styles.error} title={value.message}>
        ⚠ {value.message}
      </div>
    );
  }
  if (value.type === 'list') {
    return (
      <div className={styles.cellContainer}>
        {value.value.map((id, index) => {
          const option = options?.find(option => option.id === id);
          return (
            <span
              key={`${id}:${index}`}
              className={styles.tag}
              style={option ? { backgroundColor: option.color } : undefined}
            >
              {option?.value ?? id}
            </span>
          );
        })}
      </div>
    );
  }
  return (
    <div
      className={value.type === 'number' ? styles.number : styles.cellContainer}
    >
      {rollupText(value, data, options)}
    </div>
  );
};

const RollupCell = forwardRef(RollupCellComponent);

export const rollupPropertyConfig =
  rollupPropertyModelConfig.createPropertyMeta({
    icon: createIcon('MathPanelIcon'),
    cellRenderer: {
      view: uniReactRoot.createUniComponent(RollupCell),
    },
    menu: rollupMenu,
  });
