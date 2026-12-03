import { uniReactRoot } from '@affine/component';
import {
  type CellRenderProps,
  createIcon,
  type DataViewCellLifeCycle,
} from '@blocksuite/affine/blocks/database';
import {
  forwardRef,
  type ForwardRefRenderFunction,
  type ReactNode,
  useImperativeHandle,
} from 'react';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import * as styles from '../rollup/style.css';
import {
  type FormulaCell,
  type FormulaData,
  formulaData,
  formulaPropertyModelConfig,
  formulaText,
} from './define';
import { toText } from './eval';
import { formulaMenu } from './settings-menu';
import { date } from './values';

type Props = CellRenderProps<FormulaData, FormulaCell, unknown>;

const FormulaCellComponent: ForwardRefRenderFunction<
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
  const value = useSignalValue(cell.value$);
  const data = useSignalValue(cell.property.data$);
  if (!value) {
    return null;
  }
  switch (value.type) {
    case 'error':
      return (
        <div className={styles.error} title={value.message}>
          ⚠ {value.message}
        </div>
      );
    case 'number':
      return (
        <div className={styles.number}>
          {formulaText(value, formulaData(data))}
        </div>
      );
    case 'boolean':
      return (
        <div className={styles.cellContainer}>{value.value ? '✓' : ''}</div>
      );
    case 'date':
      return (
        <div className={styles.cellContainer}>
          {value.value == null ? '' : toText(date(value.value))}
        </div>
      );
    case 'list':
      return (
        <div className={styles.cellContainer}>
          {value.value.map((item, index) => (
            <span key={`${item}:${index}`} className={styles.tag}>
              {item}
            </span>
          ))}
        </div>
      );
    default:
      return (
        <div
          className={styles.cellContainer}
          style={{ whiteSpace: 'pre-wrap' }}
        >
          {value.value}
        </div>
      );
  }
};

const FormulaCellView = forwardRef(FormulaCellComponent);

export const formulaPropertyConfig =
  formulaPropertyModelConfig.createPropertyMeta({
    icon: createIcon('TeXIcon'),
    cellRenderer: {
      view: uniReactRoot.createUniComponent(FormulaCellView),
    },
    menu: formulaMenu,
  });
