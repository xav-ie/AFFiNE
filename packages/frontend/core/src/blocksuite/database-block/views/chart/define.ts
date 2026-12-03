import {
  defaultGroupBy,
  emptyFilterGroup,
  evalFilter,
  type FilterGroup,
  FilterTrait,
  filterTraitKey,
  findGroupByConfigByName,
  getGroupByService,
  type GroupBy,
  type GroupByConfig,
  PropertyBase,
  type Row,
  type SelectTag,
  type SingleView,
  SingleViewBase,
  SortManager,
  sortTraitKey,
  t,
  type TypeInstance,
  typeSystem,
  type ViewManager,
  viewType,
} from '@blocksuite/affine/blocks/database';
import type { DatabaseBlockModel } from '@blocksuite/affine/model';
import type { InsertToPosition } from '@blocksuite/affine/shared/utils';
import { computed, signal, untracked } from '@preact/signals-core';

import {
  referenceText,
  rowTitleDeltas,
} from '../../properties/relation/titles';
import { solidColor } from './colors';
import {
  type Bucket,
  type ChartData,
  type ChartRow,
  computeChart,
  computeValueChart,
  EMPTY_KEY,
  MAX_ROWS,
  type Order,
  type YConfig,
} from './data';

export type ChartType =
  | 'bar'
  | 'bar-horizontal'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut';

/**
 * One point per row labelled by a column, or rows bucketed by a group-by.
 */
export type ChartX =
  | { mode: 'rows'; labelColumnId: string }
  | { mode: 'group'; groupBy: GroupBy };

export type ChartSettings = {
  type: ChartType;
  x: ChartX | null;
  y: YConfig;
  series: GroupBy | null;
  stacked: boolean;
  order: Order;
  hideEmpty: boolean;
  topN: number | null;
  cumulative: boolean;
  labels: boolean;
  legend: boolean;
};

export type ChartViewData = {
  id: string;
  name: string;
  mode: 'x-chart';
  filter: FilterGroup;
  sort?: { sortBy: unknown[]; manuallySort: string[] };
  chart: ChartSettings;
};

export const defaultChartSettings = (): ChartSettings => ({
  type: 'bar',
  x: null,
  y: { fn: 'count' },
  series: null,
  stacked: true,
  order: 'key',
  hideEmpty: false,
  topN: null,
  cumulative: false,
  labels: false,
  legend: true,
});

/** Text and relation X axes keep the 20 largest categories by default. */
export const DEFAULT_TOP_N = 20;

const DAY = 24 * 60 * 60 * 1000;
const dayTick = signal(Date.now());
let ticking = false;

/** Re-read by the chart so "this month" filters roll over at midnight. */
function readDayTick() {
  if (!ticking) {
    ticking = true;
    const schedule = () => {
      const now = new Date();
      const next = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1
      ).getTime();
      setTimeout(() => {
        dayTick.value = Date.now();
        schedule();
      }, next - now.getTime());
    };
    schedule();
  }
  return dayTick.value;
}

export class ChartProperty extends PropertyBase {
  hide$ = computed(() => false);

  constructor(view: ChartSingleView, propertyId: string) {
    super(view as SingleView, propertyId);
  }

  hideSet(_hide: boolean): void {}

  move(_position: InsertToPosition): void {}
}

type GroupInfo = {
  config: GroupByConfig;
  type: TypeInstance;
  columnId: string;
};

/** The deltas of a rich text cell value, a Text or a Y.Text. */
const richTextDeltas = (value: unknown) => {
  const text = value as {
    deltas$?: { value: unknown[] };
    toDelta?: () => unknown[];
  } | null;
  return (text?.deltas$?.value ?? text?.toDelta?.()) as
    | Parameters<typeof referenceText>[0]
    | undefined;
};

/** Tag options carried by a tag or list of tags type, for colours. */
const tagOptions = (type: TypeInstance): SelectTag[] | undefined => {
  const element = t.array.is(type) ? type.element : type;
  return t.tag.is(element)
    ? (element.data as SelectTag[] | undefined)
    : undefined;
};

export class ChartSingleView extends SingleViewBase<ChartViewData> {
  propertiesRaw$ = computed(() =>
    this.dataSource.properties$.value.map(id => this.propertyGetOrCreate(id))
  );

  properties$ = this.propertiesRaw$;

  detailProperties$ = computed(() =>
    this.propertiesRaw$.value.filter(
      property => property.type$.value !== 'title'
    )
  );

  private readonly filter$ = computed(
    () => this.data$.value?.filter ?? emptyFilterGroup
  );

  private readonly sortList$ = computed(() => this.data$.value?.sort as never);

  private readonly sortManager = this.traitSet(
    sortTraitKey,
    new SortManager(this.sortList$, this, {
      setSortList: sortList => {
        this.dataUpdate(data => ({
          sort: { ...data.sort, ...sortList } as never,
        }));
      },
    })
  );

  filterTrait = this.traitSet(
    filterTraitKey,
    new FilterTrait(this.filter$, this, {
      filterSet: (filter: FilterGroup) => {
        this.dataUpdate(() => ({ filter }));
      },
    })
  );

