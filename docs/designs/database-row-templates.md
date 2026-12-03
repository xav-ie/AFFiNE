# Database row templates (patch on dots/v0.27.4)

Status: design, not implemented. Base: branch `dots/v0.27.4` (relation, rollup,
relative date filters; formula in progress). Builds on the patterns in
`database-relation-rollup-formula.md`: generic blocksuite hooks of a few lines,
features as app level code under
`packages/frontend/core/src/blocksuite/database-block/`, services handed to
blocksuite through the std container from
`view-extensions/database/database-block-config-service.ts`.

Goal (Notion behaviour): a database has page templates. "New" offers them; a
template creates the row with the template's body and preset property values;
one template can be the default.

## 1. What 0.27.4 already has

| Piece                                                                                                                    | Where                                                                                                                                                                                                                                                                                                                                                                        | Reusable as is?                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Template docs: a doc property `isTemplate` in the workspace DB (`docProperties` table, `modules/db/schema/schema.ts:30`) | `modules/template-doc` (`TemplateDocListStore.getTemplateDocIds`, `watchTemplateDocs`)                                                                                                                                                                                                                                                                                       | yes, templates stay ordinary template docs       |
| Template picker UI                                                                                                       | `modules/template-doc/view/template-list-menu.tsx`                                                                                                                                                                                                                                                                                                                           | yes, for "Add template"                          |
| Workspace level defaults (`pageTemplateId`, `journalTemplateId`)                                                         | `TemplateDocSettingStore`, per user (userdata DB)                                                                                                                                                                                                                                                                                                                            | no, per user and per workspace, not per database |
| Body copy                                                                                                                | `DocsService.duplicateFromTemplate(sourceDocId, targetDocId?)` (`modules/doc/services/docs.ts:309`)                                                                                                                                                                                                                                                                          | yes                                              |
| Empty doc starter bar with "Template"                                                                                    | `blocksuite/block-suite-editor/starter-bar.tsx` (`handleSelectTemplate` calls `duplicateFromTemplate(templateId, doc.id)`)                                                                                                                                                                                                                                                   | yes, extended                                    |
| A page per row                                                                                                           | a row is an `affine:paragraph` child of the database; its "page" is a linked doc whose `LinkedPage` reference is the row's whole title. `NoteRenderer.addNote` (`blocks/database/src/detail-panel/note-renderer.ts`) creates it from the center peek ("Click to create a linked doc in center peek"); `isPureText`/`getSingleDocIdFromText` (`utils/title-doc.ts`) detect it | yes, same representation                         |

How `duplicateFromTemplate` copies: it snapshots the source root's children with
a `Transformer` and `replaceIdMiddleware`, imports them under the target root,
then copies doc properties except `id`, `isTemplate`, `journal`. In
`replaceIdMiddleware` (`blocksuite/affine/shared/src/adapters/middlewares/replace-id.ts:108`)
`affine:embed-synced-doc` and `affine:embed-linked-doc` keep their `pageId`
whenever that doc exists (`if (!docCRUD.get(original))` only rewrites missing
ones). So synced embeds in a template stay embeds of the same shared page, not
flattened copies, with no extra code. It does not copy the root title.

What is missing: any link between a database and templates, presets, a per
database default, and template choice at row creation.

## 2. Data model

One new optional prop on the database block:

```ts
// blocksuite/affine/model/src/blocks/database/database-model.ts
export type DatabaseBlockProps = {
  ...
  rowTemplates?: {
    templates: Array<{
      id: string;                         // stable, nanoid
      docId: string;                      // an isTemplate doc
      name?: string;                      // menu label; defaults to the doc title
      title?: string;                     // row title pattern, e.g. "Regular Meeting: {{today}}"
      presets: Record<string, unknown>;   // propertyId -> raw cell value, or { $var: 'today' | 'creator' }
    }>;
    defaultId: string | null;
  };
};
// schema default: rowTemplates: undefined (like `comments`)
```

Stored as `prop:rowTemplates`, a `Y.Map` (native2Y). Presets are raw cell
values in the column's own format, so applying one is `cellValueChange`, and a
preset survives column renames (keyed by property id). Presets for computed
types (`x-rollup`, `x-formula`, `x-relation-mirror`, `created-*`) are rejected
at save.

Variables:

| where                       | syntax                                                          | resolves to                                             |
| --------------------------- | --------------------------------------------------------------- | ------------------------------------------------------- |
| date presets                | `{ $var: 'today' }`                                             | start of today, local time, ms                          |
| member presets              | `{ $var: 'creator' }`                                           | the creating user's id (`AuthService.session.account$`) |
| title pattern and body text | `{{today}}`, `{{date}}` (long form), `{{creator}}`, `{{title}}` | substituted once at creation                            |

Body substitution walks the new doc's text blocks (`Text.deltas$`, replace
inside inserts only, attributes kept). About 60 lines; "cheap" holds.

### Stock and older clients

`BlockSyncController._parseYBlock` (`blocksuite/framework/store/src/model/block/sync-controller.ts:245`)
loads every `prop:*` key, known or not, and never deletes one, so a stock
client keeps `rowTemplates` untouched and simply ignores it: New creates a
blank row as today. Snapshots (copy and paste of the database) carry the prop
along, so a pasted database keeps its templates. Template docs stay plain
template docs, usable from the stock starter bar. The server reader ignores the
prop.

Alternatives rejected: a hidden column (shows up in property lists and the row
detail panel on stock clients), a workspace DB table (a schema change in
`modules/db`, and the template list would not travel with copied databases),
fields on the template doc (one template could not serve two databases with
different presets).

## 3. Behaviour

### 3.1 Applying a template to a row

`RowTemplateService.apply(dataSource, rowId, templateId)`:

1. Synchronous, in the row's creation transaction: write each preset with
   `dataSource.cellValueChange` (variables resolved), set the row title text to
   the resolved title pattern (or the template name).
2. Asynchronous: `docsService.duplicateFromTemplate(template.docId)` into a new
   doc; set its root title and doc meta title to the row title; substitute body
   variables; then replace the row title text with a single `LinkedPage`
   reference to the new doc, exactly as `NoteRenderer.addNote` does.
3. If step 2 fails (template trashed, offline before the template ever synced),
   the row keeps its presets and plain title and a toast says the body was not
   copied; the row page can still be templated later (3.3).

Precedence when a row is created inside a group or a filtered view: template
presets first, then the existing filter defaults (`generateDefaultValues`) and
the clicked group's value, which `TableSingleView.rowAdd` and
`KanbanSingleView.addCard` already apply after `super.rowAdd`. So the group the
user clicked always wins.

### 3.2 Where the choice is offered

| UI                                                                           | behaviour                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| toolbar New button (`widget-presets/tools/presets/table-add-row/add-row.ts`) | click: default template, or blank if none. A chevron next to it (shown when the database has templates) opens a menu: each template, "Empty", a divider, "Add template...", "Manage templates..." |
| table "+ New Record" row, Enter on the last row, calendar add                | default template, or blank                                                                                                                                                                        |
| kanban group header "+" (`kanban/pc/group.ts:117`)                           | opens the same template menu when templates exist (one extra click); footer "+ New" uses the default                                                                                              |
| row center peek, row has no page yet (`NoteRenderer.renderNote`)             | instead of the single "Click to create a linked doc" line: "Empty page" plus one button per template                                                                                              |
| row page that exists but is empty (starter bar)                              | the Template badge lists this database's templates first, and picking one also applies presets                                                                                                    |

The starter bar finds "this doc is a row of database X" with
`DocDatabaseBacklinksService.watchDbBacklinkRows$(docId)`, which already returns
`{ docId, databaseBlockId, rowId }` for rows linking to the doc.

### 3.3 Managing templates

"Manage templates..." opens a small React dialog (app level):

- list with rename, reorder, remove, "Set as default";
- "Add template...": `template-list-menu` over the workspace's template docs,
  plus "New template" which creates a doc, marks it `isTemplate`, opens it;
- per template: title pattern input; presets shown read only as property name
  and value; "Take presets from row..." copies the non empty raw values of a
  chosen row (excluding title and computed columns); per date and member
  column, "Use creation date" / "Use creator" toggles that store `$var`.

Taking presets from a filled in sample row reuses every existing cell editor
instead of building a second property form.

## 4. Patch surface

Blocksuite (about 120 lines in 6 files):

1. `blocksuite/affine/model/src/blocks/database/database-model.ts`:
   `rowTemplates?` type and `undefined` default (about 15 lines with the type).
