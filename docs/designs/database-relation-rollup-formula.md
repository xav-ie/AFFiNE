# Database Relation, Rollup and Formula properties (patch on v0.27.4)

Status: design, not implemented. Base: tag `v0.27.4` (commit `b4c8548`).
Scope: the web bundle only (`@affine/web`). Server, desktop and mobile stay stock.

## 0. Background and prior art

Upstream has none of the three. The feature requests are open and untriaged
with no maintainer comment: #15157 and #14977 (relation and rollup, the older
#10988 closed as a duplicate), #15273 (formula, #15272 its duplicate).

The only real prior art is a stack of community PRs closed on 2026-11-23 by
`CommaBot` with the stock "does not meet our code quality requirements" reply,
and no review content:

| PR | What | Size |
|---|---|---|
| #15631 | `relation` (stored ids) + `relation-reverse` (derived), same page only | +1208, 19 files |
| #15632 | `rollup` (count, countChecked, percentChecked, sum, avg, min, max) | +1734 |
| #15633 | relation filter column | +2144 |

Their design choices this doc keeps: one stored side and a derived reverse side;
computed values routed through `DatabaseBlockDataSource.cellValueGet` so cells,
filters, sorts and the statistics footer all see the same value; signals for
invalidation instead of stored rollups; a visited set against cycles.

What this doc changes: those PRs put all code inside
`blocksuite/affine/blocks/database` and hardcode entries in the
`spacialProperties` map, and they only link databases on the same page. Here
the new code lives at app level next to the `member`/`file`/`created-by`
presets, blocksuite gets about 30 lines of generic hooks, and targets may live
in any doc of the workspace.

There is no maintainer guidance to follow, so the goal is a patch that never
conflicts on rebase rather than one shaped for upstreaming.

## 1. Data model

### 1.1 How the database block stores things today

`affine:database` (`blocksuite/affine/model/src/blocks/database/database-model.ts`)
has props `views`, `title`, `cells`, `columns`. The store maps each prop to a
`prop:<name>` key on the block's `Y.Map`, converting plain objects to `Y.Map`
and arrays to `Y.Array` (`native2Y` in
`blocksuite/framework/store/src/reactive/native-y.ts`):

```
yBlock("affine:database")
  prop:columns  Y.Array< Y.Map{ id, type, name, data: Y.Map } >      ColumnDataType
  prop:cells    Y.Map< rowId, Y.Map< columnId, Y.Map{ columnId, value } > >   SerializedCells
  sys:children  Y.Array<rowId>          rows are affine:paragraph child blocks
```

A row id is the child paragraph's block id, unique within its doc. Cells are
written by `updateCell` in `blocks/database/src/utils/block-utils.ts`, which
replaces the whole `{ columnId, value }` entry (last writer wins per cell).
Column data is replaced the same way by `DatabaseBlockDataSource.updateProperty`.

### 1.2 New property types

All four type ids carry an `x-` prefix (decision point D1) so a future upstream
`relation` type with a different schema can never misparse this data.

| type | stored cell value | column `data` |
|---|---|---|
| `x-relation` | `string[]` of target row ids (`Y.Array<string>`) | `{ target: { docId, databaseId } \| null, mirrorPropertyId: string \| null, limit: 'many' \| 'one' }` |
| `x-relation-mirror` | nothing | `{ source: { docId, databaseId, propertyId } }` |
| `x-rollup` | nothing | `{ relationPropertyId, targetPropertyId, fn, format? }` |
| `x-formula` | nothing | `{ expression: string, format?: 'number' \| 'percent' }` (canonical form, see 3.1; `format` only changes how a number shows) |

`target.docId` plus `target.databaseId` (the database block id) identify the
target database anywhere in the workspace. When the target is in the same doc,
`docId` is still written, so moving a database between docs is not supported
(it is not supported for row ids either: cut and paste regenerates block ids).

### 1.3 Two way relations: one stored side, one derived side

Only the `x-relation` side stores ids. Its partner, created on the target
database when "show on target" is on, is an `x-relation-mirror` column whose
value is computed: for target row `t`, the source rows whose relation cell
contains `t`.

Why not store both sides like Notion's data model suggests:

- Yjs transactions are per `Y.Doc`. A cross doc relation would need two
  transactions in two docs that sync independently, so concurrent or offline
  edits can leave the halves disagreeing, and a repair pass would be needed.
- A derived side cannot drift. Its cost is one scan of the owner database per
  change, memoised (see 2.4).

Consistency rules:

- Editing a mirror cell writes the owner side: for each added or removed source
  row it rewrites that row's `x-relation` cell in the owner database (possibly
  in another doc) inside one `store.transact` on the owner store.
- The mirror resolves only while `source.propertyId` still exists, is still of
  type `x-relation`, and its `data.target` still points at the mirror's own
  database. Otherwise it renders a "relation removed" state with a Delete
  action, never stale data.
- Retargeting or deleting an `x-relation` column with a mirror: the settings
  menu offers "Remove from target" which deletes the mirror column. Deleting
  the column through the generic header "Delete" cannot be intercepted without
  another blocksuite hook, so it leaves an orphan mirror that shows the removed
  state (cheap, honest, one click to clean up).
- Deleted target rows: ids stay in the stored array until the cell is next
  written. Reads drop ids that are not in the target's `childMap`, and the
  editor's `setValue` writes back the filtered list.
- `limit: 'one'` (Notion "limit 1 page") is enforced by the picker and by
  `setValue`, which keeps the last id.
