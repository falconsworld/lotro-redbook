import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fstatic from '@fastify/static';
import { migrate, openDb } from './db.js';
import { hashPassword, newToken, verifyPassword } from './passwords.js';
import { ALL_PERMISSIONS, cleanPermissions, PERMISSIONS, type Permission } from './permissions.js';
import { importTravel, replaceTravel, validateTravel, type TravelData } from './seed.js';

/** The app's version, from server/package.json (next to dist/ in the image and in the repo). */
const VERSION: string = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? 'dev'; } catch { return 'dev'; }
})();

const PORT = Number(process.env.PORT ?? 7479);
const COOKIE = 'redbook_session';
const SESSION_DAYS = 30;
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';

const db = await openDb();
await migrate(db);
await db.query('DELETE FROM sessions WHERE expires_at < now()');
await importTravel(db, (m) => console.log(m));

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true });
await app.register(cookie);

interface User { id: number; username: string; permissions: Permission[] }
declare module 'fastify' { interface FastifyRequest { user?: User } }

/** Use as a route's preHandler: refuses the request unless the signed-in user has `perm`. */
const requirePermission = (perm: Permission) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.user?.permissions.includes(perm)) return reply.code(403).send({ error: "You don't have permission to do that" });
};

// ---- Auth -------------------------------------------------------------------
const OPEN = new Set(['/api/health', '/api/auth/state', '/api/auth/login', '/api/auth/setup']);

app.addHook('onRequest', async (req, reply) => {
  const url = req.url.split('?')[0];
  if (!url.startsWith('/api/')) return;
  const token = req.cookies[COOKIE];
  if (token) {
    const [u] = await db.query<User>(
      `SELECT u.id, u.username, u.permissions FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > now() AND NOT u.disabled`, [token]);
    if (u) req.user = u;
  }
  if (!req.user && !OPEN.has(url)) return reply.code(401).send({ error: 'Sign in first' });
});

const failures = new Map<string, { n: number; until: number }>();
async function startSession(reply: FastifyReply, userId: number) {
  const token = newToken();
  await db.query(`INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`, [token, userId]);
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, maxAge: SESSION_DAYS * 86400 });
}
const userCount = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users'))[0].n;

app.get('/api/health', async () => ({ ok: true, version: VERSION }));
app.get('/api/auth/state', async (req) => ({ needsSetup: (await userCount()) === 0, user: req.user ?? null, version: VERSION }));

// First start only: the database has no users, so the first visitor creates the admin account.
app.post<{ Body: { username: string; password: string } }>('/api/auth/setup', async (req, reply) => {
  if ((await userCount()) > 0) return reply.code(409).send({ error: 'An account already exists' });
  const { username, password } = req.body ?? ({} as any);
  if (!username?.trim() || !password || password.length < 8) return reply.code(400).send({ error: 'Pick a username and a password of at least 8 characters' });
  const [u] = await db.query<User>(
    'INSERT INTO users (username, password_hash, permissions, last_login_at) VALUES ($1, $2, $3, now()) RETURNING id, username, permissions',
    [username.trim(), hashPassword(password), ALL_PERMISSIONS]);
  await startSession(reply, u.id);
  app.log.info(`Admin account "${u.username}" created`);
  return { user: u };
});

app.post<{ Body: { username: string; password: string } }>('/api/auth/login', async (req, reply) => {
  const f = failures.get(req.ip);
  if (f && f.n >= 10 && f.until > Date.now()) return reply.code(429).send({ error: 'Too many attempts; try again in 15 minutes' });
  const { username, password } = req.body ?? ({} as any);
  const [u] = await db.query<User & { password_hash: string; disabled: boolean }>(
    'SELECT id, username, permissions, password_hash, disabled FROM users WHERE lower(username) = lower($1)', [username ?? '']);
  if (!u || !verifyPassword(password ?? '', u.password_hash)) {
    const cur = f && f.until > Date.now() ? f : { n: 0, until: 0 };
    failures.set(req.ip, { n: cur.n + 1, until: Date.now() + 15 * 60_000 });
    app.log.warn(`Failed sign-in for "${String(username ?? '').slice(0, 64)}" from ${req.ip}`);
    return reply.code(401).send({ error: 'Wrong username or password' });
  }
  failures.delete(req.ip);
  if (u.disabled) return reply.code(403).send({ error: 'This account is turned off; ask an admin' });
  await startSession(reply, u.id);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  return { user: { id: u.id, username: u.username, permissions: u.permissions } };
});

