// Reads stable-masters and travel routes from the two LOTRO data files, checking along the way that the files are
// what this reader understands. A port of tools/dat/extract_travel.py; runs in a Web Worker.
import { DatError, DatFile, type Entry } from './dat';
import { isStringRef, parseStringTable, PropertyDecoder, Registry, T, type Props, type StringRef } from './props';

export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface Check { label: string; status: CheckStatus; detail: string }

export interface TravelData {
  source: string;
  extractedAt: string;
  gameDataDate: string;
  locations: { id: number; name: string | null; swift: boolean; allowPaperItems: boolean }[];
  masters: { id: number; name: string | null; title: string | null; kind: string; locationId: number | null; webId: number; mustBeDiscovered: boolean }[];
  routes: { webId: number; fromId: number | null; toId: number | null; routeId: number; name: string | null; cost: number | null; minLevel: number | null }[];
}

export interface Result { checks: Check[]; data: TravelData | null }
export type Progress = (phase: string, fraction: number) => void;

// The properties the extraction relies on, and the type each must have.
const REQUIRED: [string, number][] = [
  ['TravelWebWC', T.DID], ['TravelHomeLocation', T.DID], ['TravelDestinationRecordArray', T.ARRAY], ['TravelDestinationRoute', T.DID],
  ['TravelDestinationCost', T.INT], ['TravelRoute_Destination', T.DID], ['TravelDisplayName', T.STRINGINFO], ['Name', T.STRINGINFO],
];
const MARKERS = ['TravelWebWC', 'TravelDestinationRecordArray', 'TravelDisplayName', 'TravelRoute_Destination'];
const CHUNK = 32 * 1024 * 1024;

const asDid = (x: number) => ((x & 0xffffff) | 0x70000000) >>> 0;
const asRec = (x: number) => ((x & 0xffffff) | 0x79000000) >>> 0;
const typeOf = (e: Entry) => e.fileId >>> 24;
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');

export function clean(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.replace(/\[[a-z]+\]/g, '').trim();
  return t || null;
}

export function kindOf(name: string | null, title: string | null): string {
  const t = `${name ?? ''} ${title ?? ''}`.toLowerCase();
  if (t.includes('stable')) return 'stable-master';
  if (t.includes('dock') || t.includes('harbour') || t.includes('boat')) return 'dock-master';
  return 'other';
}

