# LOTRO Red Book

One standardized, central home for Lord of the Rings Online data. It's built the same way as Organizarr: a Fastify
server, a React and Tailwind web UI, and its own Postgres database, all running in Docker.

It has accounts, a login page, a welcome page, an admin page, a **Stable-masters** page and an **Importers** page that reads data straight from your game files.

## Game data

Data comes straight from a local LOTRO install. The readers in `tools/dat` only ever open the game's files to read;
they never change them.

**Importers page (easiest):** anyone with **Import stable-masters** opens **Importers**, picks **Import stable-masters from LOTRO
data file**, and chooses `client_gamelogic.dat` and `client_local_English.dat` from the LOTRO folder. The browser reads
them (read-only; nothing is uploaded but the result), runs a list of checks that the files match what the reader
understands, shows the counts and what changes against the current data, and imports only when you press **Import**.
Every record shows the date it was imported.

**Command line:** run

```sh
cd tools/dat
python extract_travel.py "C:/Program Files (x86)/StandingStoneGames/The Lord of the Rings Online"
```

It writes `server/seed/travel.json`: every stable-master, dock-master and other travel NPC, the place each stands, and
each destination with its cost. That file stays on your PC (git ignores it). When a server is started next to a newer
one, it loads it into the `travel_locations`, `travel_npcs` and `travel_routes` tables whenever the file has changed. The
**Stable-masters** page shows the data to anyone with **View stable-masters**.

## Export for Lua plugins

On **Stable-masters**, **Export** (needs **Export stable-masters**) lets you pick:
- the rows: the ones shown, or all of them
- the columns: the RB number is always included
- the format

You then choose where to save in the save dialog (Chrome and Edge; other browsers download the file). The export goes
in the Activity log.

The file is the Red Book's standard export, the same for every table, and loads in LOTRO's Lua 5.1. It comes in two
formats:

- **Compact** (the default): each row is one string, about 4 times smaller. Fields are split by `|`, and list items by
  `;` with their fields split by `,`. These characters, and `%`, are written as `%7C`, `%3B`, `%2C` and `%25` inside
  values. The file includes the decoder.
- **Readable:** each row is a normal Lua table, for checking by eye.

A plugin reads either format the same way:

```lua
-- import "You.YourPlugin.RedBook_StableMasters"   (or: local data = dofile("RedBook_StableMasters.lua"))
local sm = RedBook.StableMasters
local row = sm.get("RB000801")          -- a table: row.npcName, row.location, row.destinations[1].costCopper ...
for _, rb in ipairs(sm.order) do        -- every row, in the order the page listed them
  local r = sm.get(rb)
end
```

What's in the file:

```lua
local data = {
  ["format"] = "LOTRO Red Book export", ["formatVersion"] = 2, ["encoding"] = "packed",   -- or "table"
  ["table"] = "StableMasters", ["exportedAt"] = "2026-12-05T20:09:34Z", ["exportedBy"] = "sean",
  ["columns"] = { "rbId", "npcName", "location", "destinations" },
  ["types"] = { "s", "s", "s", "l" },           -- s text, n number, b boolean (1/0), l list of records
  ["sub"] = { ["destinations"] = { ["columns"] = { "rbId", "name", "costCopper" }, ["types"] = { "s", "s", "n" } } },
  ["count"] = 449,
  ["order"] = { "RB000779", "RB000780", ... },
  ["rows"] = {
    ["RB000801"] = "RB000801|Breglobor|Thorenhad|RB001512,Tham Lumren,1500;RB001513,Tham Lumren - Swift,2500",
  },
}
-- then data.decode / data.get, and: RedBook.StableMasters = data; return data
```

Rows are decoded only when `get` asks for them, so loading stays fast. Empty values are left out, since Lua tables can't
hold nil. The file is plain ASCII: accented letters are written as Lua byte escapes (`\195\173` for í), so they load the same
in any editor. The writer is `web/src/export.ts`; a new table's export reuses it.

## Red Book numbers