- Self relations: `target` is the owner's own database; the mirror, if any, is
  a second column in the same database. Nothing special beyond that.

### 1.4 What stock or older clients do with these columns

Checked against the 0.27.4 source:

- `DatabaseBlockDataSource.propertyMetaGet` returns `undefined` for an unknown
  type, `cellValueGet` returns `undefined`, `Property.renderer$` is `undefined`
  and the table cell (`view-presets/table/pc/cell.ts:131`) renders nothing. The
  header shows the name with no icon. `SingleView.vars$` skips the column, so
  it is not offered for filters or sorts.
- Nothing is rewritten unless a user acts on the column. The one destructive
  path is the "Type" submenu: `propertyTypeSet` finds no converter and writes
  `undefined` into every cell. That is the same for any type change today.
- Server side, `packages/common/reader/src/doc-parser/parser.ts` renders
  unknown column types as the raw value: relation cells become comma joined row
  ids in AI context and markdown, rollup and formula cells are empty. The
  indexer (`reader.ts` around line 800) indexes column names and raw values.
  Harmless.
- Old browser tabs that still run the stock bundle after deploy behave as a
  stock client until reloaded.

## 2. Reading across docs

### 2.1 Primitives that already exist

- `store.workspace.getDoc(docId)` returns the blocksuite `Doc` (null if the id
  is not in the workspace). `doc.meta?.trash` marks trashed docs.
- `doc.load()` (`packages/frontend/core/src/modules/workspace/impls/doc.ts:158`)
  calls `workspace.onLoadDoc(spaceDoc)`, which the app wires to
  `engine.doc.connectDoc` (`modules/workspace/entities/workspace.ts:65`). The
  nbstore frontend then loads from IndexedDB and syncs with the server, and the
  Y.Doc stays connected and live until it is destroyed.
- `doc.getStore({ id })` is cached per id in `StoreContainer`
  (`blocksuite/framework/store/src/model/store-container.ts`). Calling
  `getStore()` with no id creates a new store every time, so the resolver must
  always pass a fixed id.
- `store.getBlock$(id)` (`store.ts:990`) reads the blocks signal, so a computed
  that calls it re-runs when the block appears after load.
- `BlockModel.children` and `childMap` are signals, `props.cells$` and
  `props.columns$` are signals, and `Text.deltas$` is a signal. All of them
  are driven by Y observers, so remote edits propagate without extra wiring.
- App level precedent for loading another doc's database:
  `DocDatabaseBacklinksService.ensureDocLoaded`
  (`modules/doc-info/services/doc-database-backlinks.ts`) uses
  `docsService.open`, `blockSuiteDoc.load()`, `addPriorityLoad(10)` and
  `waitForSyncReady()`, then wraps the model in `new DatabaseBlockDataSource`.

### 2.2 Resolver

New module `database-block/relation/resolve.ts` (app level, see section 4):

```ts
type DatabaseRef = { docId: string; databaseId: string };
type Resolved =
  | { status: 'ready'; model: DatabaseBlockModel; dataSource: DatabaseBlockDataSource }
  | { status: 'loading' }
  | { status: 'missing'; reason: 'doc-deleted' | 'doc-trashed' | 'block-missing' };

function resolveDatabase(from: DatabaseBlockDataSource, ref: DatabaseRef): Resolved;
```

1. Same doc (`ref.docId === from.doc.id`): `from.doc.getBlock$(ref.databaseId)`.
2. Other doc: `from.doc.workspace.getDoc(ref.docId)`; null means
   `doc-deleted`, `meta.trash` means `doc-trashed`.
3. If `!doc.loaded`, schedule `doc.load()` in a microtask (never a side effect
   inside the computed) and ask the optional `RelationDocLoader` (2.3) to raise
   its sync priority.
4. `doc.getStore({ id: 'x-relation' })` and `store.getBlock$(databaseId)`.
   Undefined while the loader says the doc is not yet synced means `loading`;
   undefined after that means `block-missing`.
5. The `DatabaseBlockDataSource` for a target model is cached in a
   `WeakMap<DatabaseBlockModel, DatabaseBlockDataSource>`, so nested rollups
   and mirrors reuse one instance.

The store is writable (no `readonly`), which mirror edits need. Several stores
over one Y.Doc is normal (the editor, peek view and synced doc embeds already do
it), and writes reach the editor's store through Yjs.

### 2.3 When the target doc is not loaded

- First render: the cell shows a muted "Loading..." chip and its JSON value is
  `[]` (filters treat it as empty, which is the honest answer at that moment).
- The doc loads from IndexedDB first (usually milliseconds for a doc this
  browser has seen), then syncs. The block appears through `getBlock$`, and
  every dependent computed re-runs. No manual subscription or polling.
- Readiness comes from `RelationDocLoader`, an interface registered into the
  editor's std container by `patchDatabaseBlockConfigService` (the same file
  that already registers `ExternalGroupByConfigProvider`), backed by
  `WorkspaceService.workspace.engine.doc` (`docState$(docId)` exposes
  `ready`/`synced`, `addPriority`). Property code reaches it the way the member
  preset reaches `UserProvider`:
  `dataSource.serviceGet(EditorHostKey)?.std.getOptional(RelationDocLoaderIdentifier)`.
- Without a loader (data sources created with no editor host, such as the one
  inside `DocDatabaseBacklinksService`), the fallback treats "not found 10 s
  after `load()`" as `block-missing`. Values still update if the block shows up
  later, because the signal is still subscribed.
