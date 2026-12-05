import { useEffect, useState } from 'react';
import { api } from '../lib';
import { Button, Checkbox, Dialog } from '../ui';
import { luaExport, saveFile, type Encoding, type ExportColumn } from '../export';

export interface ExportLocation { id: number; rbId: string; name: string; swift: boolean }
export interface ExportNpc { id: number; rbId: string; name: string | null; title: string | null; kind: string; locationId: number | null; webId: number; mustBeDiscovered: boolean; importedAt: string }
export interface ExportRoute { rbId: string; webId: number; toId: number | null; name: string | null; cost: number | null; minLevel: number | null }

interface Ctx { loc: Map<number, ExportLocation>; byWeb: Map<number, ExportRoute[]> }

/** The columns a stable-master export can have. The RB number is always included. */
const columns = (ctx: Ctx): (ExportColumn<ExportNpc> & { hint?: string })[] => [
  { key: 'rbId', label: 'RB number', mandatory: true, get: (n) => n.rbId },
  { key: 'npcName', label: 'NPC Name', get: (n) => n.name },
  { key: 'title', label: 'Title', get: (n) => n.title },
  { key: 'kind', label: 'Kind', hint: 'stable-master, dock-master or other', get: (n) => n.kind },
  { key: 'location', label: 'Location', get: (n) => ctx.loc.get(n.locationId!)?.name },
  { key: 'locationRbId', label: 'Location RB number', get: (n) => ctx.loc.get(n.locationId!)?.rbId },
  { key: 'destinationCount', label: 'Destinations (count)', get: (n) => (ctx.byWeb.get(n.webId) ?? []).length },
  {
    key: 'destinations', label: 'Destinations (list)', hint: 'each with its RB number, place, cost in copper, swift and minimum level',
    get: (n) => (ctx.byWeb.get(n.webId) ?? []).map((r) => {
      const to = ctx.loc.get(r.toId!);
      return { rbId: r.rbId, name: to?.name ?? r.name, placeRbId: to?.rbId, costCopper: r.cost, swift: to?.swift ?? false, minLevel: r.minLevel };
    }),
  },
  { key: 'mustBeDiscovered', label: 'Must be discovered first', get: (n) => n.mustBeDiscovered },
  { key: 'npcId', label: 'Game NPC id', hint: 'the id in the game files', get: (n) => n.id },
  { key: 'travelWebId', label: 'Game travel web id', get: (n) => n.webId },
  { key: 'importedAt', label: 'Imported', hint: 'date and time, UTC', get: (n) => new Date(n.importedAt).toISOString().replace(/\.\d+Z$/, 'Z') },
];

const STORE = 'redbook-export-stable-masters';
const DEFAULT = ['rbId', 'npcName', 'title', 'location', 'destinations'];

export default function TravelExport({ open, onClose, username, shown, all, ctx, gameDataDate, kindLabel, searched }: {
  open: boolean; onClose: () => void; username: string; shown: ExportNpc[]; all: ExportNpc[]; ctx: Ctx; gameDataDate?: string; kindLabel: string; searched: boolean;
}) {
  const cols = columns(ctx);
  const [chosen, setChosen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(STORE) ?? '') as string[]; } catch { return DEFAULT; } });
  const [scope, setScope] = useState<'shown' | 'all'>('shown');
  const [encoding, setEncoding] = useState<Encoding>(() => (localStorage.getItem(STORE + '-encoding') === 'table' ? 'table' : 'packed'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setError(null); setScope('shown'); } }, [open]);

  const picked = cols.filter((c) => c.mandatory || chosen.includes(c.key));
  const rows = scope === 'shown' ? shown : all;
  const set = (key: string, on: boolean) => {
    const next = on ? [...chosen, key] : chosen.filter((k) => k !== key);
    setChosen(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch {}
  };

  async function go() {
    setBusy(true); setError(null);
    try {
      const text = luaExport({
        tableName: 'StableMasters', title: 'Stable-masters', exportedBy: username, columns: picked, rows, rbId: (n) => n.rbId, encoding,
        meta: { gameDataDate, rowsExported: scope === 'shown' ? `shown on the page (${kindLabel})` : 'all travel NPCs' },
      });
      const file = `RedBook_StableMasters_${new Date().toISOString().slice(0, 10)}.lua`;
      if (!(await saveFile(text, file))) { setBusy(false); return; }
      // Exports go in the Activity log too.
      await api('/travel/export', { body: { rows: rows.length, columns: picked.map((c) => c.key), file, encoding } }).catch(() => {});
      onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Export stable-masters"
      description="Choose the columns. You get a Lua file that LOTRO plugins can load, in the Red Book's standard export format."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>Export {rows.length.toLocaleString()} rows…</Button></>}>
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Rows</span>
          {([['shown', `The ${shown.length.toLocaleString()} shown on the page (${kindLabel}${searched ? ', with your search' : ''})`], ['all', `All ${all.length.toLocaleString()} travel NPCs`]] as const).map(([k, label]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="export-scope" checked={scope === k} onChange={() => setScope(k)} className="accent-[var(--primary)]" />{label}
            </label>
          ))}
        </div>
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Format</span>
          {([['packed', 'Compact: one string per row', 'About 3 to 4 times smaller. The file includes the decoder; plugins call get(rbId) to read a row.'],
             ['table', 'Readable: one Lua table per row', 'Bigger, but easy to read and check by eye. Plugins read rows the same way, with get(rbId).']] as const).map(([k, label, hint]) => (
            <label key={k} className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="radio" name="export-encoding" checked={encoding === k} className="mt-1 accent-[var(--primary)]"
                onChange={() => { setEncoding(k); try { localStorage.setItem(STORE + '-encoding', k); } catch {} }} />
              <span><span className="block">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
            </label>
          ))}
        </div>
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Columns</span>
            <span className="flex gap-3 text-xs">
              <button className="cursor-pointer text-primary hover:underline" onClick={() => { setChosen(cols.map((c) => c.key)); try { localStorage.setItem(STORE, JSON.stringify(cols.map((c) => c.key))); } catch {} }}>All</button>
              <button className="cursor-pointer text-primary hover:underline" onClick={() => { setChosen([]); try { localStorage.setItem(STORE, '[]'); } catch {} }}>Only RB number</button>
            </span>
          </div>
          {cols.map((c) => (
            <label key={c.key} className={c.mandatory ? 'flex items-start gap-3 rounded-md border px-3 py-2' : 'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 hover:bg-muted/50'}>
              <span className="mt-0.5"><Checkbox checked={c.mandatory || chosen.includes(c.key)} disabled={c.mandatory} onChange={(on) => set(c.key, on)} /></span>
              <span>
                <span className="block text-sm font-medium">{c.label}{c.mandatory && <span className="ml-2 text-xs font-normal text-muted-foreground">always included</span>}</span>
                <span className="block font-mono text-xs text-muted-foreground">{c.key}{c.hint && <span className="font-sans"> · {c.hint}</span>}</span>
              </span>
            </label>
          ))}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </Dialog>
  );
}
