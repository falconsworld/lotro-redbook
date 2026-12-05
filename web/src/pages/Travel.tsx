import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Search } from 'lucide-react';
import { api, ago, cn } from '../lib';
import { Badge, Button, Card, Input } from '../ui';
import type { Me } from '../App';
import TravelExport from './TravelExport';

interface Location { id: number; rbId: string; name: string; swift: boolean; allowPaperItems: boolean }
interface Npc { id: number; rbId: string; name: string | null; title: string | null; kind: string; locationId: number | null; webId: number; mustBeDiscovered: boolean; importedAt: string }
interface Route { rbId: string; webId: number; toId: number | null; name: string | null; cost: number | null; minLevel: number | null }
interface TravelData {
  source: { importedAt: string; extractedAt?: string; gameDataDate?: string } | null;
  locations: Location[]; npcs: Npc[]; routes: Route[];
}

const KINDS = [
  { key: 'stable-master', label: 'Stable-masters' },
  { key: 'dock-master', label: 'Dock-masters' },
  { key: 'other', label: 'Other travel' },
  { key: 'all', label: 'All' },
];

/** LOTRO money: 100 copper = 1 silver, 1000 silver = 1 gold. */
export function money(copper: number | null): string {
  if (copper == null) return '-';
  if (copper === 0) return 'Free';
  const g = Math.floor(copper / 100000), s = Math.floor((copper % 100000) / 100), c = copper % 100;
  return [g && `${g}g`, s && `${s}s`, c && `${c}c`].filter(Boolean).join(' ');
}

const date = (d: string) => new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const hex = (id: number) => `0x${id.toString(16).toUpperCase()}`;

export default function Travel({ me }: { me: Me }) {
  const [data, setData] = useState<TravelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState('stable-master');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => { api<TravelData>('/travel').then(setData, (e) => setError((e as Error).message)); }, []);

  const loc = useMemo(() => new Map(data?.locations.map((l) => [l.id, l]) ?? []), [data]);
  const byWeb = useMemo(() => {
    const m = new Map<number, Route[]>();
    for (const r of data?.routes ?? []) (m.get(r.webId) ?? m.set(r.webId, []).get(r.webId)!).push(r);
    for (const list of m.values()) list.sort((a, b) => (loc.get(a.toId!)?.name ?? '').localeCompare(loc.get(b.toId!)?.name ?? ''));
    return m;
  }, [data, loc]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data?.npcs.length ?? 0 };
    for (const n of data?.npcs ?? []) c[n.kind] = (c[n.kind] ?? 0) + 1;
    return c;
  }, [data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.npcs ?? [])
      .filter((n) => kind === 'all' || n.kind === kind)
      .filter((n) => {
        if (!needle) return true;
        const routes = byWeb.get(n.webId) ?? [];
        const hay = [n.rbId, n.name, n.title, loc.get(n.locationId!)?.name, loc.get(n.locationId!)?.rbId,
          ...routes.map((r) => loc.get(r.toId!)?.name), ...routes.map((r) => r.rbId)];
        return hay.some((s) => s?.toLowerCase().includes(needle));
      })
      .sort((a, b) => (loc.get(a.locationId!)?.name ?? '').localeCompare(loc.get(b.locationId!)?.name ?? '') || (a.name ?? '').localeCompare(b.name ?? ''));
  }, [data, kind, q, loc, byWeb]);

  return (
    <div className="anim-fade mx-auto max-w-5xl">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Stable-masters</h1>
      <p className="mt-1 text-muted-foreground">
        Every stable-master and travel NPC in the game, where they stand, and where they can send you.
        {data?.source && <> Read from the game's own data files{data.source.gameDataDate && <> (game data of {data.source.gameDataDate})</>}, loaded {ago(data.source.importedAt)}.</>}
      </p>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
      {data && !data.source && <p className="mt-4 text-sm text-muted-foreground">No travel data has been loaded yet.</p>}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border bg-card p-0.5">
          {KINDS.map((k) => (
            <button key={k.key} onClick={() => setKind(k.key)}
              className={cn('cursor-pointer rounded-md px-3 py-1.5 text-sm transition-colors', kind === k.key ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>
              {k.label} <span className="text-xs text-muted-foreground">{counts[k.key] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, place, destination or RB number" className="pl-9" />
        </div>
        {me.permissions.includes('stablemasters.export') && (
          <Button variant="outline" disabled={!data?.npcs.length} onClick={() => setExporting(true)}><Download className="size-4" />Export</Button>
        )}
      </div>
      {data && (
        <TravelExport open={exporting} onClose={() => setExporting(false)} username={me.username} shown={rows} all={data.npcs}
          ctx={{ loc, byWeb }} gameDataDate={data.source?.gameDataDate} kindLabel={KINDS.find((k) => k.key === kind)?.label ?? kind} searched={!!q.trim()} />
      )}

      <Card className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-8" />
              <th className="px-3 py-3 font-medium">RB number</th>
              <th className="px-3 py-3 font-medium">Location</th>
              <th className="px-3 py-3 font-medium">NPC Name</th>
              <th className="px-3 py-3 font-medium">Title</th>
              <th className="px-3 py-3 text-right font-medium">Destinations</th>
              <th className="px-3 py-3 text-right font-medium">Imported</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => {
              const routes = byWeb.get(n.webId) ?? [];
              const isOpen = open === n.id;
              return (
                <Fragment key={n.id}>
                  <tr onClick={() => setOpen(isOpen ? null : n.id)} className={cn('cursor-pointer border-b hover:bg-muted/40', isOpen && 'bg-muted/40')}>
                    <td className="pl-3 text-muted-foreground">{isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                    <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-muted-foreground">{n.rbId}</td>
                    <td className="px-3 py-2.5 font-medium">{loc.get(n.locationId!)?.name ?? '-'}</td>
                    <td className="px-3 py-2.5">{n.name ?? '-'}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{n.title ?? ''}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{routes.length}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap text-muted-foreground" title={new Date(n.importedAt).toLocaleString()}>{date(n.importedAt)}</td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b bg-muted/20">
                      <td />
                      <td colSpan={6} className="px-3 pt-2 pb-4">
                        <div className="mb-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                          <span>NPC {hex(n.id)}</span><span>Travel web {hex(n.webId)}</span>
                          {loc.get(n.locationId!) && <span>Place {loc.get(n.locationId!)!.rbId}</span>}
                          {n.mustBeDiscovered && <Badge tone="gold">Must be discovered first</Badge>}
                        </div>
                        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                          {routes.map((r, i) => {
                            const to = loc.get(r.toId!);
                            return (
                              <div key={i} className="flex items-center justify-between gap-3 border-b border-dashed py-1">
                                <span className="flex items-center gap-2">
                                  <span className="font-mono text-xs text-muted-foreground" title="Route RB number">{r.rbId}</span>
                                  {to?.name ?? r.name ?? '-'}
                                  {to?.swift && <Badge tone="primary">Swift</Badge>}
                                  {r.minLevel ? <Badge>Level {r.minLevel}+</Badge> : null}
                                </span>
                                <span className="tabular-nums text-muted-foreground">{money(r.cost)}</span>
                              </div>
                            );
                          })}
                          {!routes.length && <span className="text-muted-foreground">No destinations listed.</span>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {data && !rows.length && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
      </Card>
    </div>
  );
}