- Offline: whatever IndexedDB has is shown; it updates when sync resumes.
- Loaded docs stay connected for the session. With a workspace of a few dozen
  related databases this is fine; it is noted as a risk for very large graphs.

### 2.4 Memoisation and the mirror index

`DataSourceBase.cellValueGet$` builds a fresh `computed` per call and several
consumers (cell, filter, sort, footer, group-by) each call `cellValueGet`. For
computed types the hook returns the value of a cached computed instead:

```ts
const cache = new WeakMap<DatabaseBlockModel, Map<string, ReadonlySignal<unknown>>>();
// key `${propertyId}:${rowId}`; the computed closes over the property data signal
```

The mirror's reverse index is one computed per owner column,
`Map<targetRowId, sourceRowId[]>`, built by walking `owner.children` and
`owner.props.cells$`. Every mirror cell in the target database is then an O(1)
lookup that re-runs only when the owner changes.

## 3. Formulas

### 3.1 Language

A Notion compatible subset, so most migrated expressions paste in unchanged.

```
expr     := or
or       := and   (("or" | "||") and)*
and      := not   (("and" | "&&") not)*
not      := ("not" | "!") not | cmp
cmp      := add   (("==" | "!=" | "<" | "<=" | ">" | ">=") add)?
add      := mul   (("+" | "-") mul)*
mul      := unary (("*" | "/" | "%") unary)*
unary    := "-" unary | pow
pow      := postfix ("^" unary)?
postfix  := primary ("." ident "(" args? ")")*      Notion 2.0 method style, a.f(b) == f(a, b)
primary  := number | string | "true" | "false"
          | "prop" "(" string ")"
          | ident "(" args? ")"
          | "(" expr ")"
```

Values: number, string, boolean, date (epoch ms, tagged), list, empty.

Functions (all small, pure):

| group | functions |
|---|---|
| logic | `if(c, a, b)`, `ifs(c1, a1, ..., else)`, `and`, `or`, `not`, `empty(x)` |
| text | `concat(...)`, `join(list, sep)`, `length(x)`, `contains(text, sub)`, `lower`, `upper`, `replaceAll`, `format(x)` |
| number | `round(x, digits?)`, `floor`, `ceil`, `abs`, `min(...)`, `max(...)`, `sum(list)`, `toNumber(x)` |
| date | `now()`, `today()`, `dateAdd(d, n, unit)`, `dateSubtract(d, n, unit)`, `dateBetween(a, b, unit)`, `formatDate(d, pattern)`, `year`, `month`, `day` |
| list | `at(list, i)`, `first`, `last` |

Date math uses `dayjs`, already a dependency of `@affine/core`.

Property references: users type `prop("Name")`. On save the expression is
parsed, names are resolved to property ids, and the stored canonical form is
printed from the AST with `prop("<propertyId>")`. The editor prints it back with
current names. Renaming a column therefore never breaks a formula, as in Notion.

What a reference evaluates to:

| property type | formula value |
|---|---|
| number, progress | number |
| checkbox | boolean |
| date, created-time | date |
| title, rich-text, text, link | string |
| select | option label string |
| multi-select, member | list of strings |
| x-relation, x-relation-mirror | list of linked rows: each reads as its title, and `current.prop("X")` (in `map`, `filter`, ...) reads its property X |
| x-rollup | its own result (number, date or list); a show original or unique rollup of a relation is that relation's linked rows |
| x-formula | its own result |

### 3.2 Parser choice

Hand written tokenizer plus Pratt parser, roughly 250 lines, in
`formula/parser.ts`. The repo has no direct dependency on a parser library
(`acorn`, `esprima` and `@lezer/lr` appear in `yarn.lock` only as transitive
dependencies), a new dependency would change the lockfile and with it the Nix
offline cache hash (section 5), and the grammar is tiny. `new Function` or
`eval` is ruled out: expressions are shared document content.

### 3.3 Types, reactivity and evaluation

- `compile(expression, schema) -> { ast, resultType, evaluate }` is cached in
  a `Map` keyed by `expression` plus the referenced columns' types.
- Static type inference over the AST gives the result type, which
  `jsonValue.type` returns (`t.number`, `t.string`, `t.boolean`, `t.date`,
  `t.array(t.string)`), so filters, sorts, the statistics footer and group-by
  pick the right operators with no extra code. Branches of `if` that disagree
  infer `string`.
- `evaluate(rowId)` reads other cells with `dataSource.cellValueGet`, inside
  the cached computed from 2.4. Preact signals record every read, so a change to
  any referenced cell, a related row, or a rollup underneath re-runs exactly the
  affected formula cells.
- `now()` and `today()` read a module level `minuteTick` signal, updated by one
  `setInterval` that starts on first use.

### 3.4 Errors and cycles

- Parse and unknown property errors are shown under the expression input in
  the settings menu; an invalid expression cannot be saved.
- Runtime errors (wrong argument types, division by zero) throw a
  `FormulaError` caught per cell. The cell shows a small error marker with the
  message as a tooltip, `toJson` returns `null` and `isEmpty` is true.
- Static cycle check at save time: a DFS over formula and rollup dependencies
  within the database rejects `A -> B -> A`.
- Runtime guard for cycles that cross databases (a rollup into a formula that
  rolls back up): a module level `Set` of `${modelId}:${propertyId}:${rowId}`
  being evaluated; re-entry returns a cycle error. Preact's own "Cycle
  detected" error from a computed reading itself is caught the same way.

## 4. Patch surface

### 4.1 Blocksuite hooks (generic, about 30 lines)