app.post('/api/auth/logout', async (req, reply) => {
  const token = req.cookies[COOKIE];
  if (token) await db.query('DELETE FROM sessions WHERE token = $1', [token]);
  reply.clearCookie(COOKIE, { path: '/' });
  return { ok: true };
});

app.post<{ Body: { current: string; next: string } }>('/api/auth/password', async (req, reply) => {
  const [u] = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
  if (!verifyPassword(req.body?.current ?? '', u.password_hash)) return reply.code(400).send({ error: 'Current password is wrong' });
  if ((req.body?.next ?? '').length < 8) return reply.code(400).send({ error: 'New password needs at least 8 characters' });
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user!.id, hashPassword(req.body.next)]);
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [req.user!.id, req.cookies[COOKIE]]);
  return { ok: true };
});

// ---- Users and permissions (admin page; needs users.manage) -------------------
const manage = { preHandler: requirePermission('users.manage') };
const USER_COLUMNS = 'id, username, permissions, disabled, created_at, last_login_at';

/** Enabled accounts that can manage users, other than `exceptId`: there must always be at least one. */
const otherAdmins = async (exceptId: number) => (await db.query<{ n: number }>(
  `SELECT count(*)::int AS n FROM users WHERE id <> $1 AND NOT disabled AND 'users.manage' = ANY(permissions)`, [exceptId]))[0].n;
const usernameTaken = async (name: string) =>
  (await db.query('SELECT 1 FROM users WHERE lower(username) = lower($1)', [name])).length > 0;

app.get('/api/users', manage, async () => ({
  users: await db.query(`SELECT ${USER_COLUMNS} FROM users ORDER BY lower(username)`),
  permissions: PERMISSIONS,
}));

app.post<{ Body: { username: string; password: string; permissions: string[] } }>('/api/users', manage, async (req, reply) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!username || username.length > 64) return reply.code(400).send({ error: 'Pick a username (up to 64 characters)' });
  if (password.length < 8) return reply.code(400).send({ error: 'The password needs at least 8 characters' });
  if (await usernameTaken(username)) return reply.code(409).send({ error: `There's already a user called "${username}"` });
  const [u] = await db.query(
    `INSERT INTO users (username, password_hash, permissions) VALUES ($1, $2, $3) RETURNING ${USER_COLUMNS}`,
    [username, hashPassword(password), cleanPermissions(req.body?.permissions)]);
  app.log.info(`${req.user!.username} added user "${username}"`);
  return u;
});

