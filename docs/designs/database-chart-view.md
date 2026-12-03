# Database chart view (patch on dots/v0.27.4)

Status: design, not implemented. Base: branch `dots/v0.27.4` at `531a17a`
(relation, rollup, formula, relative date filters). Follows the same rule as
the other designs in this folder: a few generic lines in blocksuite, the feature
as app level code under `packages/frontend/core/src/blocksuite/database-block/`.

Goal: a fourth view type beside table, kanban and calendar that draws bar,
line and pie charts from the rows the view's filters let through.

## 1. Where the view lives

### 1.1 How views are registered today

- A view is a `ViewMeta` built with `viewType(name).createModel<Data>({ defaultName, dataViewManager, defaultData }).createMeta({ icon, pcLogic })`
  (`data-view/src/view-presets/calendar/define.ts`, `index.ts`).
- `dataViewManager` is a `SingleViewBase` subclass (data, filters, sorts, rows);
  `pcLogic` returns a `DataViewUILogicBase` subclass whose `renderer` is a
  `UniComponent`, so a React component made with `uniReactRoot.createUniComponent`
  works, exactly as the app level member and relation cells do.
- The database block's list is static:
  `blocks/database/src/views/index.ts` exports `databaseBlockViews` (table,
  kanban, calendar) and `databaseBlockViewMap`;
  `DatabaseBlockDataSource.viewMetas` and `viewMetaGet` read them, and
  `viewMetaGet` throws `BlockSuiteError(DatabaseBlockError, 'Unknown view type')`
  for anything else.
- The header tools are a per type map in `blocks/database/src/database-block.ts`
  (`widgetPresets.createTools({ table: [...], kanban: [...], calendar: [...] })`);
  a type missing from the map gets no filter, sort or view options buttons.
- The "Layout" menu in view options lists `view.manager.viewMetas`, so a
  registered view appears there with no further change.

### 1.2 Decision: app level, with an `externalViews` hook

Same move the properties already use (`DatabaseBlockDataSource.externalProperties`,
set from `database-block-config-service.ts`):

```ts
// blocks/database/src/data-source.ts
static externalViews = signal<ViewMeta[]>([]);
viewMetas = computed(() => [...databaseBlockViews, ...DatabaseBlockDataSource.externalViews.value]);
viewMetaGet(type) { /* look up in both, still throws when missing */ }
```

The chart code, recharts and React stay in `@affine/core`, which already depends
on `recharts@^2.15.4` (used in `desktop/pages/workspace/detail-page/tabs/analytics.tsx`).
Putting it in `data-view/view-presets` would make blocksuite depend on recharts
and React for one view. `ViewMeta.viewMetas` is typed as an array today; the
hook exposes `viewMetas` through a getter that reads the signal so callers stay
unchanged.

## 2. Settings

Shown in a settings panel inside the view (a "Chart settings" button in the
chart's own header area), not in blocksuite menus, so no blocksuite widget
changes.

| setting              | values                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| chart type           | bar (vertical, horizontal), line, area, pie, donut                                                                                         |
| X axis (pie: slices) | one point per row (labelled by a column, default the title), or any column through a group-by config: see 2.1                            |
| Y                    | per row: a number column's value; grouped: count of rows or an aggregate of a number column: see 2.2                                       |
| series / stack by    | optional second group-by column (bar, line, area); bar can be stacked or side by side; pie has none                                        |
| X order              | by X key (dates, numbers: ascending; selects: option order; labels: natural string order), by value (desc or asc), or by view sort         |
| hide empty           | drop the "No value" bucket                                                                                                                 |
| top N                | keep the N largest categories, fold the rest into "Other" (default 20 for text X)                                                          |
| cumulative           | line and area only: running total along X                                                                                                  |
| labels and legend    | data labels on or off; legend on or off                                                                                                    |

### 2.1 X and series

Two X modes:

- **Per row** (`x: { mode: 'rows', labelColumnId }`): one point per row in view
  order, labelled by a column's string value (title by default). This is
  Notion's `results_reducer` chart, the one the club uses (section 6). No
  bucketing, no series; Y is a number column's own value.
- **Grouped** (`x: { mode: 'group', groupBy }`): bucketed as below.

Grouped X and series reuse group-by.

X is stored as the existing `GroupBy` shape (`core/common/types.ts`:
`{ type: 'groupBy', columnId, name, hideEmpty }`) and bucketed with the group-by
configs the table and kanban already use (`core/group-by/define.ts`,
`GroupByService.matcher` in `core/group-by/matcher.ts`, including
`ExternalGroupByConfigProvider` configs from the app):

| column                                          | config names                                                                             | bucket                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| date, created time, date formula or rollup      | `date-day`, `date-week-mon`, `date-week-sun`, `date-month`, `date-year`, `date-relative` | the config's `valuesGroup` keys and `groupName` labels ("Mar 2026", "Mar 2 2026 – Mar 8 2026") |
| select                                          | `select`                                                                                 | option; option colour                                                                          |
| multi-select, `x-relation`, `x-relation-mirror` | `multi-select` (relations type as `array(tag)`)                                          | one bucket per value, a row counts in each                                                     |
| text, title, string formula                     | `text`                                                                                   | exact string                                                                                   |
| number                                          | `number`                                                                                 | the config's number buckets                                                                    |
| checkbox, boolean formula                       | `boolean`                                                                                | checked or unchecked                                                                           |

`defaultGroupBy(dataSource, meta, propertyId, data)` (`core/group-by/default.ts`)
picks the config when the user picks a column, and a submenu offers the other
date granularities.

Missing buckets (months with no rows) are filled between the first and last
date key for bar, line and area, so a time axis has no gaps.

### 2.2 Y: values and aggregates

Per row X: `{ fn: 'value', columnId }`, the row's number (empty cells are
skipped, or drawn as gaps with "Hide empty" off). Grouped X: `{ fn: 'count' }` or `{ fn, columnId }` with `fn` one of `sum`, `average`,
`median`, `min`, `max`, `count_values`, `count_unique`. Allowed columns are
those whose `jsonValue` type unifies with `t.number` (`property.dataType$`), so
number columns, number rollups and number formulas qualify automatically.