These are the only edits to existing upstream files besides the registration
list. Each one is a convergence point that every caller already goes through.

1. `blocksuite/affine/data-view/src/core/property/types.ts`
   Add to `PropertyConfig.rawValue`:
   ```ts
   compute?: (config: WithCommonPropertyConfig<{ rowId: string; propertyId: string; data: Data }>) => RawValue;
   ```
   and widen `toString`'s config with an optional `dataSource?: DataSource`
   (relation needs it to turn ids into titles; existing implementations ignore
   it).
2. `blocksuite/affine/blocks/database/src/data-source.ts`
   In `cellValueGet`, after `meta` is found:
   ```ts
   const compute = meta.config.rawValue.compute;
   if (compute) {
     return compute({ rowId, propertyId, data: this.propertyDataGet(propertyId), dataSource: this });
   }
   ```
   and a public accessor `get model() { return this._model; }` so app code can
   key caches and resolve its own database id.
3. `blocksuite/affine/data-view/src/core/view-manager/cell.ts`
   `stringValue$` passes `dataSource: this.dataSource` to `toString`.
4. `blocksuite/affine/data-view/src/core/property/renderer.ts`
   Add `menu?: (property: Property) => MenuConfig[]` to `Renderer`.
5. `blocksuite/affine/data-view/src/core/common/property-menu.ts`
   `typeConfig` appends `...(property.meta$.value?.renderer.menu?.(property) ?? [])`
   to its group. `typeConfig` is used by all four column menus
   (`table/pc/header/database-header-column.ts`,
   `table/pc-virtual/group/top/header/single-column-header.ts`,
   `table/mobile/column-header.ts`, `core/detail/field.ts`), so per type settings
   appear everywhere with one edit.

Nothing else in blocksuite changes: no new custom elements (the cells are React
via `uniReactRoot`, like `member`), no edits to `spacialProperties`, filters,
sorts or group-by.

### 4.2 App level additions

All under `packages/frontend/core/src/blocksuite/database-block/`:

```
properties/
  index.ts                         + 4 entries in propertiesPresets
  relation/
    define.ts                      x-relation model config (propertyType('x-relation'))
    mirror-define.ts               x-relation-mirror model config (hide: true, compute, setValue)
    view.tsx                       chips cell + row picker popover
    settings-menu.ts               renderer.menu: target picker, show on target, limit
    resolve.ts                     resolveDatabase, data source cache, mirror index
    titles.ts                      row title signal (Text.deltas$, linked doc titles)
    style.css.ts
    __tests__/relation.spec.ts
  rollup/
    define.ts                      x-rollup model config (compute, setValue no-op)
    aggregate.ts                   function table, pure
    view.tsx                       number / date / list rendering
    settings-menu.ts               relation, property, function pickers
    __tests__/aggregate.spec.ts, rollup.spec.ts
  formula/
    define.ts                      x-formula model config (compute, setValue no-op)
    lexer.ts, parser.ts, print.ts  tokenizer, Pratt parser, canonical printer
    types.ts                       static type inference
    eval.ts                        evaluator and function library
    deps.ts                        dependency graph and cycle check
    view.tsx
    settings-menu.ts               expression input with live error line
    __tests__/parser.spec.ts, eval.spec.ts, formula.spec.ts
relation-runtime/
  loader.ts                        RelationDocLoader identifier and app impl
  catalog.ts                       DatabaseCatalog: list databases via the indexer
  compute-cache.ts                 WeakMap cache and cycle guard shared by all three
```

And one edit in
`packages/frontend/core/src/blocksuite/view-extensions/database/database-block-config-service.ts`
to register `RelationDocLoader` and `DatabaseCatalog` into the std container.

`DatabaseCatalog` lists target candidates with the indexer:
`DocsSearchService.indexer.search$('block', { type: 'match', field: 'flavour', match: 'affine:database' }, { fields: ['docId', 'blockId', 'content'] })`.
Without it (no framework), the picker falls back to databases in the current
doc via `store.getModelsByFlavour('affine:database')`.

### 4.3 Filter, sort, group-by and statistics

All of it comes from choosing the right `jsonValue.type`; no matcher code:

| type | `jsonValue.type` | gets for free |
|---|---|---|
| x-relation, x-relation-mirror | `t.array.instance(t.tag.instance(options))`, options = target rows as `{ id, value: title, color }` | multi tag filters (`containsOneOf`, `containsAll`, ...), `isEmpty`, kanban group-by through the `multi-select` matcher (mutable: dragging a card between groups edits the relation), count statistics |
| x-rollup | `t.number`, `t.date`, or for show values `t.array(t.tag(targetOptions))` when the target is select or multi-select, else `t.array(t.string)` | number and date filters, sorts, sum/avg/median footer, group-by |
| x-formula | inferred, see 3.3 | same as the inferred type |

`kanbanGroup` is `{ enabled: true, mutable: true }` for relations and
`{ enabled: true, mutable: false }` for rollup and formula.

Known gaps, accepted:

- `blocks/database/src/adapters/utils.ts` (copy as markdown or HTML table)
  uses blocksuite's `databaseBlockModels`, which never includes app presets
  (`member` and `file` have the same gap), so these columns export as empty.
