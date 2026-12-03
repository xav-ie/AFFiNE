# AFFiNE databases as the source of truth for automation

Status: research and recommendation; no patch yet. Base: `dots/v0.27.4` web
bundle on a stock 0.27.4 server.

Goal: database changes drive external tools (email drafts, GitHub PRs,
Eventbrite drafts), results are written back into the row, and later event
platforms sync both ways.

## 1. Reading and writing rows from outside

### 1.1 What the stock server offers

| Route                                                                           | Read                                     | Write                   | Change detection                                                                                                                                                                                         | Notes                                                                                  |
| ------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| MCP `/api/workspaces/:id/mcp`                                                   | docs as markdown                         | doc level               | none                                                                                                                                                                                                     | gated by `@CopilotEnabled`; AI is off here; no cell model                              |
| GraphQL                                                                         | doc metadata, permissions                | no doc content          | none                                                                                                                                                                                                     | not a content API                                                                      |
| REST `GET /api/workspaces/:id/docs/:guid` (`core/workspaces/controller.ts:175`) | full Yjs update for one doc              | no                      | no                                                                                                                                                                                                       | plain HTTP, fine for snapshots                                                         |
| socket.io sync (`core/sync/gateway.ts`)                                         | `space:load-doc` with state vector diffs | `space:push-doc-update` | yes: `space:broadcast-doc-updates` to everyone joined to the workspace room, for every doc, with `editor` (user id); `space:load-doc-timestamps` returns docs changed since a timestamp, for catching up | what the web client uses                                                               |
| patched server hooks                                                            | anything                                 | anything                | events                                                                                                                                                                                                   | means building and maintaining the server image (Rust native module, Prisma); rejected |

Recommendation: a headless Yjs client over the sync protocol. It is the only
route that both writes cells and gets pushed changes, it needs no server patch,
and it behaves like one more collaborator, so CRDT merging with people editing
at the same moment is correct by construction.

### 1.2 The headless client ("bridge")

- Speaks socket.io v4 (`transports: ['websocket']`), `space:join` with
  `spaceType: 'workspace'` and `clientVersion: '0.27.4'` (the gateway rejects
  unsupported versions), then `space:load-doc` per watched doc and
  `space:push-doc-update` for writes.
- Keeps a `Y.Doc` per watched doc (the docs holding the watched databases and
  their row pages), applies broadcasts, persists `encodeStateAsUpdate` to disk
  so a restart only fetches a state vector diff, and on reconnect calls
  `space:load-doc-timestamps` with the last seen timestamp.
- A small row codec (about 200 lines) reads and writes the database block
  directly on Yjs, mirroring `blocks/database/src/utils/block-utils.ts`:
  `blocks.get(dbId).get('prop:columns' | 'prop:cells' | 'sys:children')`, row
  titles from each paragraph's `prop:text` `Y.Text`, `updateCell` semantics for
  writes (replace `{ columnId, value }`), and row creation as a new
  `affine:paragraph` block map plus a push into `sys:children`. Value decoding
  per column type: select ids to labels via column `data.options`, dates as ms,
  `x-relation` as row id arrays (resolve titles with the target database),
  rich text as `Y.Text`. It does not evaluate formulas or rollups; those are
  derived in the browser, so rules key off stored columns, or the bridge
  reimplements the few rollups a rule needs.
- Emits row level events by diffing each watched database before and after an
  update: `{ databaseId, rowId, changed: { propertyId: { before, after } }, editor }`.
- Exposes a local HTTP API: `GET rows`, `GET row`, `PATCH row cells`,
  `POST row`, guarded by a bearer token from sops.

### 1.3 Auth and identity

- Deployment facts: sign in is AFFiNE's OIDC provider backed by Cloudflare
  Access; password sign up is off; Access covers the public hostname at the
  Cloudflare edge only.
- A dedicated bot member ("Club Bot"): an Access identity added to the Access
  policy, signed in once in a browser so AFFiNE creates the account, then
  invited to the workspace as editor. It uses one of the 10 member seats.