An X bucket with no rows for a series (a month added by gap fill, or a
series missing from a bucket) is 0 for `count`, `sum`, `count_values` and
`count_unique`, which count or add, and a gap for `average`, `median`,
`min` and `max`, which have no value without rows. The value axis shows
whole numbers only for the counting functions.

Aggregation reuses `aggregate(fn, values)` from
`database-block/properties/rollup/aggregate.ts`, which returns typed values.
The `core/statistics` functions are not reusable here: their `impl` returns
display strings (`'None'`, `toFixed(2)` text) for the footer.

### 2.3 Filters and sorts

`ChartSingleView` copies `CalendarSingleView`'s wiring
(`view-presets/calendar/calendar-view-manager.ts`): `filter$` plus
`FilterTrait`, `sortList$` plus `SortManager`, `isShow(rowId)` through
`evalFilter`, `rowsMapping` through `sortManager.sort`. So the chart sees exactly
`view.rows$`, the rows the table with the same filters would show, including
relative date filters. Adding `'x-chart': [filter, sort, viewOptions]` to the
tools map gives the stock filter and sort UI and the quick settings bar.

Relative date filters compute "today" when they run
(`core/filter/relative-date.ts` takes `now = Date.now()`), which is not a
signal. The chart's top computed reads a day tick signal (same idea as the
formula's `minuteTick` in `properties/formula/define.ts`) so "this month"
charts roll over at midnight without an edit.

## 3. Storage and stock clients

View data lives in the database block's `prop:views` array like every view:

```ts
type ChartViewData = BasicViewDataType & {
  mode: "x-chart";
  filter: FilterGroup;
  sort?: Sort;
  chart: {
    type: "bar" | "bar-horizontal" | "line" | "area" | "pie" | "donut";
    x:
      | { mode: "rows"; labelColumnId: string }
      | { mode: "group"; groupBy: GroupBy }
      | null;
    y:
      | { fn: "count" }
      | { fn: "value" | AggregateFn; columnId: string };
    series: GroupBy | null;
    stacked: boolean;
    order: "key" | "value-desc" | "value-asc" | "view";
    hideEmpty: boolean;
    topN: number | null;
    cumulative: boolean;
    labels: boolean;
    legend: boolean;
  };
};
```

Column references are property ids, so renames never break a chart; a deleted
column leaves the setting empty and the chart shows "Pick an X axis".

Stock clients: worse than for unknown columns. `viewMetaGetById` calls
`viewMetaGet(view.mode)`, which throws for `x-chart`; the views bar
(`widget-presets/views-bar/views-view.ts:287`) and `currentView$` both reach it,
so a stock bundle fails to render any database that has a chart view (the data
stays intact in Yjs). Today only the patched bundle is served, so this matters
only if the patch is ever dropped.

Options:

- C1a (recommended): keep `mode: 'x-chart'`; in the patch make `viewMetaGet`
  skip unknown modes instead of throwing (views bar hides them,
  `currentViewId$` falls back to the first known view), which also protects
  against any future unknown type; and keep a console snippet in this doc's
  appendix that deletes chart views before any rollback to a stock bundle.