- Duplicating a relation column copies `mirrorPropertyId`; the duplicate does
  not own the mirror (the mirror points at the original's id), and its settings
  menu clears the stale pointer when opened.

### 4.4 Rebase cost

Five small hunks in blocksuite files plus one line block in two app files; the
rest is new files. Upstream churn in `data-source.ts` (`cellValueGet`) and
`property-menu.ts` is the only likely conflict source; both hunks are a few
lines and mechanical to reapply.

## 5. Build and ship

### 5.1 What the 0.27.4 image serves

Pulled `ghcr.io/toeverything/affine:0.27.4` (amd64, created 2026-08-18; repo
digests `sha256:b649f5ce2384ffdf13c23bccf81d759e15973d59d0b0058af65d895a84373099`
and `sha256:c312116a134184947d98749c8a8e29f4e3bc97f4f2a51c9a3497f9baea2eec2b`,
one is the index and one the amd64 manifest) and inspected it:

- Workdir `/app`, `CMD node ./dist/main.js`, Node 22.23.2.
- `/app/static` (160 MB): the web bundle at the top level (`index.html`,
  `selfhost.html`, `js/` 35 MB, `assets/`, css, four `.wasm`), plus
  `/app/static/admin` (3.5 MB) and `/app/static/mobile` (121 MB). Owned by root,
  mode 755. The bundled web build reports `appVersion:"0.27.4"`.
- Serving logic (`packages/backend/server/src/core/selfhost/static.ts`):
  `/admin` from `static/admin`, then `static/mobile` as a fallthrough static
  root, then `static` itself; unknown routes get `selfhost.html` (because
  `DEPLOYMENT_TYPE=selfhosted`). The mobile HTML is only chosen when
  `env.namespaces.canary`, which needs `AFFINE_ENV=dev`. The deployment does not
  set it, so phones get the web bundle too and only the top level web bundle
  has to change.
- The Dockerfile (`.github/deployment/node/Dockerfile`) just copies
  `packages/frontend/apps/web/dist` to `/app/static`; CI builds it with
  `yarn affine @affine/web build`.

### 5.2 Building only the web frontend

- Toolchain: Node 22 (`.nvmrc` 22.23.2, `engines` `>=22.12 <23`), Yarn 4.18.0
  vendored at `.yarn/releases`, `nodeLinker: node-modules`,
  `enableScripts: false` for third party packages.
- No Rust and no native workspace package is needed for web. `@affine/native`
  is only a dependency of `@affine/electron`; the `.wasm` files come from npm
  packages such as `@toeverything/mermaid-wasm`. The bundler pieces (`@rspack`,
  `@swc/core`, `lightningcss`) are prebuilt npm binaries.
- Steps:
  ```
  yarn install                                    offline, from a prefetched cache
  jq '.version = "0.27.4"' packages/frontend/apps/web/package.json   (BUILD_CONFIG.appVersion)
  BUILD_TYPE=stable GITHUB_SHA=<rev> yarn affine @affine/web build
  -> packages/frontend/apps/web/dist   (contains selfhost.html)
  ```
  The version stamp matters: `getBuildConfig` takes `appVersion` from the web
  package (`0.27.0` in the tag; CI rewrites it with `scripts/set-version.sh`),
  and the realtime gateway rejects clients below `0.26.0`.
- Nix sandbox gotchas, all solved the same way in nixpkgs' `affine` package
  (`pkgs/by-name/af/affine/package.nix`, 0.26.7), which is the template:
  - offline cache: a fixed output derivation running
    `yarn install --immutable --mode=skip-build` with `supportedArchitectures`,
    then `yarn config set cacheFolder` in the real build;
  - `packages/backend/server`: strip it except a `package.json` without
    `postinstall` (`prisma generate` would download engines);
  - root `postinstall` runs `yarn affine init && yarn husky`: set `HUSKY=0`;
  - `GITHUB_SHA` set so `html-plugin.ts` never calls `@napi-rs/simple-git`;
  - no Sentry or R2 variables, so uploads are skipped.
- Unknown until the first real build: wall time and peak memory of the rspack
  production build. Expect minutes and several GB; `NODE_OPTIONS=--max-old-space-size`
  may be needed.

### 5.3 Getting it into the deployment

Recommended: a native quadlet `.build` unit that layers the Nix built bundle
over the pinned upstream image.

```nix
# in modules/nixos/affine.nix (sketch)
webContext = pkgs.runCommand "affine-web-context" { } ''
  mkdir -p $out
  cp -r ${affineWeb} $out/web
  cat > $out/Containerfile <<EOF
  FROM ghcr.io/toeverything/affine:0.27.4@sha256:<digest>
  COPY web/ /app/static/
  EOF
'';

virtualisation.quadlet.builds.affine.buildConfig = {
  file = "${webContext}/Containerfile";
  workdir = "file";                       # SetWorkingDirectory: build context = the store path
  tag = "localhost/affine:0.27.4-patched";
};
# affine and affine-migrate: image = builds.affine.ref;
```

Why this one:

- It is the repo's stated pattern for changing an upstream image: a proper
  `FROM upstream` image built by systemd, with no `podman run` in
  `ExecStartPre`. quadlet-nix supports `builds.<name>.buildConfig` (`file`,
  `workdir`, `tag`), and podman 5.8 supports `.build` units.
- `COPY` overlays: new `selfhost.html`, `index.html` and hashed chunks win,
  `admin/` and `mobile/` stay exactly as shipped. Old hashed chunks remain as
  unreferenced files, which is harmless.
- The upstream image is pulled by podman as now, not copied into the Nix store
  (a `dockerTools.pullImage` plus `buildLayeredImage { fromImage }` would put a
  616 MB tarball and a second copy of it in the store on every bundle change).
- One `version` binding drives both the base tag and the source tag, so the
  server and web bundle can never be mismatched.

Rejected:

- Bind mounting the bundle over `/app/static`: hides `admin/` (the admin panel
  would break) and would need the bundle and admin rebuilt together, or a list
  of per file mounts that changes every release.
- `dockerTools.buildLayeredImage` with `fromImage`: works, but costs the store
  space above and adds a `pullImage` hash to maintain.
- Building inside the Containerfile (multi stage with `yarn install` from the
  network) at activation: slow, non reproducible, network at boot.

Fallback if the sandbox build proves too painful: let the fork's GitHub Actions
run the same `yarn affine @affine/web build` and attach `web-dist.tar.zst` to a
release; dots fetches it with `fetchzip` and a hash, and section 5.3 is
unchanged.

### 5.4 Where the patch lives

Recommended: a fork of AFFiNE on its own branch (`dots/v0.27.4` based on tag
`v0.27.4`), with a small `flake.nix` exposing `packages.x86_64-linux.web`
(the bundle) and this design doc. dots takes it as a flake input and only builds
the `.build` unit.

- Most of the patch is new files across about 30 paths; as `.patch` files in
  dots it would be thousands of lines of diff in a NixOS config repo, and every
  upstream bump would mean regenerating them by hand. A branch rebases with git.
- It matches the "full apps get their own repo plus flake input" convention.
- The lockfile is untouched (no new dependencies), so the offline cache hash
  only changes when the upstream base changes.
- Upgrade flow: `git rebase --onto v0.28.x v0.27.4 dots/v0.27.4` into a new
  `dots/v0.28.x` branch, run the unit tests, update the cache hash, bump
  `version` in dots.

## 6. Migrating the imported Notion data

### 6.1 Current state

The import used Notion's HTML export through AFFiNE's Notion importer
(`blocksuite/affine/blocks/database/src/adapters/notion-html.ts`, whose
`ColumnClassMap` only knows select, multi-select, number, checkbox, text, title
and date). Every database cell was then rewritten from Notion's internal web
API (`/api/v3`, the calls the logged-in page makes), and formula and rollup
values came from the `_all.csv` files of a Markdown and CSV export. Result:

| Notion type | AFFiNE column now | cell content |
|---|---|---|
| relation | `rich-text` | comma separated; a related row that has its own AFFiNE page is an inline `LinkedPage` reference, the others are plain titles |
| formula, rollup | `rich-text` | the value as text, frozen at export time |
| rollup of a relation (Events "Speakers", Speakers "Event(s)") | `rich-text` | page links or titles, like a relation |
| select, status | `select` | |
| multi-select | `multi-select` | |
| number | `number` | |
| date | `date` | ms at midnight New York time |
| people | `rich-text` | names |
| files | `rich-text` | links to uploaded files |

People and files are out of scope here (they map to the stock `member` and
`file` types, a separate migration).

There is no Notion API token. Notion data is reachable only through the
logged-in browser session the import used, and exports download only inside it
(a signed export link fetched elsewhere returns a 403 page).

### 6.2 Sources of truth

Everything comes from `/api/v3` through that browser session:

- Relation values: each row's record lists related pages by Notion id. Plain
  title text in the current cells is not a reliable key (titles repeat), so it
  is used only to verify.
- Schemas: the collection record (`loadPageChunk` / `syncRecordValues` on the
  database's collection) holds every property's definition: relation target
  collection and its synced (dual) property, rollup relation, target property
  and aggregation, and formula expressions. This replaces the public API route
  and the token it would need.
- Frozen formula and rollup text in the current cells: kept only to verify the
  new computed values (6.4 step 4).

The script that already rewrote the cells from `/api/v3` is the natural place
to also dump `{ collections, properties, rows: { notionId, relations } }` as
JSON; the AFFiNE side script (6.4) consumes that file.

### 6.3 Mapping Notion pages to AFFiNE rows

Build `notionPageId -> { docId, databaseId, rowId }`:

1. Rows whose related pages became AFFiNE pages: the current relation cell
   already holds `LinkedPage` references, which give the linked doc id. Map
   that doc id to the row whose title links to the same doc (the importer makes
   row titles link to the row page).
2. Other rows: match per target database on exact title against the `/api/v3`
   dump, which gives each Notion row's title and id.
3. Report unmatched and ambiguous titles for hand resolution instead of
   guessing.

If the earlier rewrite script kept a Notion id to AFFiNE row id map, use it
directly and skip both steps.

### 6.4 The migration itself

A browser console script run against the patched app (it needs the new types
registered), one database at a time, idempotent:

1. Load the source database's doc and model (`currentEditor.std.workspace.getDoc(id)`,
   `load()`, `getStore({ id: 'x-relation' })`).
2. Relation column: read every row's current text cell first and keep it, then
   use the data source API directly, never the Type menu (its converter would
   wipe the cells): `propertyAdd` an `x-relation` column with the same name,
   `propertyDataSet(id, { target, mirrorPropertyId, limit })`, then
   `cellValueChange(rowId, id, mappedRowIds)` for every row from the export.
   Create the mirror on the target in the same pass for Notion "dual" relations,
   and skip the Notion synced property column on the target side (it becomes
   the mirror). Relation type rollups (Events "Speakers", Speakers "Event(s)")
   become `x-rollup` with `show_original` over the relation, not new relations.
3. Rollup and formula columns: add `x-rollup` / `x-formula` with the settings
   from 6.2; formulas are translated from Notion syntax (mostly identical for
   the subset in 3.1; anything outside it is listed for hand rewriting).
4. Verify: compare each new computed value's `stringValue$` with the old text
   cell; print mismatches.
5. Only then delete the old text columns (or keep them hidden in views until
   trusted).

Undo is per store, so do this on a copy of the workspace first or after a
Postgres dump (decision point D5).

### 6.5 The club's formulas and rollups, and two corrections

Read from Notion on 2026-12-03 (formula v2 code, property references matched
by id, since some tokens carry stale names). Each converts as below; the
Phase 3 tests (`formula/__tests__/club.spec.ts`) check every one against
Notion's exported results.

Formulas (`x-formula`):

| database | column | expression | notes |
|---|---|---|---|
| Events / Meetups | Showing Up | `divide(round(multiply(divide(prop("Attendees"), prop("RSVPs") + prop("Meetup.com RSVPs")), 100)), 100)` | format `percent`; Notion's token says "Registrations" for RSVPs; an empty number adds as 0 next to a number, and with every input empty Showing Up and Summary are empty (Notion's empties propagate through `*`, `round` and text `+`) |
| Events / Meetups | Summary | `round(prop("Showing Up") * 100) + "% (" + prop("Attendees") + " out of " + (prop("RSVPs") + prop("Meetup.com RSVPs")) + ")"` | |
| Talks | Date | `prop("🎫 Event").map(current.prop("Date")).sort().first()` | result type date |
| Speakers | Last Spoke | corrected, see 1 below | Notion's token says "Events" for Event(s) |
| Speakers | Status Formula | `if(equal(first(prop("Status")), "Potential"), "a1-" + first(prop("Status")), if(includes(["Declined", "Dropped"], first(prop("Status"))), "z2" + first(prop("Status")), first(prop("Status"))))` | unchanged; works once Status is corrected, see 2 below |

