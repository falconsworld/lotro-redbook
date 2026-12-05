import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logged, SYSTEM } from './audit.js';
import type { Db, Query } from './db.js';

const seedDir = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed');

export interface TravelData {
  extractedAt?: string;
  gameDataDate?: string;
  locations: { id: number; name: string | null; swift?: boolean; allowPaperItems?: boolean }[];
  masters: { id: number; name: string | null; title: string | null; kind: string; locationId: number | null; webId: number; mustBeDiscovered?: boolean }[];
  routes: { webId: number; fromId: number | null; toId: number | null; routeId: number; name: string | null; cost: number | null; minLevel: number | null }[];
}

const isId = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0;
const isIdOrNull = (v: unknown) => v === null || isId(v);
const isText = (v: unknown) => v === null || (typeof v === 'string' && v.length <= 500);
const isCount = (v: unknown) => v === null || (Number.isSafeInteger(v) && (v as number) >= 0);

/** Checks uploaded travel data before it replaces the tables. Returns a list of problems (empty = fine). */
export function validateTravel(d: any): string[] {
  const problems: string[] = [];
  if (!d || !Array.isArray(d.locations) || !Array.isArray(d.masters) || !Array.isArray(d.routes)) return ['Expected locations, masters and routes lists'];
  if (d.masters.length < 1) problems.push('No stable-masters in the data');
  const locIds = new Set<number>();
  d.locations.forEach((l: any, i: number) => {
    if (!isId(l?.id) || !isText(l?.name)) problems.push(`Place ${i} is malformed`);
    else locIds.add(l.id);
  });
  const kinds = new Set(['stable-master', 'dock-master', 'other']);
  const npcIds = new Set<number>();
  d.masters.forEach((m: any, i: number) => {
    if (!isId(m?.id) || !isId(m?.webId) || !isText(m?.name) || !isText(m?.title) || !kinds.has(m?.kind) || !isIdOrNull(m?.locationId)) problems.push(`NPC ${i} is malformed`);
    else if (npcIds.has(m.id)) problems.push(`NPC ${m.id} appears twice`);
    else if (m.locationId !== null && !locIds.has(m.locationId)) problems.push(`NPC ${m.id} points to an unknown place`);
    npcIds.add(m?.id);
  });
  d.routes.forEach((r: any, i: number) => {
    if (!isId(r?.webId) || !isId(r?.routeId) || !isIdOrNull(r?.fromId) || !isIdOrNull(r?.toId) || !isText(r?.name) || !isCount(r?.cost) || !isCount(r?.minLevel)) problems.push(`Route ${i} is malformed`);
    else if ((r.toId !== null && !locIds.has(r.toId)) || (r.fromId !== null && !locIds.has(r.fromId))) problems.push(`Route ${i} points to an unknown place`);
  });
  return problems.slice(0, 20);
}

/**
 * Makes the travel tables match `data`, inside the caller's transaction. Records are matched on the game's own ids
 * (routes on web + route), so a record that is still in the game keeps its Red Book number; new ones are added and
 * ones the game no longer has are removed. Every record in `data` gets the import time. Each add, change and removal
 * goes into the activity log through the tables' triggers.
 */
