import { useMemo } from 'react';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import type { GroupedFn, Order } from './data';
import type { ChartSettings, ChartSingleView, ChartType } from './define';
import * as styles from './style.css';

const CHART_TYPES: [ChartType, string][] = [
  ['bar', 'Bar'],
  ['bar-horizontal', 'Horizontal bar'],
  ['line', 'Line'],
  ['area', 'Area'],
  ['pie', 'Pie'],
  ['donut', 'Donut'],
];

const Y_FNS: [GroupedFn, string][] = [
  ['count', 'Count rows'],
  ['sum', 'Sum'],
  ['average', 'Average'],
  ['median', 'Median'],
  ['min', 'Min'],
  ['max', 'Max'],
  ['count_values', 'Count values'],
  ['count_unique', 'Count unique values'],
];

const ORDERS: [Order, string][] = [
  ['key', 'By X'],
  ['value-desc', 'By value, high to low'],
  ['value-asc', 'By value, low to high'],
  ['view', 'By the view sort'],
];

/** The X choice for one point per row, beside the column ids. */
const EACH_ROW = '__rows__';

const GRANULARITY: Record<string, string> = {
  'date-relative': 'Relative',
  'date-day': 'Day',
  'date-week-mon': 'Week (Monday)',
  'date-week-sun': 'Week (Sunday)',
  'date-month': 'Month',
  'date-year': 'Year',
};

/** The chart's settings, stored in the view data. */
export const ChartSettingsPanel = ({ view }: { view: ChartSingleView }) => {
  const settings = useSignalValue(view.chart$);
  const properties = useSignalValue(view.propertiesRaw$);
  const numberColumns = useSignalValue(view.numberColumns$);
  const readonly = useSignalValue(view.readonly$);
  const update = (patch: Partial<ChartSettings>) => view.chartUpdate(patch);

  const groupable = useMemo(
    () =>
      properties
        .filter(property => view.groupConfigsFor(property.id).length)
        .map(property => ({ id: property.id, name: property.name$.value })),
    [properties, view]
  );
  const groupBy = settings.x?.mode === 'group' ? settings.x.groupBy : null;
  const perRow = settings.x?.mode === 'rows' ? settings.x : null;
  const granularities = groupBy
    ? view
        .groupConfigsFor(groupBy.columnId)
        .filter(config => GRANULARITY[config.name])
    : [];
  const isPie = settings.type === 'pie' || settings.type === 'donut';
  const isLine = settings.type === 'line' || settings.type === 'area';
  const yColumn = 'columnId' in settings.y ? settings.y.columnId : '';
  const yColumnSelect = (
    <select
      value={yColumn}
      onChange={e =>
        settings.y.fn !== 'count' &&
        update({ y: { fn: settings.y.fn, columnId: e.target.value } })
      }
    >
      {numberColumns.map(property => (
        <option key={property.id} value={property.id}>
          {property.name$.value || 'Untitled'}
        </option>
      ))}
    </select>
  );

  return (
    <fieldset className={styles.settings} disabled={readonly}>
      <span className={styles.label}>Chart</span>
      <select
        value={settings.type}
        onChange={e => update({ type: e.target.value as ChartType })}
      >
        {CHART_TYPES.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>

      <span className={styles.label}>{isPie ? 'Slices' : 'X axis'}</span>
      <div className={styles.checks}>
        <select
          value={perRow ? EACH_ROW : (groupBy?.columnId ?? '')}
          onChange={e => {
            const value = e.target.value;
            const next = value === EACH_ROW ? null : view.groupByFor(value);
            update({
              x:
                value === EACH_ROW
                  ? view.rowsX()
                  : next
                    ? { mode: 'group', groupBy: next }
                    : null,
            });
          }}
        >
          <option value="">Pick a column</option>
          <option value={EACH_ROW}>Each row</option>
          {groupable.map(column => (
            <option key={column.id} value={column.id}>
              {column.name || 'Untitled'}
            </option>
          ))}
        </select>
        {perRow ? (
          <select
            aria-label="Label"
            value={perRow.labelColumnId}
            onChange={e =>
              update({
                x: { mode: 'rows', labelColumnId: e.target.value },
              })
            }
          >
            {properties.map(property => (
              <option key={property.id} value={property.id}>
                {property.name$.value || 'Untitled'}
              </option>
            ))}
          </select>
        ) : null}
        {granularities.length > 1 && groupBy ? (
          <select
            value={groupBy.name}
            onChange={e =>
              update({
                x: {
                  mode: 'group',
                  groupBy: { ...groupBy, name: e.target.value },
                },
              })
            }
          >
            {granularities.map(config => (
              <option key={config.name} value={config.name}>
                {GRANULARITY[config.name]}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <span className={styles.label}>Y axis</span>
      <div className={styles.checks}>
        {perRow ? (
          yColumnSelect
        ) : (
          <>
            <select
              value={settings.y.fn}
              onChange={e => {
                const fn = e.target.value as GroupedFn;
                if (fn === 'count') {
                  update({ y: { fn } });
                } else {
                  update({
                    y: { fn, columnId: yColumn || numberColumns[0]?.id || '' },
                  });
                }
              }}
            >
              {Y_FNS.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
            {settings.y.fn === 'count' ? null : yColumnSelect}
          </>
        )}
      </div>

      {isPie || perRow ? null : (
        <>
          <span className={styles.label}>Series</span>
          <div className={styles.checks}>
            <select
              value={settings.series?.columnId ?? ''}
              onChange={e =>
                update({
                  series: e.target.value
                    ? view.groupByFor(e.target.value)
                    : null,
                })
              }
            >
              <option value="">None</option>
              {groupable.map(column => (
                <option key={column.id} value={column.id}>
                  {column.name || 'Untitled'}
                </option>
              ))}
            </select>
            {settings.series && settings.type.startsWith('bar') ? (
              <label>
                <input
                  type="checkbox"
                  checked={settings.stacked}
                  onChange={e => update({ stacked: e.target.checked })}
                />{' '}
                Stacked
              </label>
            ) : null}
          </div>
        </>
      )}

      <span className={styles.label}>Order</span>
      <select
        value={settings.order}
        onChange={e => update({ order: e.target.value as Order })}
      >
        {ORDERS.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>

      {perRow ? null : (
        <>
          <span className={styles.label}>Top</span>
          <input
            type="number"
            min={1}
            placeholder="All"
            value={settings.topN ?? ''}
            onChange={e => {
              const value = Number.parseInt(e.target.value, 10);
              update({
                topN: Number.isInteger(value) && value > 0 ? value : null,
              });
            }}
          />
        </>
      )}

      <span className={styles.label}>Show</span>
      <div className={styles.checks}>
        <label>
          <input
            type="checkbox"
            checked={settings.hideEmpty}
            onChange={e => update({ hideEmpty: e.target.checked })}
          />{' '}
          {perRow ? 'Hide rows with no value' : 'Hide “No value”'}
        </label>
        {isLine ? (
          <label>
            <input
              type="checkbox"
              checked={settings.cumulative}
              onChange={e => update({ cumulative: e.target.checked })}
            />{' '}
            Cumulative
          </label>
        ) : null}
        <label>
          <input
            type="checkbox"
            checked={settings.labels}
            onChange={e => update({ labels: e.target.checked })}
          />{' '}
          Data labels
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.legend}
            onChange={e => update({ legend: e.target.checked })}
          />{' '}
          Legend
        </label>
      </div>
    </fieldset>
  );
};
