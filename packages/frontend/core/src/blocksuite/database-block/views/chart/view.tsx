import { uniReactRoot } from '@affine/component';
import {
  createIcon,
  createUniComponentFromWebComponent,
  DataViewUIBase,
  DataViewUILogicBase,
  type DataViewUILogicBaseConstructor,
  renderUniLit,
} from '@blocksuite/affine/blocks/database';
import type { InsertToPosition } from '@blocksuite/affine/shared/utils';
import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { html, nothing, type TemplateResult } from 'lit';
import { useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { useSignalValue } from '../../../../modules/doc-info/utils';
import { colorAt } from './colors';
import {
  allowDecimals as decimalsFor,
  type ChartData,
  MAX_BUCKETS,
  MAX_ROWS,
  SINGLE_SERIES,
} from './data';
import {
  type ChartSettings,
  type ChartSingleView,
  chartViewModel,
} from './define';
import { ChartSettingsPanel } from './settings';
import * as styles from './style.css';

const axis = {
  stroke: cssVar('borderColor'),
  tick: { fill: cssVarV2('text/secondary'), fontSize: 12 },
};

const tooltipStyle = {
  background: cssVarV2('layer/background/overlayPanel'),
  border: `1px solid ${cssVar('borderColor')}`,
  borderRadius: 6,
  color: cssVarV2('text/primary'),
  fontSize: 12,
};

/** The recharts chart for the settings, without its sizing container. */
function chartElement({
  data,
  settings,
  yLabel,
  animate,
}: {
  data: ChartData;
  settings: ChartSettings;
  yLabel: string;
  animate: boolean;
}) {
  const series = data.series.map((s, index) => ({
    ...s,
    name: s.key === SINGLE_SERIES ? yLabel : s.label,
    color: colorAt(index, s.key === SINGLE_SERIES ? undefined : s.color),
  }));
  const legend = settings.legend ? (
    <Legend wrapperStyle={{ fontSize: 12 }} />
  ) : null;
  const tooltip = <Tooltip contentStyle={tooltipStyle} />;
  const labels = (key: string) =>
    settings.labels ? (
      <LabelList dataKey={key} position="top" fontSize={11} />
    ) : null;

  if (settings.type === 'pie' || settings.type === 'donut') {
    const key = series[0]?.key ?? SINGLE_SERIES;
    return (
      <PieChart>
        <Pie
          data={data.points}
          dataKey={key}
          nameKey="label"
          innerRadius={settings.type === 'donut' ? '55%' : 0}
          outerRadius="80%"
          isAnimationActive={animate}
          label={settings.labels}
        >
          {data.points.map((point, index) => (
            <Cell key={point.key} fill={colorAt(index, point.color)} />
          ))}
        </Pie>
        {tooltip}
        {legend}
      </PieChart>
    );
  }

  const horizontal = settings.type === 'bar-horizontal';
  const allowDecimals = decimalsFor(settings.y.fn);
  const xAxis = horizontal ? (
    <XAxis type="number" allowDecimals={allowDecimals} {...axis} />
  ) : (
    <XAxis dataKey="label" {...axis} />
  );
  const yAxis = horizontal ? (
    <YAxis type="category" dataKey="label" width={120} {...axis} />
  ) : (
    <YAxis allowDecimals={allowDecimals} {...axis} />
  );
  const grid = (
    <CartesianGrid strokeDasharray="3 3" stroke={cssVar('borderColor')} />
  );
  const stackId = settings.stacked ? 'stack' : undefined;

  if (settings.type === 'line') {
    return (
      <LineChart data={data.points}>
        {grid}
        {xAxis}
        {yAxis}
        {tooltip}
        {legend}
        {series.map(s => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.name}
            stroke={s.color}
            isAnimationActive={animate}
          >
            {labels(s.key)}
          </Line>
        ))}
      </LineChart>
    );
  }
  if (settings.type === 'area') {
    return (
      <AreaChart data={data.points}>
        {grid}
        {xAxis}
        {yAxis}
        {tooltip}
        {legend}
        {series.map(s => (
          <Area
            key={s.key}
            dataKey={s.key}
            name={s.name}
            stroke={s.color}
            fill={s.color}
            stackId={stackId}
            isAnimationActive={animate}
          >
            {labels(s.key)}
          </Area>
        ))}
      </AreaChart>
    );
  }
  return (
    <BarChart
      data={data.points}
      layout={horizontal ? 'vertical' : 'horizontal'}
    >
      {grid}
      {xAxis}
      {yAxis}
      {tooltip}
      {legend}
      {series.map(s => (
        <Bar
          key={s.key}
          dataKey={s.key}
          name={s.name}
          fill={s.color}
          stackId={stackId}
          isAnimationActive={animate}
        >
          {data.series.length === 1
            ? data.points.map(point => (
                <Cell key={point.key} fill={point.color ?? s.color} />
              ))
            : null}
          {labels(s.key)}
        </Bar>
      ))}
    </BarChart>
  );
}