- C1b: store charts as `mode: 'table'` plus a `chart` field, so stock clients
  show a working filtered table. Rejected: `SingleViewBase.type`, `viewAdd`,
  `viewChangeType` and the views bar all key off `mode`; disguising it touches
  more upstream code than the view itself.

The server reader ignores views; export and AI context are unaffected.

## 4. Reactivity and limits

One computed per view:

```
view.rows$ (filters + sorts, already reactive)
  -> for each row: x keys (group-by valuesGroup on cell.jsonValue$), series keys, y value
  -> buckets Map<xKey, Map<seriesKey, number[]>>
  -> aggregate per cell, order, top N, gap fill
  -> recharts data array
```

Cells are read through `cellGetOrCreate(rowId, propertyId).jsonValue$`, so a
cell edit, a new row, a filter change, a relation or rollup update in another
doc all re-run it, and nothing else. The React component subscribes with
`useSignalValue` and memoises the data array by identity.

Limits:

- Rows: the pass is O(rows x columns used), at most three columns. Fine to
  several thousand rows; above 5,000 rows the view shows a notice and charts the
  first 5,000 of the sorted rows.
- Categories: recharts draws SVG; more than about 200 bars or slices gets slow
  and unreadable. Top N defaults to 20 for text and relation X, and the hard cap
  is 200 X buckets x 20 series.
- Re-render: recharts animations are on for the first draw only
  (`isAnimationActive` false after mount) so live edits do not replay them.

## 5. Theming

- Axis lines, grid and ticks: `cssVar('borderColor')` and
  `cssVarV2('text/secondary')`, as `analytics.tsx` does. These are CSS variables,
  so a light or dark theme switch restyles the SVG with no React re-render.
- Series and slice colours: the option's hue for select, multi-select and
  relation buckets, otherwise a fixed cycle. Option `color` values are
  `cssVarV2('chip/label/*')` tag backgrounds (or older `--affine-tag-*`
  variables), pale in the light theme and dark in the dark theme, so they are
  mapped to the `cssVarV2('calendar/*')` colour of the same hue (white to
  grey), which reads as a line, fill and legend text in both themes. The
  fixed cycle uses the same calendar colours. Bars, slices, lines, legend and
  tooltip swatches all take the mapped colour.
- Tooltip and legend: AFFiNE `@affine/component` tokens for background, border
  and text.
- Fills use the variables directly (`fill="var(--...)"`), which browsers resolve
  in SVG presentation attributes.

## 6. The club's three Notion charts

Source: the Notion collection views on Events / Meetups, read through `/api/v3`
by the migration agent. All three share one setup and differ only in Y and in
X order:

| Notion (`/api/v3`) | chart view setting |
| --- | --- |
| `chart_config.type` "line", `dataConfig.type` "results_reducer" | `type: 'line'`, `x.mode: 'rows'` |
| `nameProperty` "title" | `x.labelColumnId`: the title column |
| Y: one number property's raw value | `y: { fn: 'value', columnId }` |
| no group or stack property | `series: null` |
| `axisCumulative` false, `axisHideEmptyGroups` false | `cumulative: false`, `hideEmpty: false` |
| `mainSort` "results-advanced" | `order: 'view'` |
| `mainSort` "x-ascending" | `order: 'key'` (natural order of the label) |
| `query2.sort` Date ascending | `sort`: Date ascending |
| filter: Form Status is "Accepted" | `filter`: the select column (statuses were imported as select) `is` the "Accepted" option id |
| filter: Date within the past 10 years (`date_is_relative_to` year, 10, past) | `filter`: `x-date-after-relative` with `{ kind: 'days', direction: 'past', count: 3653 }`, see note |

### 6.1 Definitions

