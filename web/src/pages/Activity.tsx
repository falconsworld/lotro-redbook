import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ScrollText, Search } from 'lucide-react';
import { api, ago, cn } from '../lib';
import { Badge, Button, Card, Input } from '../ui';

interface Event {
  id: number; logNo: string; at: string; userId: number | null; username: string; action: string; summary: string; sessionId: string | null;
  details: Record<string, unknown>; kind: string; added: number; changed: number; removed: number;
}
interface Change { id: number; table: string; rbId: string; label: string | null; op: 'added' | 'changed' | 'removed'; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
interface LogPage { events: Event[]; more: boolean; kinds: string[]; people: string[] }

const KIND_LABEL: Record<string, string> = { 'logs.data': 'Data', 'logs.users': 'Users', 'logs.signins': 'Sign-ins' };
const KIND_TONE: Record<string, 'primary' | 'gold' | 'neutral'> = { 'logs.data': 'primary', 'logs.users': 'gold', 'logs.signins': 'neutral' };
const TABLE_LABEL: Record<string, string> = { users: 'User', travel_locations: 'Place', travel_npcs: 'Travel NPC', travel_routes: 'Route' };
const FIELD_LABEL: Record<string, string> = {
  allow_paper_items: 'paper items allowed', must_be_discovered: 'must be discovered', location_id: 'place', web_id: 'travel web',
  from_location_id: 'from', to_location_id: 'to', route_id: 'route', cost_copper: 'cost (copper)', min_level: 'minimum level',
  created_at: 'added', disabled: 'turned off',
};

const when = (d: string) => new Date(d).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const show = (v: unknown): string => v === null || v === undefined ? '-' : Array.isArray(v) ? (v.length ? v.join(', ') : '(none)') : typeof v === 'object' ? JSON.stringify(v) : String(v);

/**
 * Everything anyone has done: sign-ins, user changes, imports and any other change to a record, newest first. Open an
 * event to see each record it added, changed or removed. What you see depends on your Activity log permissions.
 */
export default function Activity() {
  const [page, setPage] = useState<LogPage | null>(null);
  const [kind, setKind] = useState('');
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // Search as you type, a moment after you stop.
  useEffect(() => { const t = window.setTimeout(() => setSearch(q.trim()), 300); return () => window.clearTimeout(t); }, [q]);

  const url = useCallback((before?: number) => {
    const p = new URLSearchParams();
    if (kind) p.set('kind', kind);
    if (who) p.set('who', who);
    if (search) p.set('q', search);
    if (before) p.set('before', String(before));
    return `/logs?${p}`;
  }, [kind, who, search]);

  useEffect(() => {
    let live = true;
    api<LogPage>(url()).then((r) => { if (live) { setPage(r); setError(null); } }, (e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [url]);

  async function more() {
    if (!page?.events.length) return;
    setLoadingMore(true);
    try {
      const r = await api<LogPage>(url(page.events.at(-1)!.id));
      setPage({ ...r, events: [...page.events, ...r.events] });
    } catch (e) { setError((e as Error).message); } finally { setLoadingMore(false); }
  }

  const select = 'h-9 cursor-pointer rounded-md border bg-background px-3 text-sm';

  return (
    <div className="anim-fade mx-auto max-w-6xl">
      <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><ScrollText className="size-7 text-gold" />Activity log</h1>
      <p className="mt-1 text-muted-foreground">
        Everything done in the Red Book, who did it and from which session, newest first. Click a session ID to see everything that
        sign-in did, which tells apart people sharing one account. Open an entry to see each record it touched. Nobody can edit or delete this log.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, or type a record's RB number, an entry number (L…) or a session ID (S-…)" className="pl-9" />
        </div>
        {(page?.kinds.length ?? 0) > 1 && (
          <select aria-label="Kind of activity" value={kind} onChange={(e) => setKind(e.target.value)} className={select}>
            <option value="">All activity</option>
            {page!.kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        )}
        <select aria-label="Who" value={who} onChange={(e) => setWho(e.target.value)} className={select}>
          <option value="">Everyone</option>
          {page?.people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}

      <Card className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-8" />
              <th className="px-3 py-3 font-medium">Entry</th>
              <th className="px-3 py-3 font-medium">When</th>
              <th className="px-3 py-3 font-medium">Who</th>
              <th className="px-3 py-3 font-medium">Session</th>
              <th className="px-3 py-3 font-medium">What</th>
              <th className="px-3 py-3 text-right font-medium">Records</th>
            </tr>
          </thead>
          <tbody>
            {page?.events.map((e) => {
              const n = e.added + e.changed + e.removed;
              const isOpen = open === e.id;
              return (
                <EventRow key={e.id} e={e} n={n} isOpen={isOpen} onToggle={() => setOpen(isOpen ? null : e.id)} onRecord={(rb) => { setQ(rb); setOpen(null); }}
                  onSession={(sid) => { setQ(sid); setOpen(null); }} />
              );
            })}
          </tbody>
        </table>
        {page && !page.events.length && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
        {!page && !error && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
      </Card>
      {page?.more && <div className="mt-4 text-center"><Button variant="outline" loading={loadingMore} onClick={more}>Show older</Button></div>}
    </div>
  );
}

function EventRow({ e, n, isOpen, onToggle, onRecord, onSession }:
  { e: Event; n: number; isOpen: boolean; onToggle: () => void; onRecord: (rb: string) => void; onSession: (sid: string) => void }) {
  const agent = typeof e.details?.userAgent === 'string' ? e.details.userAgent : undefined;
  return (
    <>
      <tr onClick={n ? onToggle : undefined} className={cn('border-b', n > 0 && 'cursor-pointer hover:bg-muted/40', isOpen && 'bg-muted/40')}>
        <td className="pl-3 text-muted-foreground">{n ? (isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />) : null}</td>
        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-muted-foreground">{e.logNo}</td>
        <td className="px-3 py-2.5 whitespace-nowrap" title={when(e.at)}>
          <div>{when(e.at)}</div>
          <div className="text-xs text-muted-foreground">{ago(e.at)}</div>
        </td>
        <td className="px-3 py-2.5 whitespace-nowrap">
          <div className="font-medium">{e.username}</div>
        </td>
        <td className="px-3 py-2.5 whitespace-nowrap">
          {e.sessionId ? (
            <button type="button" title={`Show everything session ${e.sessionId} did${agent ? `\n${agent}` : ''}`}
              onClick={(ev) => { ev.stopPropagation(); onSession(e.sessionId!); }}
              className="cursor-pointer font-mono text-xs text-primary hover:underline">{e.sessionId}</button>
          ) : <span className="text-xs text-muted-foreground">-</span>}
        </td>
        <td className="px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={KIND_TONE[e.kind]}>{KIND_LABEL[e.kind]}</Badge>
            <span className={cn(e.action.endsWith('_failed') || e.action.endsWith('_refused') ? 'text-destructive' : '')}>{e.summary}</span>
          </div>
        </td>
        <td className="px-3 py-2.5 text-right text-xs whitespace-nowrap tabular-nums">
          {e.added > 0 && <span className="text-success">+{e.added.toLocaleString()} </span>}
          {e.changed > 0 && <span className="text-warning">~{e.changed.toLocaleString()} </span>}
          {e.removed > 0 && <span className="text-destructive">−{e.removed.toLocaleString()}</span>}
          {!n && <span className="text-muted-foreground">-</span>}
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b bg-muted/20">
          <td />
          <td colSpan={6} className="px-3 pt-2 pb-4"><Changes e={e} onRecord={onRecord} /></td>
        </tr>
      )}
    </>
  );
}

function Changes({ e, onRecord }: { e: Event; onRecord: (rb: string) => void }) {
  const [op, setOp] = useState('');
  const [list, setList] = useState<Change[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setList(null);
    api<{ changes: Change[]; more: boolean }>(`/logs/${e.id}/changes${op ? `?op=${op}` : ''}`)
      .then((r) => { setList(r.changes); setMore(r.more); }, (err) => setError((err as Error).message));
  }, [e.id, op]);

  async function loadMore() {
    const r = await api<{ changes: Change[]; more: boolean }>(`/logs/${e.id}/changes?offset=${list?.length ?? 0}${op ? `&op=${op}` : ''}`);
    setList([...(list ?? []), ...r.changes]);
    setMore(r.more);
  }

  const tabs = [['', 'All'], ['added', `Added (${e.added})`], ['changed', `Changed (${e.changed})`], ['removed', `Removed (${e.removed})`]].filter(([k]) => !k || e[k as 'added'] > 0);

  return (
    <div>
      {tabs.length > 2 && (
        <div className="mb-2 flex gap-1">
          {tabs.map(([k, label]) => (
            <button key={k} onClick={() => setOp(k)}
              className={cn('cursor-pointer rounded-md px-2.5 py-1 text-xs', op === k ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-muted')}>{label}</button>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!list && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      <div className="grid gap-1">
        {list?.map((c) => (
          <div key={c.id} className="grid grid-cols-[6.5rem_6rem_minmax(8rem,14rem)_1fr] items-start gap-3 border-b border-dashed py-1.5 text-xs">
            <button onClick={() => onRecord(c.rbId)} title="Show this record's history" className="cursor-pointer text-left font-mono text-primary hover:underline">{c.rbId}</button>
            <span className={cn(c.op === 'added' ? 'text-success' : c.op === 'removed' ? 'text-destructive' : 'text-warning')}>
              {TABLE_LABEL[c.table] ?? c.table} {c.op}
            </span>
            <span className="truncate font-medium" title={c.label ?? ''}>{c.label ?? '-'}</span>
            <Diff c={c} />
          </div>
        ))}
      </div>
      {more && <Button variant="ghost" size="sm" className="mt-2" onClick={loadMore}>Show more</Button>}
    </div>
  );
}

/** What changed: old → new for each field, or the record's fields when it was added or removed. */
function Diff({ c }: { c: Change }) {
  const fields = c.op === 'changed' ? Object.keys(c.after ?? {}) : Object.keys((c.op === 'added' ? c.after : c.before) ?? {});
  return (
    <span className="grid gap-0.5 text-muted-foreground">
      {fields.map((k) => {
        const label = FIELD_LABEL[k] ?? k.replace(/_/g, ' ');
        if (c.op !== 'changed') return <span key={k}><span className="text-foreground/80">{label}:</span> {show((c.after ?? c.before)![k])}</span>;
        const b = c.before?.[k], a = c.after?.[k];
        if (Array.isArray(a) && Array.isArray(b)) {
          // Lists (permissions): just what was given and taken away.
          const plus = a.filter((x) => !b.includes(x)), minus = b.filter((x) => !a.includes(x));
          return (
            <span key={k}><span className="text-foreground/80">{label}:</span>
              {plus.map((x) => <span key={`+${x}`} className="ml-1.5 text-success">+{String(x)}</span>)}
              {minus.map((x) => <span key={`-${x}`} className="ml-1.5 text-destructive">−{String(x)}</span>)}
            </span>
          );
        }
        return <span key={k}><span className="text-foreground/80">{label}:</span> <s className="opacity-70">{show(b)}</s> → <span className="text-foreground">{show(a)}</span></span>;
      })}
    </span>
  );
}