const ChartView = ({ logic }: { logic: ChartViewUILogic }) => {
  const view = logic.view;
  const settings = useSignalValue(view.chart$);
  const data = useSignalValue(view.chartData$);
  const yLabel = useSignalValue(view.yLabel$);
  const rowCount = useSignalValue(view.rowCount$);
  const [open, setOpen] = useState(!settings.x);
  // Animate the first draw only, so live edits do not replay it.
  const drawn = useRef(false);
  useEffect(() => {
    if (data) drawn.current = true;
  }, [data]);

  return (
    <div className={styles.root} data-testid="dv-chart-view">
      <div className={styles.toolbar}>
        <button
          className={styles.button}
          onClick={() => setOpen(value => !value)}
          data-testid="chart-settings-toggle"
        >
          {open ? 'Hide chart settings' : 'Chart settings'}
        </button>
        {rowCount > MAX_ROWS ? (
          <span className={styles.notice}>
            Showing the first {MAX_ROWS} of {rowCount} rows.
          </span>
        ) : null}
        {data?.truncatedBuckets ? (
          <span className={styles.notice}>
            {settings.x?.mode === 'rows'
              ? `Too many rows; showing the first ${MAX_BUCKETS}.`
              : `Too many categories; showing the first ${MAX_BUCKETS}. Use Top to fold the rest.`}
          </span>
        ) : null}
      </div>
      {open ? <ChartSettingsPanel view={view} /> : null}
      {data ? (
        data.points.length ? (
          <div className={styles.chart}>
            <ResponsiveContainer width="100%" height="100%">
              {chartElement({
                data,
                settings,
                yLabel,
                animate: !drawn.current,
              })}
            </ResponsiveContainer>
          </div>
        ) : (
          <div className={styles.empty}>No rows to chart.</div>
        )
      ) : (
        <div className={styles.empty}>Pick an X axis in Chart settings.</div>
      )}
    </div>
  );
};

const chartComponent = uniReactRoot.createUniComponent(ChartView);

export class ChartViewUI extends DataViewUIBase<ChartViewUILogic> {
  override render(): TemplateResult {
    return html`
      ${
        this.logic.headerWidget
          ? renderUniLit(this.logic.headerWidget, { dataViewLogic: this.logic })
          : nothing
      }
      ${renderUniLit(chartComponent, { logic: this.logic })}
    `;
  }
}

if (!customElements.get('affine-x-chart-view')) {
  customElements.define('affine-x-chart-view', ChartViewUI);
}

export class ChartViewUILogic extends DataViewUILogicBase<ChartSingleView> {
  clearSelection = () => {};

  addRow = (position: InsertToPosition) => {
    if (this.view.readonly$.value) return;
    const rowId = this.view.rowAdd(position);
    if (rowId) {
      this.root.openDetailPanel({ view: this.view, rowId });
    }
    return rowId;
  };

  focusFirstCell = () => {};

  showIndicator = () => false;

  hideIndicator = () => {};

  moveTo = () => {};

  renderer = createUniComponentFromWebComponent(ChartViewUI);
}

export const chartViewMeta = chartViewModel.createMeta({
  icon: createIcon('ChartPanelIcon'),
  pcLogic: () => ChartViewUILogic as unknown as DataViewUILogicBaseConstructor,
});