2. `blocksuite/affine/data-view/src/core/view-manager/single-view.ts`:
   `SingleViewBase.rowAdd` calls an optional `RowCreateHook` service after
   `dataSource.rowAdd` (5 lines, plus the identifier in `core/`). Every UI path
   converges here; `databaseViewInitTemplate`, imports and scripts call
   `dataSource.rowAdd` directly and stay untemplated.
3. `blocksuite/affine/blocks/database/src/database-block.ts`: copy
   `RowCreateHook` and `RowTemplateMenuProvider` from `std.provider` into the
   data source in its `init` callback, next to `ExternalGroupByConfigProvider`
   (6 lines).
4. `widget-presets/tools/presets/table-add-row/add-row.ts`: chevron and menu
   from `RowTemplateMenuProvider` (about 40 lines).
5. `view-presets/kanban/pc/group.ts`: header "+" opens the provider menu when
   it returns items (about 15 lines).
6. `blocks/database/src/detail-panel/note-renderer.ts`: template buttons from
   the provider (about 35 lines).

The menu provider returns lit `MenuConfig[]` (same type the property `menu` hook
uses). Choosing a non default template wraps the add in
`provider.withTemplate(id, () => logic.addRow('start'))`, a synchronous scope
the hook reads, so no `rowAdd` signature changes.

App level (about 700 lines plus tests), under
`packages/frontend/core/src/blocksuite/database-block/row-templates/`:

```
service.ts         RowTemplateService: list, apply, withTemplate, CRUD on rowTemplates
variables.ts       $var resolution, {{...}} substitution in title and body
menu.ts            RowTemplateMenuProvider (lit MenuConfig)
manage-dialog.tsx  manage templates, presets from row
__tests__/
```

plus registration in `database-block-config-service.ts` (needs `framework`:
`DocsService`, `TemplateDocService`, `AuthService`) and the starter bar change in
`blocksuite/block-suite-editor/starter-bar.tsx` (about 30 lines).

Rebase risk: low. Hunks 2, 3 and 4 touch files that rarely change; the model
hunk is a type plus one default.

## 5. Tests

Unit (vitest, `TestWorkspace` as in the relation tests' `fixture.ts`):

- presets applied, variables resolved (fake clock), computed columns rejected;
- precedence: group value and filter default override a preset;
- body copy with a `Transformer` and `replaceIdMiddleware` over two docs: an
  `affine:embed-synced-doc` keeps its `pageId`, a paragraph gets new ids,
  `{{today}}` substituted, root title set;
- `withTemplate` scope only affects the one add;
- stock behaviour: a model with `rowTemplates` and no hook registered adds a
  blank row and leaves the prop byte for byte unchanged.

Manual: New with and without a default; chevron menu; kanban "+"; center peek
buttons; empty row page starter bar; synced embed in the new row page edits the
shared page; offline creation then reconnect; a second browser sees the row and
page appear.

## 6. Migrating the existing club templates onto Meeting Notes

Current state: the Notion templates now exist as AFFiNE pages in the club's
"Templates" folder ("Regular Meeting:", "Post-\*-Meetup"), containing embedded
synced pages.

One off console script on the patched app:

1. Find the docs in the folder (`OrganizeService` folder tree, or by title) and
   mark each `isTemplate` (`docsService.list.doc$(id).value.setProperty('isTemplate', true)`)
   if not already.
2. Presets: Notion templates are pages in the collection flagged as templates;
   their property values are the presets. Dump them through `/api/v3` in the
   logged in Notion session (same route as the earlier cell rewrite) and map
   each property name to the Meeting Notes property id, and select option names
   to option ids.
3. Default: Notion's per view default template id, from the same dump.
4. Write `rowTemplates` on the Meeting Notes database model in one transaction:
   `{ templates: [{ id, docId, name: 'Regular Meeting', title: 'Regular Meeting: {{today}}', presets }, ...], defaultId }`.
5. Check: create one row from each template; confirm the synced embeds point at
   the shared pages (not copies), presets set, title resolved.

The template docs stay where they are; nothing in them changes except the
`isTemplate` flag.

## 7. Decisions for the user

- R1: title patterns. Notion titles like "Regular Meeting:" probably meant
  "Regular Meeting: @Today"; confirm the pattern per template.
- R2: default template applied on every UI row creation (Notion behaviour,
  recommended) or only on the New button.
- R3: should template choice create the row page immediately (recommended; the
  body is the point) or only when the row is opened.
- R4: kanban "+" with templates: always ask (recommended) or use the default.
