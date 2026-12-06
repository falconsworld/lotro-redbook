import type { Db, Query } from './db.js';

/** Who did something: a signed-in user, or the system (userId null). */
/** sessionId is the sign-in session the action came from (S-XXXXXXXX), so people sharing one account can be told apart. */
export interface Actor { userId: number | null; username: string; ip?: string | null; sessionId?: string | null }
export const SYSTEM: Actor = { userId: null, username: 'system' };

/**
 * Writes one activity-log event inside the transaction `q` belongs to, and makes it the event the database triggers
 * attach every record change to until the transaction ends. Returns the event's id.
 */
export async function logEvent(q: Query, who: Actor, action: string, summary: string, details: Record<string, unknown> = {}): Promise<number> {
  const [e] = await q<{ id: number }>(
    'INSERT INTO audit_events (user_id, username, action, summary, ip, details, session_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [who.userId, who.username, action, summary.slice(0, 500), who.ip ?? null, JSON.stringify(details), who.sessionId ?? null]);
  await q("SELECT set_config('redbook.event', $1, true)", [String(e.id)]);
  return Number(e.id);
}

/** Runs `fn` in one transaction, logged as one event: every record it adds, changes or removes is listed under it. */
export function logged<T>(db: Db, who: Actor, action: string, summary: string, fn: (q: Query, eventId: number) => Promise<T>,
  details: Record<string, unknown> = {}): Promise<T> {
  return db.tx(async (q) => fn(q, await logEvent(q, who, action, summary, details)));
}

/** How many records an event added, changed and removed. */
export async function changeCounts(q: Query, eventId: number): Promise<{ added: number; changed: number; removed: number }> {
  const rows = await q<{ op: string; n: number }>('SELECT op, count(*)::int AS n FROM audit_changes WHERE event_id = $1 GROUP BY op', [eventId]);
  const get = (op: string) => rows.find((r) => r.op === op)?.n ?? 0;
  return { added: get('added'), changed: get('changed'), removed: get('removed') };
}