  mainProperties$ = computed(() => ({
    titleColumn: this.propertiesRaw$.value.find(
      property => property.type$.value === 'title'
    )?.id,
  }));

  readonly$ = computed(() => this.manager.readonly$.value);

  chart$ = computed(() => this.data$.value?.chart ?? defaultChartSettings());

  get type(): string {
    return this.data$.value?.mode ?? 'x-chart';
  }

  constructor(viewManager: ViewManager, viewId: string) {
    super(viewManager, viewId);
  }

  isShow(rowId: string): boolean {
    if (this.filter$.value.conditions.length) {
      readDayTick();
      const rowMap = Object.fromEntries(
        this.propertiesRaw$.value.map(column => [
          column.id,
          column.cellGetOrCreate(rowId).jsonValue$.value,
        ])
      );
      return evalFilter(this.filter$.value, rowMap);
    }
    return true;
  }

  override rowsMapping(rows: Row[]) {
    return this.sortManager.sort(super.rowsMapping(rows));
  }

  propertyGetOrCreate(propertyId: string): ChartProperty {
    return new ChartProperty(this, propertyId);
  }

  /**
   * Saves settings. A per row X keeps Y a column's value and has no series;
   * a grouped X never uses `value`, so switching X mode carries the column.
   */
  chartUpdate(patch: Partial<ChartSettings>) {
    this.dataUpdate(data => {
      const chart = { ...defaultChartSettings(), ...data.chart, ...patch };
      const columnId = 'columnId' in chart.y ? chart.y.columnId : undefined;
      if (chart.x?.mode === 'rows') {
        chart.series = null;
        if (chart.y.fn !== 'value') {
          chart.y = {
            fn: 'value',
            columnId: columnId ?? this.numberColumns$.value[0]?.id ?? '',
          };
        }
      } else if (chart.y.fn === 'value') {
        chart.y = { fn: 'sum', columnId: chart.y.columnId };
      }
      return { chart };
    });
  }

  /** A per row X labelled by the title column. */
  rowsX(): ChartX {
    return {
      mode: 'rows',
      labelColumnId: this.mainProperties$.value.titleColumn ?? '',
    };
  }

  /** A grouped X or series for `propertyId`, as the kanban would group. */
  groupByFor(propertyId: string): GroupBy | null {
    const type = this.dataSource.propertyTypeGet(propertyId);
    const meta = type ? this.dataSource.propertyMetaGet(type) : undefined;
    if (!meta) return null;
    return (
      defaultGroupBy(
        this.dataSource,
        meta,
        propertyId,
        this.dataSource.propertyDataGet(propertyId)
      ) ?? null
    );
  }

  /** The group-by configs that can bucket a column (date granularities). */
  groupConfigsFor(propertyId: string): GroupByConfig[] {
    const type = this.dataSource.propertyDataTypeGet(propertyId);
    if (!type) return [];
    return getGroupByService(this.dataSource).matcher.allMatched(type);
  }

  /** Columns whose values are numbers: Y can aggregate them. */
  numberColumns$ = computed(() =>
    this.propertiesRaw$.value.filter(property => {
      const type = property.dataType$.value;
      return !!type && typeSystem.unify(type, t.number.instance());
    })
  );

  private groupInfo(groupBy: GroupBy | null): GroupInfo | undefined {
    if (!groupBy?.columnId) return;
    const type = this.dataSource.propertyDataTypeGet(groupBy.columnId);
    if (!type) return;
    const config =
      (groupBy.name
        ? findGroupByConfigByName(this.dataSource, groupBy.name)
        : undefined) ?? getGroupByService(this.dataSource).matcher.match(type);
    if (!config) return;
    return { config, type, columnId: groupBy.columnId };
  }

  /**
   * A cell as text for labels and text buckets: title and rich text cells
   * read linked pages as their titles, as relation chips do.
   */
  private cellText(rowId: string, columnId: string): string {
    const cell = this.cellGetOrCreate(rowId, columnId);
    const type = this.dataSource.propertyTypeGet(columnId);
    const model = (this.dataSource as { model?: DatabaseBlockModel }).model;
    if (model && (type === 'title' || type === 'rich-text')) {
      // Subscribes to the cell; the deltas come from the text itself.
      void cell.jsonValue$.value;
      const deltas =
        type === 'title'
          ? rowTitleDeltas(model, rowId)
          : richTextDeltas(this.dataSource.cellValueGet(rowId, columnId));
      if (deltas) return referenceText(deltas, model.store.workspace).trim();
    }
    return cell.stringValue$.value ?? '';
  }

  private buckets(info: GroupInfo, rowId: string): Bucket[] {
    const type = this.dataSource.propertyTypeGet(info.columnId);
    const json =
      type === 'title' || type === 'rich-text'
        ? this.cellText(rowId, info.columnId) || null
        : this.cellGetOrCreate(rowId, info.columnId).jsonValue$.value;
    const options = tagOptions(info.type);
    return info.config
      .valuesGroup(json ?? null, info.type)
      .map(({ key, value }) => ({
        key,
        label:
          key === EMPTY_KEY
            ? 'No value'
            : info.config.groupName(info.type, value) || String(value ?? ''),
        value,
        color: solidColor(options?.find(option => option.id === value)?.color),
      }));
  }