app.patch<{ Params: { id: string }; Body: { username?: string; permissions?: string[]; disabled?: boolean; password?: string } }>(
  '/api/users/:id', manage, async (req, reply) => {
    const id = Number(req.params.id);
    const [target] = await db.query<{ id: number; username: string; permissions: string[]; disabled: boolean }>(
      'SELECT id, username, permissions, disabled FROM users WHERE id = $1', [id]);
    if (!target) return reply.code(404).send({ error: 'No such user' });
    const b = req.body ?? {};
    const self = id === req.user!.id;
    const permissions = b.permissions !== undefined ? cleanPermissions(b.permissions) : undefined;
    const losesAdmin = (permissions && !permissions.includes('users.manage')) || b.disabled === true;
    if (self && losesAdmin) return reply.code(400).send({ error: "You can't take away your own admin access or turn off your own account" });
    if (losesAdmin && target.permissions.includes('users.manage') && !target.disabled && (await otherAdmins(id)) === 0)
      return reply.code(400).send({ error: 'At least one active user must be able to manage users' });

    let username: string | undefined;
    if (b.username !== undefined) {
      username = String(b.username).trim();
      if (!username || username.length > 64) return reply.code(400).send({ error: 'Pick a username (up to 64 characters)' });
      if (username.toLowerCase() !== target.username.toLowerCase() && (await usernameTaken(username)))
        return reply.code(409).send({ error: `There's already a user called "${username}"` });
    }
    if (b.password !== undefined && String(b.password).length < 8) return reply.code(400).send({ error: 'The password needs at least 8 characters' });

    const [u] = await db.query(
      `UPDATE users SET
         username      = coalesce($2, username),
         permissions   = coalesce($3, permissions),
         disabled      = coalesce($4, disabled),
         password_hash = coalesce($5, password_hash)
       WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [id, username ?? null, permissions ?? null, typeof b.disabled === 'boolean' ? b.disabled : null, b.password ? hashPassword(String(b.password)) : null]);
    // A new password or a turned-off account signs that user out everywhere (but not you, if it's your own password).
    if (b.password || b.disabled) await db.query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [id, req.cookies[COOKIE] ?? '']);
    app.log.info(`${req.user!.username} changed user "${target.username}"`);
    return u;
  });

app.delete<{ Params: { id: string } }>('/api/users/:id', manage, async (req, reply) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) return reply.code(400).send({ error: "You can't delete your own account" });
  const [target] = await db.query<{ username: string; permissions: string[]; disabled: boolean }>('SELECT username, permissions, disabled FROM users WHERE id = $1', [id]);
  if (!target) return reply.code(404).send({ error: 'No such user' });
  if (target.permissions.includes('users.manage') && !target.disabled && (await otherAdmins(id)) === 0)
    return reply.code(400).send({ error: 'At least one active user must be able to manage users' });
  await db.query('DELETE FROM users WHERE id = $1', [id]);
  app.log.info(`${req.user!.username} deleted user "${target.username}"`);
  return { ok: true };
});

// ---- Travel: stable-masters and their routes (needs data.view) ----------------
app.get('/api/travel', { preHandler: requirePermission('data.view') }, async () => {
  const [imp] = await db.query<{ imported_at: string; details: Record<string, unknown> }>(
    "SELECT imported_at, details FROM data_imports WHERE source = 'travel'");
  return {
    source: imp ? { importedAt: imp.imported_at, ...imp.details } : null,
    locations: await db.query('SELECT id, name, swift, allow_paper_items AS "allowPaperItems", imported_at AS "importedAt" FROM travel_locations'),
    npcs: await db.query(
      `SELECT id, name, title, kind, location_id AS "locationId", web_id AS "webId", must_be_discovered AS "mustBeDiscovered",
              imported_at AS "importedAt"
       FROM travel_npcs ORDER BY id`),
    routes: await db.query(
      `SELECT web_id AS "webId", to_location_id AS "toId", name, cost_copper AS cost, min_level AS "minLevel",
              imported_at AS "importedAt"
       FROM travel_routes ORDER BY id`),
  };
});

// Importers page: replace the travel data with what the browser read from the game files (needs data.import).
app.post('/api/travel/import', { preHandler: requirePermission('data.import'), bodyLimit: 20 * 1024 * 1024 }, async (req, reply) => {
  const body = req.body as TravelData & { source?: string };
  const problems = validateTravel(body);
  if (problems.length) return reply.code(400).send({ error: `The data didn't pass the server's checks: ${problems.join('; ')}` });
  const details = await replaceTravel(db, body, { method: 'Importers page', importedBy: req.user!.username, files: String(body.source ?? '').slice(0, 200) });
  app.log.info(`${req.user!.username} imported travel data: ${details.npcs} NPCs, ${details.routes} routes`);
  return { ok: true, details };
});

// ---- Web UI -----------------------------------------------------------------
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(process.env.WEB_DIR ?? path.join(here, '..', '..', 'web', 'dist'));
if (fs.existsSync(path.join(webDir, 'index.html'))) {
  await app.register(fstatic, {
    root: webDir,
    cacheControl: false,
    // Hashed assets never change; index.html must always be re-checked so updates show up.
    setHeaders: (res, file) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
    return reply.sendFile('index.html');
  });
} else {
  app.log.warn(`No web build at ${webDir}; API only (run the Vite dev server for the UI).`);
}

await app.listen({ port: PORT, host: '0.0.0.0' });
app.log.info(`LOTRO Red Book ${VERSION} started on port ${PORT}`);