export async function extractTravel(files: File[], progress: Progress): Promise<Result> {
  const checks: Check[] = [];
  const add = (label: string, status: CheckStatus, detail: string) => { checks.push({ label, status, detail }); return status !== 'fail'; };
  const done = (): Result => ({ checks, data: null });

  // ---- 1. Both files are LOTRO .dat files, and which is which ---------------------------------------------
  if (files.length !== 2) { add('Two files chosen', 'fail', 'Choose client_gamelogic.dat and client_local_English.dat together.'); return done(); }
  const opened: { dat: DatFile; entries: Entry[]; file: File }[] = [];
  for (const [i, f] of files.entries()) {
    progress(`Reading the directory of ${f.name}`, i / 2 * 0.1);
    try {
      const dat = await new DatFile(f, f.name).open();
      const entries = await dat.entries();
      opened.push({ dat, entries, file: f });
      add(`${f.name} is a LOTRO data file`, 'ok', `Turbine .dat container with ${entries.length.toLocaleString()} records.`);
    } catch (e) {
      add(`${f.name} is a LOTRO data file`, 'fail', e instanceof DatError ? e.message : `Couldn't read it: ${(e as Error).message}`);
    }
  }
  if (opened.length !== 2) return done();
  const gl = opened.find((o) => o.entries.some((e) => e.fileId === 0x34000000));
  const en = opened.find((o) => o !== gl && o.entries.filter((e) => typeOf(e) === 0x25).length > 1000);
  if (!add('One file is the game logic file', gl ? 'ok' : 'fail', gl ? `${gl.file.name} holds the property dictionary and ${gl.entries.filter((e) => typeOf(e) === 0x79).length.toLocaleString()} property records.` : 'Neither file holds the property dictionary (record 34000000). Choose client_gamelogic.dat.')) return done();
  if (!add('One file is a text file', en ? 'ok' : 'fail', en ? `${en.file.name} holds ${en.entries.filter((e) => typeOf(e) === 0x25).length.toLocaleString()} string tables.` : 'The other file holds no string tables. Choose client_local_English.dat.')) return done();
  if (!/english/i.test(en!.file.name)) add('Text is in English', 'warn', `${en!.file.name} doesn't look like the English text file; names will be in that file's language.`);

  // ---- 2. The property dictionary reads, and has the properties this reader needs -------------------------
  progress('Reading the property dictionary', 0.12);
  let reg: Registry;
  try {
    reg = Registry.load(await gl!.dat.data(gl!.entries.find((e) => e.fileId === 0x34000000)!));
  } catch (e) {
    add('Property dictionary', 'fail', `Couldn't read it: ${(e as Error).message}`); return done();
  }
  if (!add('Property dictionary', reg.names.size > 10000 ? 'ok' : 'fail', `${reg.names.size.toLocaleString()} properties named, ${reg.types.size.toLocaleString()} with a known type.`)) return done();
  const wrong = REQUIRED.filter(([n, t]) => reg.types.get(reg.byName.get(n) ?? -1) !== t).map(([n]) => n);
  if (!add('Travel properties are where expected', wrong.length ? 'fail' : 'ok', wrong.length ? `Missing or changed: ${wrong.join(', ')}. The game's format may have changed; the reader needs updating.` : `All ${REQUIRED.length} travel properties found with the expected types.`)) return done();

  // ---- 3. Find and decode the travel records ----------------------------------------------------------------
  const markers = new Set(MARKERS.map((n) => reg.byName.get(n)!));
  const hasMarker = (b: Uint8Array) => {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let i = 4, end = b.length - 8; i <= end; i++) {
      if (b[i + 3] !== 0x10 || b[i + 2] !== 0x00) continue;   // every marker id is 0x1000xxxx
      const v = dv.getUint32(i, true);
      if (markers.has(v) && dv.getUint32(i + 4, true) === v) return true;
    }
    return false;
  };
  const dec = new PropertyDecoder(reg);
  const recs = new Map<number, Props>();
  let candidates = 0, failed = 0;
  const take = (b: Uint8Array) => {
    if (!hasMarker(b)) return;
    candidates++;
    try { const { id, props } = dec.record(b); recs.set(id >>> 0, props); } catch { failed++; }
  };
  const records = gl!.entries.filter((e) => typeOf(e) === 0x79).sort((a, b) => a.offset - b.offset);
  const later: Entry[] = [];
  let i = 0;
  for (let start = records[0]?.offset ?? 0; i < records.length; start = records[i]?.offset ?? start) {
    const end = start + CHUNK;
    const buf = new Uint8Array(await gl!.file.slice(start, end).arrayBuffer());
    for (; i < records.length && records[i].offset < end; i++) {
      const e = records[i];
      const rel = e.offset - start;
      if (rel + 8 + e.size > buf.length) { if (rel === 0) later.push(e); else break; continue; }
      const b = gl!.dat.fromBlock(e, buf.subarray(rel));
      if (b) take(b); else later.push(e);
    }
    progress('Reading game records', 0.15 + 0.7 * (i / records.length));
  }
  for (const e of later) take(await gl!.dat.data(e));
  if (!add('Travel records decode', failed / Math.max(candidates, 1) < 0.01 ? 'ok' : failed / candidates < 0.05 ? 'warn' : 'fail',
    `${(candidates - failed).toLocaleString()} of ${candidates.toLocaleString()} travel records read (${pct(candidates - failed, candidates)}).`)) return done();

  // ---- 4. Build stable-masters, places and routes ---------------------------------------------------------
  progress('Linking stable-masters to places and routes', 0.87);
  const locations = new Map<number, TravelData['locations'][number] & { ref: StringRef }>();
  const location = (did: number): number | null => {
    const p = recs.get(asRec(did));
    if (!p || !isStringRef(p.TravelDisplayName)) return null;
    const id = asDid(did);
    if (!locations.has(id)) locations.set(id, { id, name: null, ref: p.TravelDisplayName, swift: !!p.TravelDestinationIsSwiftTravel, allowPaperItems: !!p.TravelDestinationAllowPaperItems });
    return id;
  };
  type M = TravelData['masters'][number] & { nameRef?: StringRef; titleRef?: StringRef };
  type Rt = TravelData['routes'][number] & { nameRef?: StringRef };
  const masters: M[] = [], routes: Rt[] = [], seen = new Set<number>();
  let noWeb = 0;
  for (const [id, p] of [...recs].sort((a, b) => a[0] - b[0])) {
    if (typeof p.TravelWebWC !== 'number') continue;
    const web = recs.get(asRec(p.TravelWebWC));
    if (!web) { noWeb++; continue; }
    const webId = asDid(p.TravelWebWC);
    masters.push({
      id: asDid(id), name: null, title: null, kind: '', webId,
      locationId: typeof web.TravelHomeLocation === 'number' ? location(web.TravelHomeLocation) : null,
      mustBeDiscovered: !!p.Travel_Stablemaster_MustBeDiscovered,
      nameRef: isStringRef(p.Name) ? p.Name : undefined, titleRef: isStringRef(p.OccupationTitle) ? p.OccupationTitle : undefined,
    });
    if (seen.has(webId)) continue;
    seen.add(webId);
    for (const d of Array.isArray(web.TravelDestinationRecordArray) ? web.TravelDestinationRecordArray : []) {
      const dest = d as Props;
      if (typeof dest?.TravelDestinationRoute !== 'number') continue;
      const route = recs.get(asRec(dest.TravelDestinationRoute));
      routes.push({
        webId, fromId: masters[masters.length - 1].locationId,
        toId: route && typeof route.TravelRoute_Destination === 'number' ? location(route.TravelRoute_Destination) : null,
        routeId: asDid(dest.TravelDestinationRoute), name: null,
        cost: typeof dest.TravelDestinationCost === 'number' ? dest.TravelDestinationCost : null,
        minLevel: typeof dest.TravelDestinationMinLevel === 'number' ? dest.TravelDestinationMinLevel : null,
        nameRef: route && isStringRef(route.Name) ? route.Name : undefined,
      });
    }
  }

  // ---- 5. Look up names in the text file ------------------------------------------------------------------
  progress('Looking up names', 0.9);
  const tables = new Map<number, Map<number, string>>();
  const enIndex = new Map(en!.entries.filter((e) => typeOf(e) === 0x25).map((e) => [e.fileId >>> 0, e]));
  const refs: StringRef[] = [...locations.values()].map((l) => l.ref);
  for (const m of masters) { if (m.nameRef) refs.push(m.nameRef); if (m.titleRef) refs.push(m.titleRef); }
  for (const r of routes) if (r.nameRef) refs.push(r.nameRef);
  let tableErrors = 0;
  for (const t of new Set(refs.filter((r) => !r.literal).map((r) => r.table >>> 0))) {
    const e = enIndex.get(t);
    if (!e) continue;
    try { tables.set(t, parseStringTable(await en!.dat.data(e))); } catch { tableErrors++; }
  }
  let resolved = 0, wanted = 0;
  // Titles are optional: many NPCs point at an empty title, so only names count towards the check.
  const text = (r?: StringRef, optional = false) => {
    if (!r) return null;
    const s = r.literal !== undefined ? r.literal : tables.get(r.table >>> 0)?.get(r.token >>> 0);
    if (!optional) { wanted++; if (s != null) resolved++; }
    return clean(s);
  };
  for (const l of locations.values()) l.name = text(l.ref);
  for (const m of masters) { m.name = text(m.nameRef); m.title = m.titleRef ? text(m.titleRef, true) : null; m.kind = kindOf(m.name, m.title); }
  for (const r of routes) r.name = text(r.nameRef);
  add('Names found in the text file', resolved / Math.max(wanted, 1) > 0.98 ? 'ok' : 'warn',
    `${resolved.toLocaleString()} of ${wanted.toLocaleString()} names found (${pct(resolved, wanted)})${tableErrors ? `; ${tableErrors} string tables couldn't be read` : ''}.`);

  // ---- 6. The result hangs together -----------------------------------------------------------------------
  const stables = masters.filter((m) => m.kind === 'stable-master').length;
  const noHome = masters.filter((m) => m.locationId == null).length;
  const noDest = routes.filter((r) => r.toId == null).length;
  if (!add('Stable-masters found', stables >= 50 ? 'ok' : 'fail', `${stables.toLocaleString()} stable-masters and ${(masters.length - stables).toLocaleString()} other travel NPCs.`)) return done();
  add('Every stable-master links to a place', noHome || noWeb ? 'warn' : 'ok', noHome || noWeb ? `${noHome + noWeb} NPCs without a home place or travel web.` : `All ${masters.length.toLocaleString()} NPCs have a place and a travel web.`);
  add('Every route has a destination and cost', noDest ? 'warn' : 'ok', `${routes.length.toLocaleString()} routes${noDest ? `; ${noDest} without a destination` : ', all with a destination and cost'}.`);

  progress('Done', 1);
  return {
    checks,
    data: {
      source: `LOTRO client data (${gl!.file.name}, ${en!.file.name})`,
      extractedAt: new Date().toISOString(),
      gameDataDate: new Date(gl!.file.lastModified).toISOString().slice(0, 10),
      locations: [...locations.values()].map(({ ref: _ref, ...l }) => l).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.id - b.id),
      masters: masters.map(({ nameRef: _n, titleRef: _t, ...m }) => m),
      routes: routes.map(({ nameRef: _n, ...r }) => r),
    },
  };
}
