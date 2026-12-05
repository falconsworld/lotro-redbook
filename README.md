# LOTRO Red Book

One standardized, central home for Lord of the Rings Online data. It's built the same way as Organizarr: a Fastify
server, a React and Tailwind web UI, and its own Postgres database, all running in Docker.

It has accounts, a login page, a welcome page, an admin page, a **Stable-masters** page and an **Importers** page that reads data straight from your game files.

## Game data

Data comes straight from a local LOTRO install. The readers in `tools/dat` only ever open the game's files to read;
they never change them.

**Importers page (easiest):** anyone with **Import data** opens **Importers**, picks **Import stable-masters from LOTRO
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
**Stable-masters** page shows the data to anyone with **View data**.

## Users and permissions

The first account (created on the first visit) gets every permission. Anyone with **Manage users** sees **Admin** in
the sidebar, where they can:

- add users with a username, password and permissions
- tick permissions on and off in the table (it saves straight away)
- rename a user, set a new password (which signs them out everywhere), turn an account off or on, or delete it

You can't remove your own admin access, turn off your own account or delete it, and at least one active user must always
be able to manage users, so nobody gets locked out.

The permissions are listed in `server/src/permissions.ts`: **View data**, **Add and edit data**, **Import data** and
**Manage users**.
Add a line there for a new one and it appears on the admin page. Protect a route with
`{ preHandler: requirePermission('data.edit') }`.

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
| `server/migrations/` | SQL files run once each, in order. Add `002_....sql` for the first LOTRO tables |
| `web/src/App.tsx` | Sign-in gate and the app shell (sidebar, theme toggle, sign out). Add new pages to `NAV` |
| `server/src/permissions.ts` | The list of permissions shown on the admin page |
| `web/src/pages/` | `Login.tsx`, `Welcome.tsx`, `Admin.tsx`, `Travel.tsx` and `Importers.tsx` |
| `web/src/lotro/` | Read-only LOTRO `.dat` reader that runs in the browser (`dat.ts`, `props.ts`, `travel.ts`) |
| `tools/dat/` | The same reader in Python, for the command line |

## API

| Method | Path | |
|---|---|---|
| GET | `/api/health` | `{ ok, version }` (open) |
| GET | `/api/auth/state` | `{ needsSetup, user, version }` (open) |
| POST | `/api/auth/setup` | `{ username, password }`: creates the first account (only while there are none) |
| POST | `/api/auth/login` | `{ username, password }`: sets the `redbook_session` cookie (30 days) |
| POST | `/api/auth/logout` | |
| POST | `/api/auth/password` | `{ current, next }` |
| GET | `/api/users` | `{ users, permissions }` (Manage users) |
| POST | `/api/users` | `{ username, password, permissions }` (Manage users) |
| PATCH | `/api/users/:id` | any of `{ username, password, permissions, disabled }` (Manage users) |
| DELETE | `/api/users/:id` | (Manage users) |
| GET | `/api/travel` | `{ source, locations, npcs, routes }` (View data) |
| POST | `/api/travel/import` | `{ locations, masters, routes, ... }`: checks it, then replaces the travel data (Import data) |

Everything else under `/api/` needs a signed-in session.
