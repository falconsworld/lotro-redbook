import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fstatic from '@fastify/static';
import { migrate, openDb } from './db.js';
import { hashPassword, newToken, verifyPassword } from './passwords.js';
import { changeCounts, logged, SYSTEM, type Actor } from './audit.js';
import { ALL_PERMISSIONS, cleanPermissions, logPermissionFor, PERMISSIONS, type Permission } from './permissions.js';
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
// Protected accounts always hold every permission, including ones added since the last start; the demo account
// (redbook) gets all but DEMO_DENIED.
const DEMO_DENIED: Permission[] = ['users.delete', 'users.password'];
const DEMO_PERMISSIONS = ALL_PERMISSIONS.filter((p) => !DEMO_DENIED.includes(p));
await logged(db, SYSTEM, 'system.update', 'Gave protected accounts their permissions', async (q) => {
  await q('UPDATE users SET permissions = $1 WHERE protected AND NOT demo AND NOT (permissions @> $1 AND permissions <@ $1)', [ALL_PERMISSIONS]);
  await q('UPDATE users SET permissions = $1 WHERE protected AND demo AND NOT (permissions @> $1 AND permissions <@ $1)', [DEMO_PERMISSIONS]);
});
await importTravel(db, (m) => console.log(m));

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true });
await app.register(cookie);

interface User { id: number; username: string; permissions: Permission[]; sessionId?: string }
declare module 'fastify' { interface FastifyRequest { user?: User } }

const can = (req: FastifyRequest, perm: Permission) => !!req.user?.permissions.includes(perm);
const DENIED = { error: "You don't have permission to do that" };

/** Use as a route's preHandler: refuses the request unless the signed-in user has at least one of `perms`. */
const requirePermission = (...perms: Permission[]) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!perms.some((p) => can(req, p))) return reply.code(403).send(DENIED);
};

/**
 * The visitor's IP address. Through the Cloudflare tunnel, Cloudflare puts the real address in CF-Connecting-IP and
 * overwrites anything a visitor sends in it, so it can't be faked from outside. Without it (on the home network,
 * through Traefik) the address comes from the proxy headers as before.
 */
const clientIp = (req: FastifyRequest): string => {
  const cf = req.headers['cf-connecting-ip'];
  const v = (Array.isArray(cf) ? cf[0] : cf)?.trim();
  return v && /^[0-9a-fA-F:.]{3,45}$/.test(v) ? v : req.ip;
};

/** The signed-in user, as the activity log records them. */
const actor = (req: FastifyRequest): Actor =>
  ({ userId: req.user?.id ?? null, username: req.user?.username ?? 'anonymous', ip: clientIp(req), sessionId: req.user?.sessionId ?? null });

/** A session's public ID, e.g. S-7K3QF9MX: shown in the Activity log. The secret cookie token is separate. */
const SID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newSessionId = () => 'S-' + [...crypto.randomBytes(8)].map((b) => SID_CHARS[b % SID_CHARS.length]).join('');
const userAgent = (req: FastifyRequest) => String(req.headers['user-agent'] ?? '').slice(0, 300);

/**
 * Logs what a session looked at (a page of data, the user list, the Activity log). The same view from the same session
 * is logged at most once a minute, so reloading or typing in a search box doesn't flood the log.
 */
const recentViews = new Map<string, number>();
async function logView(req: FastifyRequest, action: string, summary: string, details: Record<string, unknown> = {}) {
  const key = `${req.user?.sessionId ?? clientIp(req)}|${action}|${JSON.stringify(details)}`;
  const now = Date.now();
  if ((recentViews.get(key) ?? 0) > now - 60_000) return;
  recentViews.set(key, now);
  if (recentViews.size > 5000) for (const [k, t] of recentViews) if (t < now - 60_000) recentViews.delete(k);
  await logged(db, actor(req), action, summary, async () => {}, details);
}

// ---- Auth -------------------------------------------------------------------
const OPEN = new Set(['/api/health', '/api/auth/state', '/api/auth/login', '/api/auth/setup', '/api/auth/register']);

/**
 * Every refused or failed API request is logged too (wrong permission, blocked change, bad input, server error), with
 * the session it came from. The same refusal from the same session or address is logged once a minute at most.
 * Failed sign-ins are logged by the sign-in route itself.
 */