Every record gets its own number, starting with RB: RB000001, RB000002 and so on, from one counter shared by every
table (users, places, travel NPCs, routes). The database hands it out when a record is added, whoever adds it. A number
is never reused. Imports update records in place, so a stable-master keeps its number from one import to the next.
Search for an RB number on the Stable-masters page, or in the Activity log for that record's history. Activity log
entries have their own numbers instead, from the log's own counter: L and six digits (L000123).

## Activity log

**Activity log** lists everything anyone did, who did it and from which session, newest first:
- sign-ins, sign-outs, failed sign-ins and password changes
- users added, changed and deleted, and access requests
- imports and exports
- what each session looked at: the stable-masters, the user list, the Activity log and its entries (the same view
  from the same session is logged once a minute at most)
- every refused or failed request (no permission, a blocked change, bad input, a server error)

Every sign-in gets a **session ID** (`S-` and 8 characters), separate from the secret cookie. Each entry it makes
carries that ID, shown in its own Session column, and a sign-in also records the browser. Visitor IP addresses are
kept in the database for security but never shown in the log. Click a session ID, or type it in the search
box, to see everything that sign-in did, which tells apart several people using one account such as redbook. Your
own session ID shows under your name at the bottom of the menu.

**falcon's entries are private** (`users.private_log`): everything falcon does is logged as usual, but only falcon sees
those entries. Everyone else's log leaves them out, along with falcon's name in the Who list, and refuses to open them.

Open an entry to see each record it added, changed or removed, with the old and new values. Database triggers write the
record changes, so a change made any other way (an app update, or SQL typed straight into the database) shows up too.
The log can't be edited or deleted. Passwords never appear in it; a password change shows only as "(old) → (new)".

## Users and permissions

The first account (created on the first visit) gets every permission. Each action has its own permission, set per user
on **User Maintenance** (`server/src/permissions.ts`):

| Group | Permissions |
|---|---|
| Stable-masters | View, Export, Import |
| Users | See users, Add, Approve access requests, Rename, Reset passwords, Turn accounts off and on, Delete, Set permissions |
| Activity log | See data changes, See user changes, See sign-ins |

A section shows only to users with at least one of its permissions, and each button only to those allowed to use it.
Someone who can add users but not set permissions adds users with no permissions. You can't take away your own Set
permissions, or turn off or delete your own account. At least one active user always keeps Set permissions, so nobody
gets locked out.

To add a permission, add a line to `server/src/permissions.ts` with its group, and protect the route with
`{ preHandler: requirePermission('area.action') }`. To log what a route changes, wrap it in `logged(db, actor(req), ...)`.

### Protected accounts

Two accounts are protected: **falcon** (the owner) and **redbook**, and on a new install, the first account created.
A protected account always has every permission (redbook: all but two, see below), including ones added later (the server fills them in at each
start). Nobody can change its permissions, turn it off or delete it, and only the account itself can change its
username or password. User Maintenance shows a lock beside it. Only the database can mark or unmark one
(`users.protected`).

**redbook** is the shared demo account, created by migration `012` with the password `redbook` (the only password
under 8 characters, `users.password_exempt`). Many people can be signed in to it at once; each sign-in has its own
session ID in the Activity log. It's a demo account (`users.demo`): it has every permission except Delete users and
Reset passwords, and nobody can change its name or password, itself included, so one visitor can't lock the others
out. It can still add users, set permissions and turn other accounts off (but not falcon). To take its access away,
run `UPDATE users SET protected = false, demo = false, disabled = true WHERE username = 'redbook';` against the database.

### Access requests

People without an account can click **Request access** on the sign-in page. They choose a username and password and
say who they are. The account waits, unable to sign in, until someone with **Approve access requests** approves it on
User Maintenance (a badge on the menu shows how many are waiting). Approving with Set permissions lets you pick the
permissions; otherwise the person starts with View stable-masters. Declining deletes the request and frees the
username. The same card turns requests off, which hides the link and refuses new requests.

Passwords, including those in requests, are stored only as salted scrypt hashes. They are never returned by the API or
written to the Activity log. Spam protection: a hidden form field that bots fill in, at most 3 requests an hour from
one address, and at most 100 waiting at once. Behind a Cloudflare tunnel the visitor's address comes from the
`CF-Connecting-IP` header, so the sign-in limit and the Activity log see the real address rather than the tunnel's.