- Token: the native client flow. `/api/auth/session/exchange` turns a one time
  exchange code (from `open-app` sign in) into a refresh token plus a 15 minute
  access JWT; `/api/auth/session/refresh` rotates them (`token.refreshIdleTtl`
  30 days, `token.refreshAbsoluteTtl` 180 days by default, configurable up to
  730 days in the module's `config.json`). The socket authenticates with
  `handshake.auth = { tokenType: 'jwt', token }` (`AuthWebsocketOptionsProvider`
  in `core/auth/guard.ts`). The rotating refresh token lives in the bridge's
  state directory, not sops (it changes on every refresh); bootstrapping it is
  a one time step for the user.
- Network: the bridge runs on the same host and talks to the AFFiNE container
  through the local traefik route, never through Cloudflare, so Access is not
  in the path.
- Attribution: every write is authored by the bot user, visible in history, and
  broadcasts carry `editor = botUserId`, which the loop guard uses (4.3).

Fallback if the bot seat or the refresh dance is unwanted: the bridge could use
a long lived cookie session of a human account. Not recommended: actions would
look like that person's edits and the loop guard loses its editor signal.

### 1.4 Events versus polling

Events. The bridge holds one socket and receives every workspace update as it
happens (sub second). Polling with `load-doc-timestamps` is the built in
catch up path after downtime, so nothing is lost while the bridge is down.

## 2. Where rules live

| Option                                                  | Verdict                                                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| a "trigger" column (checkbox or select "Create drafts") | good as an explicit human trigger; cheap; used for "do it now" rules                                    |
| per database config in column data                      | invisible on stock clients, needs UI in the patch, and rules need code anyway (API payloads, templates) |
| a rules page in AFFiNE                                  | readable, but parsing prose or tables into executable rules is a second language                        |
| code in the automation app                              | testable, versioned, can call any API; **recommended**                                                  |

Recommendation: rules are TypeScript in the automation app, one module per
rule, declared against database and property ids:

```ts
rule({
  id: "events.confirmed",
  database: EVENTS, // { docId, databaseId }
  when: changed(STATUS, { to: "Confirmed" }, { by: "human" }),
  run: [eventbriteDraft, gmailAnnouncementDraft],
  writeBack: { [EVENTBRITE_URL]: "eventbrite.url", [ANNOUNCEMENT_DRAFT]: "gmail.draftUrl" },
});
```

AFFiNE stays the place people act: the trigger is a normal edit (Status), the
outputs are normal columns (link columns for draft URLs, a text column "Bot
log" for the last result or error). Rule definitions are listed read only in
the automation app's UI.

## 3. Where it runs

The constraint that decides it: Executor apps run on workerd. They get storage,
accounts with OAuth refresh, webhooks, scheduled mutations (60 s minimum) and
durable workflows with idempotent steps, but no long lived background process
(the docs list durable background jobs as deferred), and app to app tool calls
are deferred too.

Recommendation: split it.

- **Bridge: a small NixOS service** (Node, `yjs` and `socket.io-client`, about
  700 lines plus a Nix module of about 80). It holds the socket and the Yjs
  state and knows nothing about Gmail or Eventbrite. It posts row events to an
  Executor webhook and serves the row HTTP API. Lives in its own repo with a
  flake output, per the "full apps get their own repo" convention, wired as a
  systemd service (no container needed).
- **Automation app: an Executor app** (about 800 lines). Rules, the idempotency
  ledger in app SQL, workflows whose steps call Eventbrite, Gmail and GitHub
  with accounts linked to the app (it can link the accounts already connected
  for the existing Gmail and GitHub apps), and write back through the bridge's
  API. Webhook in `setup: { signingSecret: 'executor' }` mode: the bridge signs
  each POST with the shared secret.
- Optional: the bridge's HTTP API also served as an MCP server through the
  existing mcp-proxy, so agents can read and edit database rows as tools.

Why not Executor alone: it would have to poll every minute, open a socket from
workerd (untested for socket.io), re-download docs or store Yjs state in app
SQL, and reimplement the row codec inside the app; latency at least a minute.
Why not a NixOS service alone: it would need its own OAuth clients and token
refresh for Gmail, GitHub and Eventbrite, which Executor already does.

Executor note: self hosted Executor refuses app `fetch` to private addresses
unless `EXECUTOR_APPS_ALLOW_PRIVATE_FETCH=true`; the bridge API is on the host,
so either set that or route the bridge through traefik under a hostname that
resolves publicly but is firewalled to the host.

## 4. First slice: Events row confirmed

"When an Events row's Status becomes Confirmed, create an Eventbrite draft and a
Gmail announcement draft, and write the links back into the row."

### 4.1 Flow

1. A person sets Status to Confirmed.
2. The bridge sees the broadcast, decodes the Events database, diffs the row,
   and POSTs `{ eventId, databaseId, rowId, changed: { Status: { before: 'Planned', after: 'Confirmed' } }, editor, docTimestamp }`
   to the Executor webhook.
3. The webhook handler verifies the signature, matches rules, and for each
   match calls `ctx.workflows.start({ workflow: 'eventsConfirmed', input, key })`
   with `key = 'events.confirmed:' + rowId + ':' + confirmationNumber`, where
   `confirmationNumber` counts how many times this row has entered Confirmed
   (from the ledger). A duplicate delivery starts nothing.
4. Workflow steps (`step.do`, each with retries and the stable
   `idempotencyKey`):
   1. `read-row`: fetch the full row from the bridge (title, date, venue,
      speakers through the relation, description from the row page).
   2. `eventbrite-draft`: `POST /v3/organizations/{org}/events/` (events are
      created as drafts) plus ticket class; store the returned id in the ledger
      before returning. If the ledger already has an id for this key, update
      that event instead of creating a second one.
   3. `gmail-draft`: `users.drafts.create` with the announcement rendered from a
      template; same ledger check.
   4. `write-back`: PATCH the row: `Eventbrite` link, `Announcement draft`
      link, `Bot log` = "Drafts created <time>".
5. Failure in any step: the workflow ends failed, `Bot log` gets the error
   (best effort), the ledger keeps whatever ids were created, and re running
   the rule resumes from them.

### 4.2 Idempotency

- Ledger table in the automation app's SQL:
  `(rule_id, row_id, occurrence, step, external_id, url, status, updated_at)`,
  unique on `(rule_id, row_id, occurrence, step)`.
- Workflow start keys dedupe webhook redeliveries (Executor does not dedupe
  deliveries itself).
- Every external create first checks the ledger; creates are recorded in the
  same step that performs them.
- Re entry: Confirmed to Planned to Confirmed is a new occurrence by design;
  whether that should create new drafts or update the old ones is decision A4.

### 4.3 Loop prevention for write back

- Rules fire only on changes to their trigger columns; write back only touches
  output columns, which no rule watches (checked when rules are loaded).
- `by: 'human'` triggers ignore updates whose `editor` is the bot user.
- The bridge suppresses events for updates it just pushed itself (it knows the
  update bytes it sent).
- Edge detection compares with the last processed row snapshot, persisted in
  the bridge after the webhook is acknowledged, so a restart does not refire.

### 4.4 Later: two way sync with event platforms

Eventbrite webhooks (`event.updated`, `order.placed`) arrive through an
Executor webhook with a `register` callback (Eventbrite has a webhooks API).
The handler maps the event id to the row through the ledger and PATCHes mapped
columns through the bridge as the bot user. Conflict policy per field: AFFiNE
owns title, date, description; Eventbrite owns ticket counts and status. The
`by: 'human'` guard keeps platform driven writes from retriggering outbound
rules.

## 5. Rough sizes

| Piece                                                                                                | Size                          |
| ---------------------------------------------------------------------------------------------------- | ----------------------------- |
| bridge (socket client, Yjs persistence, row codec, diff, HTTP API)                                   | about 700 lines TS plus tests |
| bridge Nix module (systemd, sops token, state dir, traefik route)                                    | about 80 lines                |
| Executor automation app (webhook, rules DSL, ledger, workflows, Eventbrite and Gmail steps, UI list) | about 800 lines               |
| AFFiNE patch                                                                                         | none for the first slice      |

## 6. Risks

- The sync protocol is internal and versioned (`sync-025`/`sync-026` rooms,
  client version checks); a server upgrade can break the bridge. Pin the bridge
  to the server version and test it on every bump.
- The row codec duplicates blocksuite's storage format; a database block schema
  change (`version: 3` today) needs a codec update.
- Formula and rollup values are not available to the bridge; rules must use
  stored columns.
- Refresh token rotation: a lost rotation (crash between refresh and save)
  needs a manual re bootstrap; the grace period (`token.refreshGracePeriod` 30 s)
  helps.
- The bot uses a member seat (10 per workspace on the free self hosted plan).
- External side effects cannot be rolled back; the ledger and drafts (never
  publish automatically) keep mistakes cheap.

## 7. Decisions for the user

- A1: a bot member (recommended) or acting as an existing user.
- A2: bridge as its own repo plus NixOS service (recommended) or polling inside
  Executor only.
- A3: rules as code in the Executor app (recommended), plus trigger columns for
  manual "do it now" actions.
- A4: re entering Confirmed: update the existing drafts (recommended) or create
  new ones.
- A5: which Gmail account and which Eventbrite organization the drafts belong
  to, and whether the Eventbrite account is connected in Executor yet.
- A6: Executor private fetch: enable `EXECUTOR_APPS_ALLOW_PRIVATE_FETCH` or
  route the bridge under a hostname.