app.addHook('onSend', async (req, reply, payload) => {
  if (reply.statusCode >= 400 && typeof payload === 'string') {
    try { (req as FastifyRequest & { errorText?: string }).errorText = String(JSON.parse(payload).error ?? '').slice(0, 200); } catch { /* not JSON */ }
  }
  return payload;
});
app.addHook('onResponse', async (req, reply) => {
  const url = req.url.split('?')[0];
  const status = reply.statusCode;
  if (!url.startsWith('/api/') || status < 400) return;
  if (url === '/api/auth/login' && (status === 401 || status === 403)) return; // logged by the route
  const why = (req as FastifyRequest & { errorText?: string }).errorText;
  const action = status >= 500 ? 'auth.error' : 'auth.refused';
  try {
    await logView(req, action, `${status >= 500 ? 'Failed' : 'Refused'}: ${req.method} ${url} (${status})${why ? `: ${why}` : ''}`,
      { method: req.method, url, status });
  } catch (err) { app.log.error(err); }
});

app.addHook('onRequest', async (req, reply) => {
  const url = req.url.split('?')[0];
  if (!url.startsWith('/api/')) return;
  const token = req.cookies[COOKIE];
  if (token) {
    const [u] = await db.query<User>(
      `SELECT u.id, u.username, u.permissions, s.session_id AS "sessionId", s.last_seen_at < now() - interval '1 minute' AS stale
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > now() AND NOT u.disabled AND u.status = 'active'`, [token]);
    if (u) {
      const { stale, ...user } = u as User & { stale: boolean };
      req.user = user;
      if (stale) await db.query('UPDATE sessions SET last_seen_at = now() WHERE token = $1', [token]);
    }
  }
  if (!req.user && !OPEN.has(url)) return reply.code(401).send({ error: 'Sign in first' });
});

const failures = new Map<string, { n: number; until: number }>();
/** Signs `userId` in: a new session with its own public ID `sessionId` (from newSessionId). */
async function startSession(req: FastifyRequest, reply: FastifyReply, userId: number, sessionId: string) {
  const token = newToken();
  await db.query(
    `INSERT INTO sessions (token, user_id, expires_at, session_id, ip, user_agent) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days', $3, $4, $5)`,
    [token, userId, sessionId, clientIp(req), userAgent(req)]);
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, maxAge: SESSION_DAYS * 86400 });
}
// The built-in redbook account doesn't count: a new install still asks for the owner's account first.
const userCount = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE NOT password_exempt'))[0].n;

app.get('/api/health', async () => ({ ok: true, version: VERSION }));
/** Whether people may ask for an account from the sign-in page. */
const registrationOpen = async () => {
  const [r] = await db.query<{ value: { enabled?: boolean } }>("SELECT value FROM app_settings WHERE key = 'registration'");
  return r?.value?.enabled !== false;
};
const pendingCount = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE status = 'pending'"))[0].n;

app.get('/api/auth/state', async (req) => ({
  needsSetup: (await userCount()) === 0, user: req.user ?? null, version: VERSION, registration: await registrationOpen(),
  // Shown as a badge on User Maintenance for those who can act on it.
  pendingRequests: req.user?.permissions.includes('users.approve') ? await pendingCount() : 0,
}));

// First start only: the database has no users, so the first visitor creates the admin account.
app.post<{ Body: { username: string; password: string } }>('/api/auth/setup', async (req, reply) => {
  if ((await userCount()) > 0) return reply.code(409).send({ error: 'An account already exists' });
  const { username, password } = req.body ?? ({} as any);
  if (!username?.trim() || !password || password.length < 8) return reply.code(400).send({ error: 'Pick a username and a password of at least 8 characters' });
  const name = username.trim();
  // The first account is the owner's, so it's protected like falcon's.
  const sessionId = newSessionId();
  const u = await logged(db, { userId: null, username: name, ip: clientIp(req), sessionId }, 'auth.setup', `Created the first account, "${name}", with every permission`, async (q) =>
    (await q<User>("INSERT INTO users (username, password_hash, permissions, last_login_at, protected, private_log) VALUES ($1, $2, $3, now(), true, lower($1) = 'falcon') RETURNING id, username, permissions",
      [name, hashPassword(password), ALL_PERMISSIONS]))[0]);
  await startSession(req, reply, u.id, sessionId);
  app.log.info(`Admin account "${u.username}" created`);
  return { user: { ...u, sessionId } };
});

