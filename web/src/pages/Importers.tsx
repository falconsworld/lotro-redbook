import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Copy, FileUp, Import, Waypoints, XCircle, type LucideIcon } from 'lucide-react';
import { api, ago, cn } from '../lib';
import { Badge, Button, Card, Dialog } from '../ui';
import type { Me } from '../App';
import type { Check, Result, TravelData } from '../lotro/travel';

const GAME_DIR = 'C:\\Program Files (x86)\\StandingStoneGames\\The Lord of the Rings Online';

interface Current { npcs: { id: number; name: string | null; locationId: number | null; webId: number }[]; routes: { webId: number }[]; locations: { id: number; name: string }[] }
interface ImporterProps { onClose: () => void }

/**
 * Every importer, one card each. A new importer adds a line here: its card text, the permission that shows it, and the
 * component that runs inside its dialog. `lastRun` says when its data was last imported, if that's known.
 */
const IMPORTERS: {
  key: string; icon: LucideIcon; name: string; description: string; reads: string[]; perm: string;
  lastRun?: () => Promise<string | null>; component: ComponentType<ImporterProps>;
}[] = [
  {
    key: 'stable-masters', icon: Waypoints, name: 'Stable-masters',
    description: 'Every stable-master, dock-master and travel NPC, the place each stands, and every destination with its cost and level.',
    reads: ['client_gamelogic.dat', 'client_local_English.dat'], perm: 'stablemasters.import',
    lastRun: async () => (await api<{ source: { importedAt: string } | null }>('/travel')).source?.importedAt ?? null,
    component: StableMasterImporter,
  },
];