## Run it with Docker

```sh
cp .env.example .env        # then set POSTGRES_PASSWORD (openssl rand -hex 32)
docker compose up -d --build
```

Open http://localhost:7479. The first visit asks you to create the admin account; after that it's a normal login.

- `config/` and `postgres/` (next to `docker-compose.yml`, or under `APPDATA`) hold the app's data and the database.
- Behind https (a reverse proxy or Cloudflare Tunnel), set `COOKIE_SECURE=true`.
- `portainer-stack.yml` is the same stack for Portainer with Traefik labels. It uses the image that
  `.github/workflows/docker.yml` builds and pushes to `ghcr.io/<owner>/lotro-redbook` on every push to `main`.

## Develop on Windows (no Docker needed)

```sh
npm install
npm run build && npm start   # http://localhost:7479
```

With no `DATABASE_URL`, the server uses PGlite, an embedded Postgres, in `server/data/pglite`. Delete that folder to
start over. For live reload, run `npm run dev:server` and `npm run dev:web` in two terminals, then open
http://localhost:5174.

## Layout

| Path | What it is |
|---|---|
| `server/src/index.ts` | API: health check, account setup, sign-in, sign-out and password change, and serving the web UI |
| `server/src/db.ts` | Postgres or PGlite connection, plus the migration runner |
| `server/migrations/` | SQL files run once each, in order. A new data table needs an `rb_id` column and the `audit_row` trigger (see `006_...`) |
| `web/src/App.tsx` | Sign-in gate and the app shell (sidebar, theme toggle, sign out). Add new pages to `NAV` with the permissions that show them |
| `server/src/permissions.ts` | The list of permissions shown on the admin page |
| `server/src/audit.ts` | Activity log: `logged()` runs a change in one transaction, logged as one event |
| `web/src/pages/` | `Login.tsx`, `Welcome.tsx`, `UserMaintenance.tsx`, `Activity.tsx`, `Travel.tsx` and `Importers.tsx` |
| `web/src/lotro/` | Read-only LOTRO `.dat` reader that runs in the browser (`dat.ts`, `props.ts`, `travel.ts`) |
| `tools/dat/` | The same reader in Python, for the command line |

## API

| Method | Path | |
|---|---|---|
| GET | `/api/health` | `{ ok, version }` (open) |
| GET | `/api/auth/state` | `{ needsSetup, user, version, registration, pendingRequests }` (open) |
| POST | `/api/auth/register` | `{ username, password, note }`: asks for an account (open, while requests are on) |
| POST | `/api/auth/setup` | `{ username, password }`: creates the first account (only while there are none) |
| POST | `/api/auth/login` | `{ username, password }`: sets the `redbook_session` cookie (30 days) |
| POST | `/api/auth/logout` | |
| POST | `/api/auth/password` | `{ current, next }` |
| GET | `/api/users` | `{ users, requests, registration, permissions }` (any Users permission; requests with Approve) |
| POST | `/api/users` | `{ username, password, permissions }` (Add users; permissions only with Set permissions) |
| PATCH | `/api/users/:id` | any of `{ username, password, disabled, permissions }` (Rename, Reset passwords, Turn off, Set permissions) |
| DELETE | `/api/users/:id` | (Delete users) |
| POST | `/api/users/:id/approve` | `{ permissions? }`: activates a request (Approve access requests) |
| POST | `/api/users/:id/decline` | deletes a request (Approve access requests) |
| PUT | `/api/settings/registration` | `{ enabled }`: turns access requests on or off (Approve access requests) |
| GET | `/api/travel` | `{ source, locations, npcs, routes }` (View stable-masters) |
| POST | `/api/travel/export` | `{ rows, columns, file }`: records an export in the Activity log (Export stable-masters) |
| GET | `/api/logs` | `?kind=&who=&session=&q=&before=`: events, newest first, each with its `sessionId` (Activity log permissions) |
| GET | `/api/logs/:id/changes` | `?op=&offset=`: the records one event touched |
| POST | `/api/travel/import` | `{ locations, masters, routes, ... }`: checks it, then updates the travel data (Import stable-masters) |

Everything else under `/api/` needs a signed-in session.