  /** Rows charted: the first MAX_ROWS of the filtered, sorted rows. */
  rowCount$ = computed(() => this.rows$.value.length);

  private lastData: { json: string; data: ChartData | undefined } | undefined;

  /**
   * The chart data, as a new array only when it changed: an update that
   * leaves the chart the same keeps the previous value.
   */
  chartData$ = computed((): ChartData | undefined => {
    const data = this.computeData();
    const json = JSON.stringify(data ?? null);
    if (this.lastData && this.lastData.json === json) {
      return this.lastData.data;
    }
    this.lastData = { json, data };
    return data;
  });

  private computeData(): ChartData | undefined {
    readDayTick();
    const settings = this.chart$.value;
    if (settings.x?.mode === 'rows') {
      return this.computeValues(settings, settings.x.labelColumnId);
    }
    const x = this.groupInfo(settings.x?.groupBy ?? null);
    if (!x) return;
    const fn = settings.y.fn === 'value' ? 'sum' : settings.y.fn;
    const series =
      settings.type === 'pie' || settings.type === 'donut'
        ? undefined
        : this.groupInfo(settings.series);
    const y = settings.y;
    const rows: ChartRow[] = this.rows$.value.slice(0, MAX_ROWS).map(row => {
      const value =
        y.fn === 'count'
          ? null
          : this.cellGetOrCreate(row.rowId, y.columnId).jsonValue$.value;
      return {
        xs: this.buckets(x, row.rowId),
        series: series ? this.buckets(series, row.rowId) : [],
        y: typeof value === 'number' ? value : null,
      };
    });
    const defaultKeys = x.config.defaultKeys(x.type).map(item => item.key);
    const isDate = x.config.name.startsWith('date-');
    return computeChart(rows, {
      fn,
      order: settings.order,
      hideEmpty: settings.hideEmpty,
      topN:
        settings.topN ??
        (x.config.name === 'text' || x.config.name === 'multi-select'
          ? DEFAULT_TOP_N
          : null),
      cumulative:
        settings.cumulative &&
        (settings.type === 'line' || settings.type === 'area'),
      keyRank:
        defaultKeys.length > 1
          ? key => {
              const index = defaultKeys.indexOf(key);
              return index < 0 ? undefined : index;
            }
          : undefined,
      fill:
        isDate && x.config.name !== 'date-relative'
          ? (from, to) => this.fillDates(x, from, to)
          : undefined,
    });
  }

  /** One point per charted row: its label column and its Y number. */
  private computeValues(
    settings: ChartSettings,
    labelColumnId: string
  ): ChartData {
    const columnId = 'columnId' in settings.y ? settings.y.columnId : '';
    const rows = this.rows$.value.slice(0, MAX_ROWS).map(row => {
      const value = columnId
        ? this.cellGetOrCreate(row.rowId, columnId).jsonValue$.value
        : null;
      const label = labelColumnId
        ? this.cellText(row.rowId, labelColumnId)
        : undefined;
      return {
        key: row.rowId,
        label: label || 'Untitled',
        y: typeof value === 'number' ? value : null,
      };
    });
    return computeValueChart(rows, {
      order: settings.order,
      hideEmpty: settings.hideEmpty,
      cumulative:
        settings.cumulative &&
        (settings.type === 'line' || settings.type === 'area'),
    });
  }

  /** Date buckets from one to another, one per config key, in order. */
  private fillDates(info: GroupInfo, from: Bucket, to: Bucket): Bucket[] {
    const start = Number(from.value);
    const end = Number(to.value);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    const buckets = new Map<string, Bucket>();
    const limit = 400 * 366;
    for (let ms = start, i = 0; ms <= end + DAY && i < limit; ms += DAY, i++) {
      for (const { key, value } of info.config.valuesGroup(ms, info.type)) {
        if (!buckets.has(key) && Number(value) <= end) {
          buckets.set(key, {
            key,
            label: info.config.groupName(info.type, value),
            value,
          });
        }
      }
    }
    return [...buckets.values()];
  }

  /** The Y axis name: "Count" or "Sum of Amount". */
  yLabel$ = computed(() => {
    const y = this.chart$.value.y;
    if (y.fn === 'count') return 'Count';
    const name = untracked(() => this.dataSource.propertyNameGet(y.columnId));
    if (y.fn === 'value') return name || 'Value';
    const fn = y.fn.replace('_', ' ');
    return `${fn[0].toUpperCase()}${fn.slice(1)} of ${name || 'a column'}`;
  });
}

export const chartViewType = viewType('x-chart');

export const chartViewModel = chartViewType.createModel<ChartViewData>({
  defaultName: 'Chart View',
  dataViewManager: ChartSingleView,
  defaultData: () => ({
    filter: { type: 'group', op: 'and', conditions: [] },
    chart: defaultChartSettings(),
  }),
});
