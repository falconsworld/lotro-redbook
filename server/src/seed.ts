import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db.js';

const seedDir = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed');

/**
 * Loads server/seed/travel.json into the travel tables when the file differs from the last one loaded.
 * The tables are replaced as a whole, in one transaction, so they always match one extraction.
 */
export async function importTravel(db: Db, log: (msg: string) => void): Promise<void> {
  const file = path.join(seedDir(), 'travel.json');
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file);
  const checksum = crypto.createHash('sha256').update(raw).digest('hex');
  const [last] = await db.query<{ checksum: string }>("SELECT checksum FROM data_imports WHERE source = 'travel'");
  if (last?.checksum === checksum) return;

  const data = JSON.parse(raw.toString('utf8'));
  const details = { extractedAt: data.extractedAt, gameDataDate: data.gameDataDate, npcs: data.masters.length, locations: data.locations.length, routes: data.routes.length };
  const lit = (v: unknown) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  // One statement per table, reading rows straight out of the JSON (works the same in Postgres and PGlite).
  await db.exec(`BEGIN;
    DELETE FROM travel_routes; DELETE FROM travel_npcs; DELETE FROM travel_locations;
    INSERT INTO travel_locations (id, name, swift, allow_paper_items)
      SELECT id, coalesce(name, '(unnamed)'), coalesce(swift, false), coalesce("allowPaperItems", false)
      FROM jsonb_to_recordset(${lit(data.locations)}) AS x(id bigint, name text, swift boolean, "allowPaperItems" boolean);
    INSERT INTO travel_npcs (id, name, title, kind, location_id, web_id, must_be_discovered)
      SELECT id, name, title, kind, "locationId", "webId", coalesce("mustBeDiscovered", false)
      FROM jsonb_to_recordset(${lit(data.masters)}) AS x(id bigint, name text, title text, kind text, "locationId" bigint, "webId" bigint, "mustBeDiscovered" boolean);
    INSERT INTO travel_routes (web_id, from_location_id, to_location_id, route_id, name, cost_copper, min_level)
      SELECT "webId", "fromId", "toId", "routeId", name, cost, "minLevel"
      FROM jsonb_to_recordset(${lit(data.routes)}) AS x("webId" bigint, "fromId" bigint, "toId" bigint, "routeId" bigint, name text, cost integer, "minLevel" integer);
    INSERT INTO data_imports (source, checksum, imported_at, details) VALUES ('travel', '${checksum}', now(), ${lit(details)})
      ON CONFLICT (source) DO UPDATE SET checksum = EXCLUDED.checksum, imported_at = EXCLUDED.imported_at, details = EXCLUDED.details;
    COMMIT;`);
  log(`Loaded travel data: ${details.npcs} NPCs, ${details.locations} locations, ${details.routes} routes (game data of ${details.gameDataDate})`);
}