app.post<{ Body: { username: string; password: string } }>('/api/auth/login', async (req, reply) => {
  const ip = clientIp(req);
  const f = failures.get(ip);
  if (f && f.n >= 10 && f.until > Date.now()) return reply.code(429).send({ error: 'Too many attempts; try again in 15 minutes' });
  const { username, password } = req.body ?? ({} as any);
  const typed = String(username ?? '').slice(0, 64);
  const [u] = await db.query<User & { password_hash: string; disabled: boolean; status: string }>(
    'SELECT id, username, permissions, password_hash, disabled, status FROM users WHERE lower(username) = lower($1)', [typed]);
  if (!u || !verifyPassword(password ?? '', u.password_hash)) {
    const cur = f && f.until > Date.now() ? f : { n: 0, until: 0 };
    failures.set(ip, { n: cur.n + 1, until: Date.now() + 15 * 60_000 });
    await logged(db, { userId: u?.id ?? null, username: u?.username ?? typed, ip }, 'auth.login_failed',
      u ? 'Failed sign-in: wrong password' : `Failed sign-in: no user called "${typed}"`, async () => {});
    app.log.warn(`Failed sign-in for "${typed}" from ${ip}`);
    return reply.code(401).send({ error: 'Wrong username or password' });
  }
  failures.delete(ip);
  const who = { userId: u.id, username: u.username, ip };
  if (u.status === 'pending') {
    await logged(db, who, 'auth.login_refused', 'Tried to sign in, but the access request is still waiting for approval', async () => {});
    return reply.code(403).send({ error: 'Your request for access is waiting for approval. Try again once an admin has approved it.' });
  }
  if (u.disabled) {
    await logged(db, who, 'auth.login_refused', 'Tried to sign in, but the account is turned off', async () => {});
    return reply.code(403).send({ error: 'This account is turned off; ask an admin' });
  }
  const sessionId = newSessionId();
  await startSession(req, reply, u.id, sessionId);
  await logged(db, { ...who, sessionId }, 'auth.login', `Signed in (session ${sessionId})`,
    (q) => q('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]), { userAgent: userAgent(req) });
  return { user: { id: u.id, username: u.username, permissions: u.permissions, sessionId } };
});

app.post('/api/auth/logout', async (req, reply) => {
  const token = req.cookies[COOKIE];
  if (token) await db.query('DELETE FROM sessions WHERE token = $1', [token]);
  if (req.user) await logged(db, actor(req), 'auth.logout', `Signed out (session ${req.user.sessionId})`, async () => {});
  reply.clearCookie(COOKIE, { path: '/' });
  return { ok: true };
});

/** Passwords need 8 characters, except on the one account marked password_exempt (redbook), which needs one. */
const minPassword = (exempt: boolean) => (exempt ? 1 : 8);

// Anyone signed in can change their own password; no permission needed.
app.post<{ Body: { current: string; next: string } }>('/api/auth/password', async (req, reply) => {
  const [u] = await db.query<{ password_hash: string; password_exempt: boolean; demo: boolean }>('SELECT password_hash, password_exempt, demo FROM users WHERE id = $1', [req.user!.id]);
  if (u.demo) return reply.code(403).send({ error: "The demo account's password can't be changed" });
  if (!verifyPassword(req.body?.current ?? '', u.password_hash)) return reply.code(400).send({ error: 'Current password is wrong' });
  if ((req.body?.next ?? '').length < minPassword(u.password_exempt)) return reply.code(400).send({ error: 'New password needs at least 8 characters' });
  await logged(db, actor(req), 'auth.password', 'Changed their own password', async (q) => {
    await q('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user!.id, hashPassword(req.body.next)]);
    await q('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [req.user!.id, req.cookies[COOKIE]]);
  });
  return { ok: true };
});

// ---- Users and permissions (Admin page) ---------------------------------------
// Each action has its own permission; seeing the list needs any one of them.
const USER_PERMS: Permission[] = ['users.view', 'users.add', 'users.approve', 'users.rename', 'users.password', 'users.disable', 'users.delete', 'users.permissions'];
const USER_COLUMNS = 'id, rb_id AS "rbId", username, permissions, disabled, protected, demo, created_at, last_login_at, status, request_note AS "requestNote", requested_at AS "requestedAt"';

/** Enabled accounts that can set permissions, other than `exceptId`: there must always be at least one. */
const otherAdmins = async (exceptId: number) => (await db.query<{ n: number }>(
  `SELECT count(*)::int AS n FROM users WHERE id <> $1 AND NOT disabled AND status = 'active' AND 'users.permissions' = ANY(permissions)`, [exceptId]))[0].n;
const usernameTaken = async (name: string) =>
  (await db.query('SELECT 1 FROM users WHERE lower(username) = lower($1)', [name])).length > 0;
const NO_LOCKOUT = 'At least one active user must be able to set permissions';

app.get('/api/users', { preHandler: requirePermission(...USER_PERMS) }, async (req) => (await logView(req, 'user.view', 'Viewed the user list'), {
  users: await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE status = 'active' ORDER BY lower(username)`),
  // Waiting requests, oldest first, for those who can approve them.
  requests: can(req, 'users.approve') ? await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE status = 'pending' ORDER BY requested_at`) : [],
  registration: await registrationOpen(),
  defaultPermissions: DEFAULT_MEMBER_PERMISSIONS,
  permissions: PERMISSIONS,
}));

app.post<{ Body: { username: string; password: string; permissions: string[] } }>('/api/users', { preHandler: requirePermission('users.add') }, async (req, reply) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!username || username.length > 64) return reply.code(400).send({ error: 'Pick a username (up to 64 characters)' });
  if (password.length < 8) return reply.code(400).send({ error: 'The password needs at least 8 characters' });
  if (await usernameTaken(username)) return reply.code(409).send({ error: `There's already a user called "${username}"` });
  // Only someone who can set permissions can hand them out.
  const permissions = can(req, 'users.permissions') ? cleanPermissions(req.body?.permissions) : [];
  const u = await logged(db, actor(req), 'user.add', `Added user "${username}"`, async (q) =>
    (await q(`INSERT INTO users (username, password_hash, permissions) VALUES ($1, $2, $3) RETURNING ${USER_COLUMNS}`,
      [username, hashPassword(password), permissions]))[0]);
  app.log.info(`${req.user!.username} added user "${username}"`);
  return u;
});

app.patch<{ Params: { id: string }; Body: { username?: string; permissions?: string[]; disabled?: boolean; password?: string } }>(
  '/api/users/:id', { preHandler: requirePermission('users.rename', 'users.password', 'users.disable', 'users.permissions') }, async (req, reply) => {
    const id = Number(req.params.id);
    const [target] = await db.query<{ id: number; username: string; permissions: string[]; disabled: boolean; protected: boolean; password_exempt: boolean; demo: boolean }>(
      'SELECT id, username, permissions, disabled, protected, password_exempt, demo FROM users WHERE id = $1', [id]);
    if (!target) return reply.code(404).send({ error: 'No such user' });
    const b = req.body ?? {};
    const self = id === req.user!.id;
    // The demo account can't be renamed or have its password changed, even by itself: everyone shares it.
    if (target.demo && (b.username !== undefined || b.password !== undefined))
      return reply.code(403).send({ error: `${target.username} is the shared demo account: its name and password can't be changed` });
    // A protected account keeps every permission, and only its owner can rename it or change its password.
    if (target.protected && (b.permissions !== undefined || b.disabled !== undefined || (!self && (b.username !== undefined || b.password !== undefined))))
      return reply.code(403).send({ error: `${target.username} is a protected account: nobody can change it` });
    // Each kind of change needs its own permission.
    if (b.username !== undefined && !can(req, 'users.rename')) return reply.code(403).send({ error: "You don't have permission to rename users" });
    if (b.password !== undefined && !can(req, 'users.password')) return reply.code(403).send({ error: "You don't have permission to reset passwords" });
    if (b.disabled !== undefined && !can(req, 'users.disable')) return reply.code(403).send({ error: "You don't have permission to turn accounts off or on" });
    if (b.permissions !== undefined && !can(req, 'users.permissions')) return reply.code(403).send({ error: "You don't have permission to set permissions" });

    const permissions = b.permissions !== undefined ? cleanPermissions(b.permissions) : undefined;
    const losesAdmin = (permissions && !permissions.includes('users.permissions')) || b.disabled === true;
    if (self && b.disabled === true) return reply.code(400).send({ error: "You can't turn off your own account" });
    if (self && losesAdmin) return reply.code(400).send({ error: "You can't take away your own Set permissions" });
    if (losesAdmin && target.permissions.includes('users.permissions') && !target.disabled && (await otherAdmins(id)) === 0)
      return reply.code(400).send({ error: NO_LOCKOUT });

    let username: string | undefined;
    if (b.username !== undefined) {
      username = String(b.username).trim();
      if (!username || username.length > 64) return reply.code(400).send({ error: 'Pick a username (up to 64 characters)' });
      if (username.toLowerCase() !== target.username.toLowerCase() && (await usernameTaken(username)))
        return reply.code(409).send({ error: `There's already a user called "${username}"` });
    }
    if (b.password !== undefined && String(b.password).length < minPassword(target.password_exempt)) return reply.code(400).send({ error: 'The password needs at least 8 characters' });

    const what = [username !== undefined && username !== target.username && `renamed to "${username}"`, b.password && 'new password',
      typeof b.disabled === 'boolean' && b.disabled !== target.disabled && (b.disabled ? 'turned off' : 'turned on'),
      permissions && 'permissions'].filter(Boolean).join(', ');
    const u = await logged(db, actor(req), 'user.update', `Changed user "${target.username}"${what ? `: ${what}` : ''}`, async (q) => {
      const [u] = await q(
        `UPDATE users SET
           username      = coalesce($2, username),
           permissions   = coalesce($3, permissions),
           disabled      = coalesce($4, disabled),
           password_hash = coalesce($5, password_hash)
         WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [id, username ?? null, permissions ?? null, typeof b.disabled === 'boolean' ? b.disabled : null, b.password ? hashPassword(String(b.password)) : null]);
      // A new password or a turned-off account signs that user out everywhere (but not you, if it's your own password).
      if (b.password || b.disabled) await q('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [id, req.cookies[COOKIE] ?? '']);
      return u;
    });
    app.log.info(`${req.user!.username} changed user "${target.username}"`);
    return u;
  });

app.delete<{ Params: { id: string } }>('/api/users/:id', { preHandler: requirePermission('users.delete') }, async (req, reply) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) return reply.code(400).send({ error: "You can't delete your own account" });
  const [target] = await db.query<{ username: string; permissions: string[]; disabled: boolean; protected: boolean }>('SELECT username, permissions, disabled, protected FROM users WHERE id = $1', [id]);
  if (!target) return reply.code(404).send({ error: 'No such user' });
  if (target.protected) return reply.code(403).send({ error: `${target.username} is a protected account and can't be deleted` });
  if (target.permissions.includes('users.permissions') && !target.disabled && (await otherAdmins(id)) === 0)
    return reply.code(400).send({ error: NO_LOCKOUT });
  await logged(db, actor(req), 'user.delete', `Deleted user "${target.username}"`, (q) => q('DELETE FROM users WHERE id = $1', [id]));
  app.log.info(`${req.user!.username} deleted user "${target.username}"`);
  return { ok: true };
});

// ---- Access requests (open: anyone can ask from the sign-in page) ---------------------------------------------------
// The account is created with status 'pending' and no permissions, and can't sign in until it's approved.
const DEFAULT_MEMBER_PERMISSIONS: Permission[] = ['stablemasters.view'];
const MAX_PENDING = 100;                       // the whole queue; protects the database from floods
const REQUESTS_PER_IP = 3;                     // per hour
const requestsByIp = new Map<string, number[]>();

app.post<{ Body: { username?: string; password?: string; note?: string; website?: string } }>('/api/auth/register', async (req, reply) => {
  if (!(await registrationOpen())) return reply.code(403).send({ error: "Access requests are turned off. Ask an admin for an account." });
  const ip = clientIp(req);
  const b = req.body ?? {};
  // A field people never see; bots fill it in. Pretend it worked.
  if (b.website) return { ok: true };
  const recent = (requestsByIp.get(ip) ?? []).filter((t) => t > Date.now() - 3600_000);
  if (recent.length >= REQUESTS_PER_IP) return reply.code(429).send({ error: 'Too many requests from your connection; try again in an hour.' });
  const username = String(b.username ?? '').trim();
  const password = String(b.password ?? '');
  const note = String(b.note ?? '').trim().slice(0, 500);
  if (!username || username.length > 64) return reply.code(400).send({ error: 'Pick a username (up to 64 characters)' });
  if (password.length < 8) return reply.code(400).send({ error: 'The password needs at least 8 characters' });
  if (!note) return reply.code(400).send({ error: 'Say who you are and why you want access, so an admin knows to approve you' });
  if (await usernameTaken(username)) return reply.code(409).send({ error: `The username "${username}" is taken; pick another` });
  if ((await pendingCount()) >= MAX_PENDING) return reply.code(503).send({ error: 'Too many requests are waiting already; try again later.' });
  requestsByIp.set(ip, [...recent, Date.now()]);
  await logged(db, { userId: null, username, ip }, 'user.request', `Requested access as "${username}"`, (q) =>
    q(`INSERT INTO users (username, password_hash, permissions, status, request_note, requested_at) VALUES ($1, $2, '{}', 'pending', $3, now())`,
      [username, hashPassword(password), note]));
  app.log.info(`Access requested by "${username}" from ${ip}`);
  return { ok: true };
});

// Approve a waiting request: the account becomes active. Someone who can also set permissions chooses them; anyone
// else approves with the starting permissions.
app.post<{ Params: { id: string }; Body: { permissions?: string[] } }>('/api/users/:id/approve', { preHandler: requirePermission('users.approve') }, async (req, reply) => {
  const id = Number(req.params.id);
  const [t] = await db.query<{ username: string; status: string }>('SELECT username, status FROM users WHERE id = $1', [id]);
  if (!t || t.status !== 'pending') return reply.code(404).send({ error: 'No such request (it may have been handled already)' });
  const permissions = can(req, 'users.permissions') && req.body?.permissions !== undefined ? cleanPermissions(req.body.permissions) : DEFAULT_MEMBER_PERMISSIONS;
  const u = await logged(db, actor(req), 'user.approve', `Approved the access request from "${t.username}"`, async (q) =>
    (await q(`UPDATE users SET status = 'active', permissions = $2 WHERE id = $1 AND status = 'pending' RETURNING ${USER_COLUMNS}`, [id, permissions]))[0]);
  if (!u) return reply.code(409).send({ error: 'That request was handled by someone else just now' });
  app.log.info(`${req.user!.username} approved "${t.username}"`);
  return u;
});

// Decline a waiting request: the account is deleted, freeing the username. The request stays in the Activity log.
app.post<{ Params: { id: string } }>('/api/users/:id/decline', { preHandler: requirePermission('users.approve') }, async (req, reply) => {
  const id = Number(req.params.id);
  const [t] = await db.query<{ username: string; status: string }>('SELECT username, status FROM users WHERE id = $1', [id]);
  if (!t || t.status !== 'pending') return reply.code(404).send({ error: 'No such request (it may have been handled already)' });
  await logged(db, actor(req), 'user.decline', `Declined the access request from "${t.username}"`, (q) =>
    q("DELETE FROM users WHERE id = $1 AND status = 'pending'", [id]));
  app.log.info(`${req.user!.username} declined "${t.username}"`);
  return { ok: true };
});

// Turn access requests on or off.
app.put<{ Body: { enabled?: boolean } }>('/api/settings/registration', { preHandler: requirePermission('users.approve') }, async (req) => {
  const enabled = req.body?.enabled === true;
  await logged(db, actor(req), 'user.settings', enabled ? 'Turned access requests on' : 'Turned access requests off', (q) =>
    q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('registration', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`, [JSON.stringify({ enabled })]), { enabled });
  return { enabled };
});

// ---- Travel: stable-masters and their routes ----------------------------------
app.get('/api/travel', { preHandler: requirePermission('stablemasters.view') }, async (req) => {
  await logView(req, 'data.view', 'Viewed the stable-masters');
  const [imp] = await db.query<{ imported_at: string; details: Record<string, unknown> }>(
    "SELECT imported_at, details FROM data_imports WHERE source = 'travel'");
  return {
    source: imp ? { importedAt: imp.imported_at, ...imp.details } : null,
    locations: await db.query('SELECT id, rb_id AS "rbId", name, swift, allow_paper_items AS "allowPaperItems", imported_at AS "importedAt" FROM travel_locations'),
    npcs: await db.query(
      `SELECT id, rb_id AS "rbId", name, title, kind, location_id AS "locationId", web_id AS "webId", must_be_discovered AS "mustBeDiscovered",
              imported_at AS "importedAt"
       FROM travel_npcs ORDER BY id`),
    routes: await db.query(
      `SELECT rb_id AS "rbId", web_id AS "webId", to_location_id AS "toId", name, cost_copper AS cost, min_level AS "minLevel",
              imported_at AS "importedAt"
       FROM travel_routes ORDER BY id`),
  };
});

// Stable-masters page: the browser builds the export file; this records it in the Activity log.
app.post<{ Body: { rows?: number; columns?: string[]; file?: string; encoding?: string } }>('/api/travel/export', { preHandler: requirePermission('stablemasters.export') }, async (req) => {
  const rows = Math.max(0, Number(req.body?.rows) || 0);
  const columns = (Array.isArray(req.body?.columns) ? req.body.columns : []).map(String).slice(0, 50);
  const file = String(req.body?.file ?? '').slice(0, 200);
  const encoding = req.body?.encoding === 'table' ? 'table' : 'packed';
  await logged(db, actor(req), 'data.export', `Exported ${rows.toLocaleString('en')} stable-masters to ${file || 'a Lua file'}`, async () => {}, { rows, columns, file, encoding });
  return { ok: true };
});

// Importers page: update the travel data from what the browser read from the game files.
app.post('/api/travel/import', { preHandler: requirePermission('stablemasters.import'), bodyLimit: 20 * 1024 * 1024 }, async (req, reply) => {
  const body = req.body as TravelData & { source?: string };
  const problems = validateTravel(body);
  if (problems.length) return reply.code(400).send({ error: `The data didn't pass the server's checks: ${problems.join('; ')}` });
  const files = String(body.source ?? '').slice(0, 200);
  const result = await logged(db, actor(req), 'data.import', `Imported stable-masters from the LOTRO data files${files ? ` (${files})` : ''}`,
    async (q, eventId) => {
      const details = await replaceTravel(q, body, { method: 'Importers page', importedBy: req.user!.username, files });
      return { details, changes: await changeCounts(q, eventId), eventId };
    }, { gameDataDate: body.gameDataDate, files });
  app.log.info(`${req.user!.username} imported travel data: ${JSON.stringify(result.changes)}`);
  return { ok: true, ...result };
});

// ---- Activity log ------------------------------------------------------------------------------------------------
// Each user sees the events their Activity log permissions cover: data changes, user changes and/or sign-ins.
const LOG_PERMS: Permission[] = ['logs.data', 'logs.users', 'logs.signins'];
/** A log entry's own number, L and six digits (L000123), from the log's counter. RB numbers are for records only. */
const LOG_NO = `'L' || lpad(e.id::text, 6, '0')`;
/**
 * SQL that hides entries made by a private account (falcon) from everyone but that account. They're still logged.
 * Entries are matched by user, or by name when there's no user yet (the first account's own creation).
 */
const visibleTo = (req: FastifyRequest) => `NOT EXISTS (SELECT 1 FROM users h WHERE h.private_log AND h.id <> ${Number(req.user!.id)}
  AND (e.user_id = h.id OR (e.user_id IS NULL AND lower(e.username) = lower(h.username))))`;
const EVENT_KIND = `(CASE WHEN e.action LIKE 'auth.%' THEN 'logs.signins' WHEN e.action LIKE 'user.%' THEN 'logs.users' ELSE 'logs.data' END)`;
const allowedLogs = (req: FastifyRequest) => LOG_PERMS.filter((p) => can(req, p));
const logs = { preHandler: requirePermission(...LOG_PERMS) };

app.get<{ Querystring: { kind?: string; who?: string; session?: string; q?: string; before?: string; limit?: string } }>('/api/logs', logs, async (req) => {
  const allowed = allowedLogs(req);
  if (!req.query.before) {
    const filters = Object.fromEntries(Object.entries({ kind: req.query.kind, who: req.query.who, session: req.query.session, q: req.query.q }).filter(([, v]) => v));
    await logView(req, 'auth.view_log', 'Viewed the Activity log', filters);
  }
  const kinds = req.query.kind ? allowed.filter((k) => k === req.query.kind) : allowed;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const params: unknown[] = [kinds];
  const where = [`${EVENT_KIND} = ANY($1)`, visibleTo(req)];
  if (req.query.who) { params.push(req.query.who); where.push(`e.username = $${params.length}`); }
  if (req.query.session) { params.push(String(req.query.session).toUpperCase()); where.push(`e.session_id = $${params.length}`); }
  if (req.query.before) { params.push(Number(req.query.before)); where.push(`e.id < $${params.length}`); }
  const text = String(req.query.q ?? '').trim();
  if (text) {
    // An RB number finds that log entry, or every entry that touched that record; other text searches the summary, user and record names.
    params.push(text);
    const p = `$${params.length}`;
    where.push(/^s-[a-z0-9]{8}$/i.test(text) ? `e.session_id = upper(${p})` : /^l\d+$/i.test(text) ? `e.id = substr(${p}, 2)::bigint` : /^rb\d+$/i.test(text)
      ? `EXISTS (SELECT 1 FROM audit_changes c WHERE c.event_id = e.id AND c.rb_id = upper(${p}))`
      : `(e.summary ILIKE '%' || ${p} || '%' OR e.username ILIKE '%' || ${p} || '%'
          OR EXISTS (SELECT 1 FROM audit_changes c WHERE c.event_id = e.id AND c.label ILIKE '%' || ${p} || '%'))`);
  }
  params.push(limit + 1);
  const rows = await db.query(
    `SELECT e.id, ${LOG_NO} AS "logNo", e.at, e.user_id AS "userId", e.username, e.action, e.summary, e.session_id AS "sessionId", e.details, ${EVENT_KIND} AS kind,
            coalesce(c.added, 0) AS added, coalesce(c.changed, 0) AS changed, coalesce(c.removed, 0) AS removed
     FROM audit_events e
     LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE op = 'added')::int AS added, count(*) FILTER (WHERE op = 'changed')::int AS changed,
                               count(*) FILTER (WHERE op = 'removed')::int AS removed FROM audit_changes WHERE event_id = e.id) c ON true
     WHERE ${where.join(' AND ')} ORDER BY e.id DESC LIMIT $${params.length}`, params);
  const people = await db.query<{ username: string }>(
    `SELECT DISTINCT e.username FROM audit_events e WHERE ${EVENT_KIND} = ANY($1) AND ${visibleTo(req)} ORDER BY e.username`, [allowed]);
  return { events: rows.slice(0, limit), more: rows.length > limit, kinds: allowed, people: people.map((p) => p.username) };
});

// The records one event added, changed or removed.
app.get<{ Params: { id: string }; Querystring: { offset?: string; op?: string } }>('/api/logs/:id/changes', logs, async (req, reply) => {
  const [e] = await db.query<{ action: string; log_no: string }>(`SELECT e.action, ${LOG_NO} AS log_no FROM audit_events e WHERE e.id = $1 AND ${visibleTo(req)}`, [Number(req.params.id)]);
  if (!e) return reply.code(404).send({ error: 'No such event' });
  if (!can(req, logPermissionFor(e.action))) return reply.code(403).send(DENIED);
  await logView(req, 'auth.view_log', `Opened log entry ${e.log_no}`, { entry: e.log_no });
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const op = ['added', 'changed', 'removed'].includes(String(req.query.op)) ? String(req.query.op) : null;
  const changes = await db.query(
    `SELECT id, table_name AS "table", rb_id AS "rbId", label, op, before, after FROM audit_changes
     WHERE event_id = $1 AND ($2::text IS NULL OR op = $2) ORDER BY id LIMIT 201 OFFSET $3`, [Number(req.params.id), op, offset]);
  return { changes: changes.slice(0, 200), more: changes.length > 200 };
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