export default function Importers({ me }: { me: Me }) {
  const list = IMPORTERS.filter((i) => me.permissions.includes(i.perm));
  const [open, setOpen] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<Record<string, string | null>>({});
  const active = list.find((i) => i.key === open);

  const refresh = () => {
    for (const i of list) i.lastRun?.().then((d) => setLastRun((m) => ({ ...m, [i.key]: d })), () => {});
  };
  useEffect(refresh, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="anim-fade mx-auto max-w-4xl">
      <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><Import className="size-7 text-gold" />Importers</h1>
      <p className="mt-1 text-muted-foreground">
        Fill the Red Book from the game's own data files. Pick an importer: your browser reads the files on this computer,
        checks them, and shows what will change before anything is saved. The game files are never changed.
      </p>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {list.map((i) => (
          <button key={i.key} onClick={() => setOpen(i.key)}
            className="group cursor-pointer rounded-xl border bg-card p-5 text-left shadow-sm transition-colors hover:border-gold/60 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none">
            <div className="flex items-start justify-between">
              <i.icon className="size-5 text-gold" />
              <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
            </div>
            <h2 className="mt-3 font-semibold">{i.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{i.description}</p>
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {i.reads.map((f) => <code key={f} className="rounded bg-muted px-1.5 py-0.5">{f}</code>)}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {i.key in lastRun ? (lastRun[i.key] ? `Last imported ${ago(lastRun[i.key])}` : 'Not imported yet') : '\u00a0'}
            </p>
          </button>
        ))}
      </div>
      {!list.length && <Card className="mt-8 p-6 text-sm text-muted-foreground">You don't have permission to use any importer.</Card>}

      {active && <active.component onClose={() => { setOpen(null); refresh(); }} />}
    </div>
  );
}

function StableMasterImporter({ onClose }: ImporterProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<{ phase: string; fraction: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const worker = useRef<Worker | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // Closing the dialog (or leaving the page) stops any read still running.
  useEffect(() => () => worker.current?.terminate(), []);

  function choose(list: FileList | null) {
    setFiles(list ? [...list] : []);
    setResult(null); setError(null); setImported(null); setProgress(null);
  }

  function check() {
    worker.current?.terminate();
    setResult(null); setError(null); setImported(null);
    setProgress({ phase: 'Starting', fraction: 0 });
    const w = new Worker(new URL('../lotro/travel.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') setProgress({ phase: m.phase, fraction: m.fraction });
      if (m.type === 'result') { setResult(m.result); setProgress(null); w.terminate(); }
      if (m.type === 'error') { setError(m.message); setProgress(null); w.terminate(); }
    };
    w.onerror = (e) => { setError(e.message || 'The reader stopped unexpectedly'); setProgress(null); };
    w.postMessage({ files });
    api<Current>('/travel').then(setCurrent, () => setCurrent(null));
  }

  function stopCheck() {
    worker.current?.terminate();
    worker.current = null;
    setProgress(null);
  }

  async function doImport() {
    if (!result?.data) return;
    setImporting(true); setError(null);
    try {
      const r = await api<{ details: { npcs: number; routes: number; locations: number }; changes: { added: number; changed: number; removed: number } }>(
        '/travel/import', { body: result.data });
      const c = r.changes, n = (v: number) => v.toLocaleString();
      setImported(`Imported ${n(r.details.npcs)} travel NPCs, ${n(r.details.locations)} places and ${n(r.details.routes)} routes: `
        + (c.added + c.changed + c.removed ? `${n(c.added)} records added, ${n(c.changed)} changed and ${n(c.removed)} removed. Every change is in the Activity log.` : 'nothing had changed.'));
    } catch (e) { setError((e as Error).message); } finally { setImporting(false); }
  }

  const failed = result?.checks.some((c) => c.status === 'fail');
  const busy = !!progress;
  // While the import is being saved it can't be stopped halfway, so Cancel waits for it.
  const close = () => { if (!importing) onClose(); };

  return (
    <Dialog open onClose={close} size="lg" closeOnBackdrop={false}
      title={<span className="flex items-center gap-2"><Waypoints className="size-5 text-gold" />Import stable-masters from LOTRO data files</span>}
      description="Reads every stable-master, dock-master and travel NPC, the place each stands and each destination with its cost, then updates the Red Book's travel data to match."
      footer={
        <>
          {failed && <span className="mr-auto text-sm text-destructive">Fix the failed checks before importing.</span>}
          {!failed && result?.data && !imported && <span className="mr-auto text-sm text-muted-foreground">Adds new records, updates changed ones and removes ones the game no longer has.</span>}
          {busy && <span className="mr-auto text-sm text-muted-foreground">Cancel stops reading the files.</span>}
          {imported
            ? <Button onClick={onClose}>Done</Button>
            : <>
                <Button variant="outline" onClick={busy ? () => { stopCheck(); onClose(); } : close} disabled={importing}>Cancel</Button>
                {result
                  ? <Button onClick={doImport} disabled={!!failed || !result.data || importing} loading={importing}><Import className="size-4" />Import</Button>
                  : <Button onClick={check} disabled={files.length !== 2 || busy} loading={busy}>Check files</Button>}
              </>}
        </>
      }>
      <div className="grid gap-5">
        <ol className="grid gap-3 text-sm">
          <li>
            <span className="font-medium">1. Choose both data files</span> from your LOTRO folder:{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">client_gamelogic.dat</code> and{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">client_local_English.dat</code>. Select both at once (hold Ctrl).
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <code className="truncate rounded bg-muted px-1.5 py-0.5">{GAME_DIR}</code>
              <button title="Copy the folder path" aria-label="Copy the folder path" onClick={() => navigator.clipboard?.writeText(GAME_DIR)}
                className="cursor-pointer rounded p-1 hover:bg-muted hover:text-foreground"><Copy className="size-3.5" /></button>
            </div>
          </li>
          <li><span className="font-medium">2. Check them.</span> Your browser reads them on this computer and checks they're LOTRO data files this reader understands. Nothing big is uploaded, and the game files are never changed.</li>
          <li><span className="font-medium">3. Import</span> once the checks pass. Only the stable-master list (about 1 MB) is sent to the Red Book.</li>
        </ol>

        <div className="flex flex-wrap items-center gap-3">
          <input ref={input} type="file" multiple accept=".dat" className="hidden" onChange={(e) => choose(e.target.files)} />
          <Button variant="outline" onClick={() => input.current?.click()} disabled={busy || importing}><FileUp className="size-4" />Choose files</Button>
          {files.length > 0 && (
            <span className="text-sm text-muted-foreground">
              {files.map((f) => `${f.name} (${(f.size / 2 ** 30).toFixed(2)} GB)`).join(', ')}
            </span>
          )}
        </div>
        {files.length > 0 && files.length !== 2 && <p className="text-sm text-warning">Choose exactly two files: the game logic file and the English text file.</p>}

        {progress && (
          <div>
            <div className="mb-1.5 flex justify-between text-xs text-muted-foreground"><span>{progress.phase}…</span><span>{Math.round(progress.fraction * 100)}%</span></div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${progress.fraction * 100}%` }} /></div>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        {result && <Checks checks={result.checks} />}
        {result?.data && <Preview data={result.data} current={current} />}
        {imported && <p className="rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-sm text-success">{imported} <a href="#/stable-masters" className="underline">Open Stable-masters</a></p>}
      </div>
    </Dialog>
  );
}

function Checks({ checks }: { checks: Check[] }) {
  const icon = { ok: <CheckCircle2 className="size-4 text-success" />, warn: <AlertTriangle className="size-4 text-warning" />, fail: <XCircle className="size-4 text-destructive" /> };
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-medium">Checks</h3>
      {checks.map((c, i) => (
        <div key={i} className="flex items-start gap-2.5 text-sm">
          <span className="mt-0.5 shrink-0">{icon[c.status]}</span>
          <span><span className="font-medium">{c.label}.</span> <span className="text-muted-foreground">{c.detail}</span></span>
        </div>
      ))}
    </div>
  );
}

function Preview({ data, current }: { data: TravelData; current: Current | null }) {
  const diff = useMemo(() => {
    if (!current) return null;
    const now = new Map(current.npcs.map((n) => [n.id, n]));
    const next = new Map(data.masters.map((m) => [m.id, m]));
    return {
      added: data.masters.filter((m) => !now.has(m.id)).length,
      removed: current.npcs.filter((n) => !next.has(n.id)).length,
      renamed: data.masters.filter((m) => now.has(m.id) && (now.get(m.id)!.name !== m.name || now.get(m.id)!.locationId !== m.locationId)).length,
    };
  }, [data, current]);
  const loc = useMemo(() => new Map(data.locations.map((l) => [l.id, l.name])), [data]);
  const routesBy = useMemo(() => {
    const m = new Map<number, number>();
    for (const r of data.routes) m.set(r.webId, (m.get(r.webId) ?? 0) + 1);
    return m;
  }, [data]);
  const sample = data.masters.filter((m) => m.kind === 'stable-master').slice(0, 8);
  const stables = data.masters.filter((m) => m.kind === 'stable-master').length;

  const stat = (label: string, next: number, now?: number) => (
    <div className="rounded-lg border px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{next.toLocaleString()}</div>
      {now !== undefined && <div className={cn('text-xs', now === next ? 'text-muted-foreground' : 'text-warning')}>{now === next ? 'same as now' : `now ${now.toLocaleString()}`}</div>}
    </div>
  );

  return (
    <div className="grid gap-3">
      <h3 className="text-sm font-medium">What will be imported <span className="font-normal text-muted-foreground">(game data of {data.gameDataDate})</span></h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stat('Stable-masters', stables)}
        {stat('All travel NPCs', data.masters.length, current?.npcs.length)}
        {stat('Places', data.locations.length, current?.locations.length)}
        {stat('Routes', data.routes.length, current?.routes.length)}
      </div>
      {diff && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge tone={diff.added ? 'primary' : 'neutral'}>{diff.added} new NPCs</Badge>
          <Badge tone={diff.removed ? 'destructive' : 'neutral'}>{diff.removed} NPCs gone</Badge>
          <Badge tone={diff.renamed ? 'gold' : 'neutral'}>{diff.renamed} renamed or moved</Badge>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Place</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 text-right font-medium">Destinations</th></tr></thead>
          <tbody>
            {sample.map((m) => (
              <tr key={m.id} className="border-b last:border-0">
                <td className="px-3 py-2">{loc.get(m.locationId!) ?? '-'}</td>
                <td className="px-3 py-2">{m.name ?? '-'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{routesBy.get(m.webId) ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