export async function replaceTravel(q: Query, data: TravelData, details: Record<string, unknown>): Promise<Record<string, unknown>> {
  const all = { ...details, extractedAt: data.extractedAt, gameDataDate: data.gameDataDate, npcs: data.masters.length, locations: data.locations.length, routes: data.routes.length };
  const L = JSON.stringify(data.locations), N = JSON.stringify(data.masters), R = JSON.stringify(data.routes);
  // Rows are read straight out of the JSON (works the same in Postgres and PGlite). Existing records are updated first
  // and only new ones inserted, so a Red Book number is only drawn for a record that is really new.
  const locX = `jsonb_to_recordset($1::jsonb) AS x(id bigint, name text, swift boolean, "allowPaperItems" boolean)`;
  await q(`UPDATE travel_locations t SET name = coalesce(x.name, '(unnamed)'), swift = coalesce(x.swift, false),
      allow_paper_items = coalesce(x."allowPaperItems", false), imported_at = now()
    FROM ${locX} WHERE x.id = t.id`, [L]);
  await q(`INSERT INTO travel_locations (id, name, swift, allow_paper_items, imported_at)
    SELECT id, coalesce(name, '(unnamed)'), coalesce(swift, false), coalesce("allowPaperItems", false), now()
    FROM ${locX} WHERE NOT EXISTS (SELECT 1 FROM travel_locations t WHERE t.id = x.id) ORDER BY name, id`, [L]);

  const npcX = `jsonb_to_recordset($1::jsonb) AS x(id bigint, name text, title text, kind text, "locationId" bigint, "webId" bigint, "mustBeDiscovered" boolean)`;
  await q(`UPDATE travel_npcs t SET name = x.name, title = x.title, kind = x.kind, location_id = x."locationId", web_id = x."webId",
      must_be_discovered = coalesce(x."mustBeDiscovered", false), imported_at = now()
    FROM ${npcX} WHERE x.id = t.id`, [N]);
  await q(`INSERT INTO travel_npcs (id, name, title, kind, location_id, web_id, must_be_discovered, imported_at)
    SELECT id, name, title, kind, "locationId", "webId", coalesce("mustBeDiscovered", false), now()
    FROM ${npcX} WHERE NOT EXISTS (SELECT 1 FROM travel_npcs t WHERE t.id = x.id) ORDER BY name, id`, [N]);

  const routeX = `jsonb_to_recordset($1::jsonb) AS x("webId" bigint, "fromId" bigint, "toId" bigint, "routeId" bigint, name text, cost integer, "minLevel" integer)`;
  await q(`UPDATE travel_routes t SET from_location_id = x."fromId", to_location_id = x."toId", name = x.name, cost_copper = x.cost,
      min_level = x."minLevel", imported_at = now()
    FROM ${routeX} WHERE x."webId" = t.web_id AND x."routeId" = t.route_id`, [R]);
  await q(`INSERT INTO travel_routes (web_id, from_location_id, to_location_id, route_id, name, cost_copper, min_level, imported_at)
    SELECT "webId", "fromId", "toId", "routeId", name, cost, "minLevel", now()
    FROM ${routeX} WHERE NOT EXISTS (SELECT 1 FROM travel_routes t WHERE t.web_id = x."webId" AND t.route_id = x."routeId") ORDER BY "webId", "routeId"`, [R]);

  await q(`DELETE FROM travel_routes t WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS x("webId" bigint, "routeId" bigint) WHERE x."webId" = t.web_id AND x."routeId" = t.route_id)`, [R]);
  await q(`DELETE FROM travel_npcs t WHERE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS x(id bigint) WHERE x.id = t.id)`, [N]);
  await q(`DELETE FROM travel_locations t WHERE NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS x(id bigint) WHERE x.id = t.id)`, [L]);
  await q(`INSERT INTO data_imports (source, checksum, imported_at, details) VALUES ('travel', '-', now(), $1::jsonb)
    ON CONFLICT (source) DO UPDATE SET checksum = EXCLUDED.checksum, imported_at = EXCLUDED.imported_at, details = EXCLUDED.details`,
    [JSON.stringify(all)]);
  return all;
}

/**
 * Loads the bundled server/seed/travel.json when it differs from the last bundled file loaded. The bundled file's
 * checksum is kept apart from the live data ('travel-seed'), so a restart never overwrites an import made on the
 * Importers page; only a newer bundled file does.
 */
export async function importTravel(db: Db, log: (msg: string) => void): Promise<void> {
  const file = path.join(seedDir(), 'travel.json');
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file);
  const checksum = crypto.createHash('sha256').update(raw).digest('hex');
  const [last] = await db.query<{ checksum: string }>("SELECT checksum FROM data_imports WHERE source = 'travel-seed'");
  if (last?.checksum === checksum) return;
  const data = JSON.parse(raw.toString('utf8'));
  const problems = validateTravel(data);
  if (problems.length) { log(`Bundled travel data not loaded: ${problems.join('; ')}`); return; }
  const d = await logged(db, SYSTEM, 'data.import', 'Loaded stable-masters from the bundled data file', async (q) => {
    const d = await replaceTravel(q, data, { method: 'bundled file' });
    await q(
      `INSERT INTO data_imports (source, checksum, imported_at) VALUES ('travel-seed', $1, now())
       ON CONFLICT (source) DO UPDATE SET checksum = EXCLUDED.checksum, imported_at = EXCLUDED.imported_at`, [checksum]);
    return d;
  }, { method: 'bundled file', gameDataDate: data.gameDataDate });
  log(`Loaded travel data: ${d.npcs} NPCs, ${d.locations} locations, ${d.routes} routes (game data of ${d.gameDataDate})`);
}