Rollups (`x-rollup`, all `show_original`):

| database | column | relation | target property |
|---|---|---|---|
| Events / Meetups | Speakers | Talks (mirror of Talks' 🎫 Event) | 👪 Speaker(s) |
| Speakers | Event(s) | Talk(s) (mirror of Talks' 👪 Speaker(s)) | 🎫 Event |
| Speakers | Status | Talk(s) | corrected, see 2 below |
| Meeting Notes | Event RSVP Rate | 🎫 Event | Summary |
| Sponsorships | Received | Tracked Income | Amount |

Two Notion bugs are fixed in the conversion; Notion itself stays as it is:

1. **Speakers, Last Spoke** took the earliest event (`.sort().first()`). It
   converts to the latest dated event:
   `prop("Event(s)").map(current.prop("Date")).filter(!empty(current)).sort().last()`.
   The `filter` drops events without a date, which `sort()` places last.
2. **Speakers, Status** rolled up the talks' Title, so Status Formula's
   Potential, Declined and Dropped branches never fired. It converts to
   `{ relationPropertyId: <Talk(s)>, targetPropertyId: <Talks' Status>, fn: 'show_original' }`.

## 7. Phasing and test plan

Each phase is a tag on the fork (`v0.27.4-dots.1`, `.2`, `.3`), a dots input
bump, and the user's own rebuild.

### Phase 1: Relation

Code: 4.1 hooks 1, 2, 3, 4, 5; `relation/`, `relation-runtime/`.

Unit tests (vitest, root project picks up `packages/frontend/**/*.spec.ts`;
`TestWorkspace` from `@blocksuite/affine/store/test` with the store extensions
from `getStoreManager()`, as `blocksuite/utils/markdown-utils.spec.ts` does):

- two docs, a database in each; set relation; read back ids and titles;
- mirror values derived; editing the mirror writes the owner cells;
- deleting a target row drops it on read and on the next write;
- doc not loaded: `loading`, then `ready` after `load()`, without re-creating
  the computed;
- retarget and "remove from target" clean up; orphan mirror shows removed state;
- `limit: 'one'`;
- stock behaviour: with `externalProperties` empty, `cellValueGet` returns
  `undefined` and nothing is written.

Manual: link two databases in two docs; edit from both sides; second browser
session sees changes live; filter with "contains one of"; kanban grouped by the
relation, drag a card; reload with the target doc never opened in this session.

### Phase 2: Rollup

Functions: `show_original`, `show_unique`, `count_all`, `count_values`,
`count_unique`, `count_empty`, `count_not_empty`, `percent_empty`,
`percent_not_empty`, `sum`, `average`, `median`, `min`, `max`, `range`,
`earliest_date`, `latest_date`, `date_range`, `checked`, `unchecked`,
`percent_checked`, `percent_unchecked`. Not reusing `core/statistics`: its
`impl` functions return display strings, rollups need typed values.

Unit tests: table driven tests for `aggregate.ts`; rollup through a mirror;
rollup of a rollup across three databases updates when a checkbox two levels
down changes; cross database cycle returns a cycle error instead of hanging.

Manual: Notion style progress (percent checked) on a projects table, sum of
estimates, latest due date; sort and filter on the rollup; footer statistics.

### Phase 3: Formula

Unit tests: parser (precedence, method chaining, errors with positions),
canonical print round trip and rename survival, type inference, every function,
same database cycle rejected at save, reactive update when a referenced cell or
a related row changes, `now()` tick.

Manual: paste the migrated Notion expressions; error display; filter and sort
on a formula; formula over a rollup over a relation.

## 8. Decision points

- D1: type ids with the `x-` prefix (recommended) or bare `relation`, `rollup`,
  `formula`.
- D2: Nix sandbox build of the bundle (recommended) or a CI built release asset.
- D3: fork visibility. The frontend is MIT; a public fork is fine, a private
  one needs flake input authentication on the NixOS host.
- D4: schema source for rollup settings, formula expressions and relation
  targets: dump it from `/api/v3` in the logged-in browser session
  (recommended, no token exists) or enter it by hand.
- D5: where to run the data migration first: a copied workspace, or production
  after a Postgres dump.
- D6: mirror columns editable (recommended, Notion behaviour, writes the owner
  doc) or read only. Editing a mirror is not undoable from the target doc's
  editor, since the write lands in another doc's history.

## 9. Risks

- Cross doc writes and undo: mirror edits and migration writes go through a
  second store on another doc, outside the current editor's undo stack.
- Block id regeneration: copy and paste or duplicating a database regenerates
  row ids; relations into the copy are not carried over (same as Notion's
  duplicate behaviour for external relations, but silent here).
- Load amplification: opening one doc can connect every doc that its relations
  and rollups reach, transitively. Fine at tens of docs; worth watching.
- Upstream drift: `cellValueGet`, `PropertyConfig` and `typeConfig` are the
  hook points; a refactor there means re-deriving the hooks on rebase.
- Build fragility: the first Nix build of a 0.27 monorepo has unknown memory and
  time needs, and the offline cache hash changes on every upstream bump.
- Version lockstep: the server image and the web bundle must come from the same
  tag; the module must derive both from one value.

## 10. Relative date filters

Added with Phase 2. The Notion import froze relative view filters ("today",
"last week", "past 30 days", "next year") into absolute dates, so those views
drift further from what they meant every day. Stock data-view has only two
date filters, `before` and `after` an absolute date.

### 10.1 Data model

A filter condition keeps its shape, `{ type: 'filter', left, function, args }`.
Three new filter functions take one argument of a new data type,
`RelativeDate`, whose literal value is one of:

```ts
type RelativeDate =
  | { kind: 'period'; unit: 'day' | 'week' | 'month' | 'year'; offset: number }
  | {
      kind: 'days';
      direction: 'past' | 'next';
      count: number;
      unit?: 'day' | 'week' | 'month' | 'year';
    };
```

- `period`: the calendar day, week, month or year containing today, shifted
  by `offset` units: day `-1, 0, 1` is yesterday, today, tomorrow; week, month
  and year `-1, 0, 1` are last, this and next. Weeks start on Sunday, as
  `date-fns` does by default.
- `days`: today and the `count` units before it (`past`) or after it
  (`next`), shifted with the matching `date-fns` `add*`. `unit` defaults to
  `day` and is left out for days, so values stored before it existed keep
  their meaning. The editor reads "10", "3 weeks", "6 months" or "10 years".

Each value resolves to a range `[start, end]` of local time when the filter
runs:

| function | label | true when the date `d` is |
|---|---|---|
| `x-date-is-relative` | Is (relative) | `start <= d <= end` |
| `x-date-before-relative` | Before (relative) | `d < start` |
| `x-date-after-relative` | After (relative) | `d > end` |

An empty date matches none of them. The `x-` prefix reserves the names
against a future upstream function with another argument shape, as D1 does
for property types. "Is (relative)" also gives a new row created in the
filtered view the range's start as its default date, like the existing
filters do.

### 10.2 What stock or older clients do

- `evalFilter` returns `true` for a function name it does not know, so a stock
  client keeps every row for that condition: the view shows more rows, never
  fewer, and other conditions still apply.
- The filter bar finds no function config, so the condition's button shows
  no text. Opening it and choosing a function replaces the condition; nothing
  is rewritten until the user does that.
- The server and the indexer do not evaluate view filters.

### 10.3 Hook points

All in `blocksuite/affine/data-view/src/core`, generic, no new dependency:

- `logical/type-presets.ts`: the `relativeDate` data type.
- `filter/relative-date.ts` (new): the value schema, range resolution and
  labels.
- `filter/filter-fn/date.ts`: the three functions.
- `filter/literal/define.ts`: the argument editor (preset periods, and past or
  next N days, weeks, months or years).

The range is computed from `Date.now()` each time the filter is evaluated,
which happens whenever the view's rows or filter change or the view is
opened. A view left open across midnight keeps the previous day's range
until one of those happens.

## 11. Member filters

Stock data-view offers a Members column (`array<user>`) only "is empty" and
"is not empty": the tag functions need `array<tag>`. Two generic functions in
`data-view/src/core/filter/filter-fn/member.ts` add person filters:

| function | label | true when the row's members |
|---|---|---|
| `x-member-contains-one-of` | Contains one of | include any listed member |
| `x-member-does-not-contain-one-of` | Does not contain one of | include none of them |

The value is a list of user ids and `{ $var: 'me' }`. "Me" resolves to the
signed in user each time the filter runs (`currentUserId$`, which the app keeps
on the auth session), so one "My tasks" view shows each person their own
rows; signed out, "Me" matches no one. An empty list matches every row, as the
tag filters do. A "Contains one of" filter gives a new row (table, kanban "+",
calendar) its first member, "Me" resolved.

The value editor lists "Me" and the workspace members from the column type's
`UserListService` with a search box; chip labels name the members through its
`UserService`. The filter chip checks stored values against the function's
declared argument types, as `evalFilter` does, so "Me" shows in the label.

Stock clients do not know the function names; `evalFilter` keeps every row for
them and the chip shows only the column name, as for the relative date
filters.