| chart | Y column (Notion id) | order |
| --- | --- | --- |
| Historical - Attendees | Attendees (`BN}C`) | `view` (Date ascending) |
| Historical - EventBrite | RSVPs (`uuzN`) | `key` (event names start with `YYYY-MM`, so chronological) |
| Historical - Meetup | Meetup.com RSVPs (`` ivf` ``) | `key` |

Resulting view data for the first one (ids are looked up by column name at
migration time):

```ts
{
  mode: "x-chart",
  name: "Historical - Attendees",
  filter: { type: "group", op: "and", conditions: [
    /* Form Status is Accepted */, /* Date within the past 10 years */
  ] },
  sort: { /* Date ascending */ },
  chart: {
    type: "line",
    x: { mode: "rows", labelColumnId: TITLE },
    y: { fn: "value", columnId: ATTENDEES },
    series: null, stacked: false, order: "view",
    hideEmpty: false, topN: null, cumulative: false, labels: false, legend: false,
  },
}
```

The other two differ only in `name`, `y.columnId` and `order: "key"`.

Note on "past 10 years": the relative date filter on the branch has `period`
(a calendar unit shifted by an offset) and `days` (N days back), not "N years
back from today". 3653 days matches to within a day. Exact parity is a ten line
change: let the `days` variant take a `unit` (`day | week | month | year`) and
shift with the matching `date-fns` `add*`. Decision C4.

Where they go: the migration turned the Notion charts into an embed of the
Events / Meetups page inside "Regular Meeting: July 3rd, 2026", and the
"Historical" table view already carries the same filter. The migration adds the
three chart views to the Events database itself, copying `filter` and `sort`
from the Historical table view (so the two can never drift at creation), with
`viewDataAdd`. The embed in the meeting page shows whichever view is current in
the embedded database, so it can be pointed at a chart view afterwards.

## 7. Patch surface

Blocksuite (about 30 lines):

1. `blocks/database/src/data-source.ts`: `static externalViews` signal;
   `viewMetas` and `viewMetaGet` read it; unknown modes no longer throw (C1a).
2. `blocks/database/src/views/index.ts`: export the map builder used by the
   data source (2 lines).
3. `blocks/database/src/database-block.ts`: `'x-chart'` entry in the tools map
   (4 lines).
4. `data-view/src/core/view-manager/view-manager.ts`: `currentViewId$` skips ids
   whose meta is missing (3 lines, part of C1a).

App level (about 1,100 lines plus tests), under
`packages/frontend/core/src/blocksuite/database-block/views/chart/`:

```
define.ts          viewType('x-chart'), ChartViewData, defaultData, ChartSingleView (filters, sorts)
data.ts            buckets, aggregation, order, top N, gap fill, cumulative; pure
view.tsx           ChartViewUILogic + React renderer with recharts
settings.tsx       settings panel
colors.ts          option colours and palette
style.css.ts
__tests__/data.spec.ts, chart-view.spec.ts
```

plus `DatabaseBlockDataSource.externalViews.value = [chartViewMeta]` in
`view-extensions/database/database-block-config-service.ts`.

## 8. Tests

Unit (vitest; `data.ts` is pure; the view tests use the relation tests'
`fixture.ts` with `TestWorkspace`):

- per row mode: one point per visible row, label order and view order, empty
  Y values;
- date bucketing by day, both week starts, month and year, with gap fill;
- multi-select and relation X: a row counted in every bucket it has;
- each `fn` against hand computed numbers; formula and rollup Y columns;
- series and stacking shape; top N with "Other"; hide empty; order modes;
- filters: rows hidden by a filter, including a relative date filter, never
  reach the data; day tick re-evaluates "this month";
- reactivity: editing a cell, adding a row, changing a related row in another
  doc each produce one new data array;
- C1a: a database with an unknown view mode still renders its other views.

Manual: the three club charts side by side with the Notion originals; light and
dark theme; a 3,000 row synthetic table; switching layout table to chart and
back keeps filters.

## 9. Decisions for the user

- C1: protect against a future rollback by tolerating unknown views in the
  patch plus a cleanup snippet (recommended), or encode charts as table views.
- C2: chart types in scope: bar, horizontal bar, line, area, pie, donut
  (recommended), or line only, the one type the club's charts use.
- C3: clicking a bar or slice: nothing in the first version (recommended), or a
  popover listing the rows in that bucket (about 150 more lines).
- C4: "within the past N years" as an exact relative date filter (ten lines on
  the relative date schema, recommended) or 3653 days.

## Appendix: removing chart views before a rollback

A stock bundle throws on any database that has an `x-chart` view. Before
serving a stock bundle again, open the workspace in the patched bundle,
signed in, and run this in the browser console. It loads every doc,
drops the chart views from each database block and waits for the change to
sync. The rows, columns and other views are untouched.

```js
const ws = window.currentWorkspace;
let removed = 0;
for (const doc of ws.docCollection.docs.values()) {
  doc.load();
  await ws.engine.doc.waitForDocLoaded(doc.id);
  const store = doc.getStore({ id: "x-chart-cleanup" });
  for (const model of store.getModelsByFlavour("affine:database")) {
    const views = model.props.views;
    const kept = views.filter((view) => view.mode !== "x-chart");
    if (kept.length === views.length) continue;
    store.transact(() => {
      model.props.views = kept;
    });
    removed += views.length - kept.length;
  }
}
await ws.engine.doc.waitForSynced();
console.log(`Removed ${removed} chart views`);
```
