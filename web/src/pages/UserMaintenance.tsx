import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Inbox, Lock, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { api, ago, cn } from '../lib';
import { Badge, Button, Card, Checkbox, Dialog, Field, Input } from '../ui';
import type { Me } from '../App';

interface PermissionInfo { key: string; group: string; short: string; label: string; description: string }
interface UserRow {
  id: number; rbId: string; username: string; permissions: string[]; disabled: boolean; protected?: boolean; demo?: boolean; created_at: string; last_login_at: string | null;
  status?: string; requestNote?: string | null; requestedAt?: string | null;
}

/** Permissions in their groups, in the server's order. */
function grouped(perms: PermissionInfo[]): [string, PermissionInfo[]][] {
  const m = new Map<string, PermissionInfo[]>();
  for (const p of perms) m.set(p.group, [...(m.get(p.group) ?? []), p]);
  return [...m];
}

/**
 * Users and their permissions. Every action has its own permission, so what you see here depends on yours: ticking a
 * box (Set permissions) saves straight away; Add user, and each part of Edit, show only if you're allowed to use them.
 */
export default function UserMaintenance({ me, onRequestsChanged }: { me: Me; onRequestsChanged?: () => void }) {
  const has = (p: string) => me.permissions.includes(p);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [perms, setPerms] = useState<PermissionInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [requests, setRequests] = useState<UserRow[]>([]);
  const [registration, setRegistration] = useState(true);
  const [defaults, setDefaults] = useState<string[]>([]);
  const [approving, setApproving] = useState<UserRow | null>(null);
  const [deleting, setDeleting] = useState<UserRow | null>(null);
  const groups = useMemo(() => grouped(perms), [perms]);
  const canEdit = ['users.rename', 'users.password', 'users.disable', 'users.delete'].some(has);

  const load = useCallback(async () => {
    try {
      const r = await api<{ users: UserRow[]; permissions: PermissionInfo[]; requests: UserRow[]; registration: boolean; defaultPermissions: string[] }>('/users');
      setUsers(r.users);
      setPerms(r.permissions);
      setRequests(r.requests ?? []);
      setRegistration(r.registration);
      setDefaults(r.defaultPermissions ?? []);
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const say = (text: string) => { setNotice(text); setError(null); window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 3000); };
  const replace = (u: UserRow) => setUsers((list) => list?.map((x) => (x.id === u.id ? u : x)) ?? null);

  async function save(u: UserRow, next: string[]) {
    replace({ ...u, permissions: next });
    try {
      replace(await api<UserRow>(`/users/${u.id}`, { method: 'PATCH', body: { permissions: next } }));
      say(`Saved ${u.username}'s permissions`);
    } catch (e) {
      replace(u);
      setError((e as Error).message);
    }
  }
  async function decline(u: UserRow) {
    try {
      await api(`/users/${u.id}/decline`, { method: 'POST' });
      setRequests((l) => l.filter((x) => x.id !== u.id));
      onRequestsChanged?.();
      say(`Declined ${u.username}'s request`);
    } catch (e) { setError((e as Error).message); void load(); }
  }

  async function setRequestsOpen(on: boolean) {
    setRegistration(on);
    try {
      await api('/settings/registration', { method: 'PUT', body: { enabled: on } });
      say(on ? 'Access requests are on' : 'Access requests are off');
    } catch (e) { setRegistration(!on); setError((e as Error).message); }
  }

  const toggle = (u: UserRow, key: string, on: boolean) => save(u, on ? [...u.permissions, key] : u.permissions.filter((p) => p !== key));
  /** Ticks or clears a whole group at once (keeping your own Set permissions). */
  const toggleGroup = (u: UserRow, list: PermissionInfo[], on: boolean) => {
    const keys = list.map((p) => p.key).filter((k) => on || !(u.id === me.id && k === 'users.permissions'));
    void save(u, on ? [...new Set([...u.permissions, ...keys])] : u.permissions.filter((p) => !keys.includes(p)));
  };

  return (
    <div className="anim-fade mx-auto max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><Users className="size-7 text-gold" />User Maintenance</h1>
          <p className="mt-1 text-muted-foreground">
            {has('users.permissions') ? 'Add users and choose exactly what each one can do. Ticking a box saves straight away.' : 'Users and what each one can do.'}
          </p>
        </div>
        {has('users.add') && <Button onClick={() => setAdding(true)}><Plus className="size-4" />Add user</Button>}
      </div>

      <div className="mt-4 min-h-6 text-sm" aria-live="polite">
        {error ? <span className="text-destructive">{error}</span> : notice && <span className="text-success">{notice}</span>}
      </div>

      {has('users.approve') && (
        <Card className="mt-2 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Inbox className="size-4 text-gold" />Access requests
              {requests.length > 0 && <Badge tone="primary">{requests.length} waiting</Badge>}
            </h2>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <Checkbox checked={registration} onChange={setRequestsOpen} label="Let people request access" />
              Let people request access from the sign-in page
            </label>
          </div>
          {requests.length ? (
            <ul className="divide-y">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {r.username}
                      <span className="font-mono text-xs font-normal text-muted-foreground">{r.rbId}</span>
                      <span className="text-xs font-normal text-muted-foreground">asked {ago(r.requestedAt)}</span>
                    </div>
                    {r.requestNote && <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{r.requestNote}</p>}
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => decline(r)}><X className="size-3.5" />Decline</Button>
                    <Button size="sm" onClick={() => setApproving(r)}><Check className="size-3.5" />Approve…</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              {registration ? 'No requests waiting. New ones show up here.' : 'Requests are off: the sign-in page has no Request access link.'}
            </p>
          )}
        </Card>
      )}

      <Card className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th rowSpan={2} className="border-b px-4 py-2 text-left align-bottom font-medium">User</th>
              {groups.map(([g, list]) => (
                <th key={g} colSpan={list.length} className="border-b border-l px-2 pt-3 pb-1 text-center font-semibold text-foreground">{g}</th>
              ))}
              <th rowSpan={2} className="border-b border-l px-4 py-2 text-left align-bottom font-medium">Last sign-in</th>
              <th rowSpan={2} className="border-b" />
            </tr>
            <tr className="border-b text-xs text-muted-foreground">
              {groups.map(([g, list]) => list.map((p, i) => (
                <th key={p.key} title={`${p.label}: ${p.description}`} className={cn('px-2 pb-2 text-center font-medium whitespace-nowrap', i === 0 && 'border-l')}>{p.short}</th>
              )))}
            </tr>
          </thead>
          <tbody>
            {users?.map((u) => {
              const self = u.id === me.id;
              const guarded = !!u.protected; // keeps every permission; only its owner can rename it or change its password
              return (
                <tr key={u.id} className={cn('border-b last:border-0', u.disabled && 'opacity-60')}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium whitespace-nowrap">
                      {u.username}
                      {self && <Badge tone="gold">You</Badge>}
                      {u.disabled && <Badge tone="destructive">Off</Badge>}
                      {guarded && <span title="Protected account: it keeps every permission, and nobody can turn it off, delete it, or change it for its owner"><Lock className="size-3.5 text-gold" aria-label="Protected" /></span>}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">{u.rbId}</div>
                  </td>
                  {groups.map(([g, list]) => (
                    <Fragment key={g}>
                      {list.map((p, i) => {
                        const locked = guarded || !has('users.permissions') || (self && p.key === 'users.permissions');
                        return (
                          <td key={p.key} className={cn('px-2 py-3 text-center', i === 0 && 'border-l')}>
                            <Checkbox checked={u.permissions.includes(p.key)} onChange={(on) => toggle(u, p.key, on)} disabled={locked}
                              label={`${p.label} for ${u.username}`}
                              title={guarded ? `${u.username} is a protected account: nobody can change its permissions` : !has('users.permissions') ? "You don't have Set permissions" : self && p.key === 'users.permissions' ? "You can't take away your own Set permissions" : p.description} />
                          </td>
                        );
                      })}
                    </Fragment>
                  ))}
                  <td className="border-l px-4 py-3 whitespace-nowrap text-muted-foreground">{u.last_login_at ? ago(u.last_login_at) : 'Never'}</td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    {has('users.permissions') && !guarded && (
                      <GroupMenu groups={groups} user={u} onToggle={toggleGroup} />
                    )}
                    {canEdit && (!guarded || self) && !u.demo && <Button variant="ghost" size="sm" onClick={() => setEditing(u)}><Pencil className="size-3.5" />Edit</Button>}
                    {has('users.delete') && !self && !guarded && (
                      <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" title={`Delete ${u.username}`}
                        aria-label={`Delete ${u.username}`} onClick={() => setDeleting(u)}><Trash2 className="size-3.5" /></Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!users && !error && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
      </Card>

      {groups.length > 0 && (
        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {groups.map(([g, list]) => (
            <div key={g}>
              <h2 className="text-sm font-semibold">{g}</h2>
              <dl className="mt-2 grid gap-1.5 text-sm text-muted-foreground">
                {list.map((p) => <div key={p.key}><dt className="inline font-medium text-foreground">{p.label}:</dt> <dd className="inline">{p.description}</dd></div>)}
              </dl>
            </div>
          ))}
        </div>
      )}

      <AddUser open={adding} groups={groups} canSetPermissions={has('users.permissions')} onClose={() => setAdding(false)}
        onAdded={(u) => { setUsers((l) => [...(l ?? []), u].sort((a, b) => a.username.localeCompare(b.username))); setAdding(false); say(`Added ${u.username}`); }} />
      {approving && (
        <ApproveRequest request={approving} groups={groups} defaults={defaults} canSetPermissions={has('users.permissions')} onClose={() => setApproving(null)}
          onApproved={(u) => {
            setRequests((l) => l.filter((x) => x.id !== u.id));
            setUsers((l) => [...(l ?? []), u].sort((a, b) => a.username.localeCompare(b.username)));
            setApproving(null);
            onRequestsChanged?.();
            say(`Approved ${u.username}`);
          }} />
      )}
      {deleting && (
        <DeleteUser user={deleting} onClose={() => setDeleting(null)}
          onDeleted={(u) => { setUsers((l) => l?.filter((x) => x.id !== u.id) ?? null); setDeleting(null); say(`Deleted ${u.username}`); }} />
      )}
      {editing && (
        <EditUser user={editing} self={editing.id === me.id} has={has} onClose={() => setEditing(null)}
          onSaved={(u) => { replace(u); setEditing(null); say(`Saved ${u.username}`); }}
          onDeleted={(u) => { setUsers((l) => l?.filter((x) => x.id !== u.id) ?? null); setEditing(null); say(`Deleted ${u.username}`); }} />
      )}
    </div>
  );
}

/** Confirms deleting an account. Their past changes stay in the Activity log under their name. */
function DeleteUser({ user, onClose, onDeleted }: { user: UserRow; onClose: () => void; onDeleted: (u: UserRow) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    setBusy(true); setError(null);
    try { await api(`/users/${user.id}`, { method: 'DELETE' }); onDeleted(user); } catch (err) { setError((err as Error).message); setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title={`Delete ${user.username}?`} description={user.rbId}
      footer={<><Button variant="outline" onClick={onClose}>Keep</Button>
        <Button className="bg-destructive hover:bg-destructive/90" loading={busy} onClick={remove}><Trash2 className="size-4" />Delete user</Button></>}>
      <div className="grid gap-3 text-sm">
        <p>This removes the account for good: <span className="font-medium">{user.username}</span> can't sign in again, and the username becomes free.
          What they changed stays in the Activity log. To stop them signing in for now, turn the account off in Edit instead.</p>
        {error && <p className="text-destructive">{error}</p>}
      </div>
    </Dialog>
  );
}

/** A small "All / none" picker per group, so a whole area can be given or taken away in one go. */
function GroupMenu({ groups, user, onToggle }: { groups: [string, PermissionInfo[]][]; user: UserRow; onToggle: (u: UserRow, list: PermissionInfo[], on: boolean) => void }) {
  return (
    <select aria-label={`Give or take away a whole group for ${user.username}`} value=""
      onChange={(e) => {
        const [g, on] = e.target.value.split('|');
        const list = groups.find(([name]) => name === g)?.[1];
        if (list) onToggle(user, list, on === 'on');
      }}
      className="mr-1 h-8 cursor-pointer rounded-md border bg-background px-2 text-xs text-muted-foreground hover:text-foreground">
      <option value="">Whole group…</option>
      {groups.map(([g]) => (
        <optgroup key={g} label={g}>
          <option value={`${g}|on`}>Give all {g}</option>
          <option value={`${g}|off`}>Take away all {g}</option>
        </optgroup>
      ))}
    </select>
  );
}

function PermissionList({ groups, value, onChange }: { groups: [string, PermissionInfo[]][]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid gap-4">
      {groups.map(([g, list]) => {
        const all = list.every((p) => value.includes(p.key));
        return (
          <div key={g}>
            <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <Checkbox checked={all} onChange={(on) => onChange(on ? [...new Set([...value, ...list.map((p) => p.key)])] : value.filter((k) => !list.some((p) => p.key === k)))} />
              {g}
            </label>
            <div className="grid gap-1.5 pl-6">
              {list.map((p) => (
                <label key={p.key} className="flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 hover:bg-muted/50">
                  <span className="mt-0.5"><Checkbox checked={value.includes(p.key)} onChange={(on) => onChange(on ? [...value, p.key] : value.filter((x) => x !== p.key))} /></span>
                  <span>
                    <span className="block text-sm font-medium">{p.label}</span>
                    <span className="block text-xs text-muted-foreground">{p.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AddUser({ open, groups, canSetPermissions, onClose, onAdded }:
  { open: boolean; groups: [string, PermissionInfo[]][]; canSetPermissions: boolean; onClose: () => void; onAdded: (u: UserRow) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [chosen, setChosen] = useState<string[]>(['stablemasters.view']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setUsername(''); setPassword(''); setChosen(['stablemasters.view']); setError(null); } }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { onAdded(await api<UserRow>('/users', { body: { username, password, permissions: canSetPermissions ? chosen : [] } })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Add user" description="They sign in with this username and password. Share the password with them yourself."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="add-user" loading={busy}>Add user</Button></>}>
      <form id="add-user" onSubmit={submit} className="grid gap-4">
        <Field label="Username"><Input autoFocus autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label="Password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {canSetPermissions
          ? <PermissionList groups={groups} value={chosen} onChange={setChosen} />
          : <p className="text-sm text-muted-foreground">The new user starts with no permissions. Someone with Set permissions can give them access.</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}

function EditUser({ user, self, has, onClose, onSaved, onDeleted }:
  { user: UserRow; self: boolean; has: (p: string) => boolean; onClose: () => void; onSaved: (u: UserRow) => void; onDeleted: (u: UserRow) => void }) {
  const [username, setUsername] = useState(user.username);
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(!user.disabled);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canSave = has('users.rename') || has('users.password') || (has('users.disable') && !self);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const body: Record<string, unknown> = {};
      if (has('users.rename') && username.trim() !== user.username) body.username = username;
      if (has('users.password') && password) body.password = password;
      if (has('users.disable') && active === user.disabled) body.disabled = !active;
      onSaved(Object.keys(body).length ? await api<UserRow>(`/users/${user.id}`, { method: 'PATCH', body }) : user);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    try { await api(`/users/${user.id}`, { method: 'DELETE' }); onDeleted(user); } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <Dialog open onClose={onClose} title={`Edit ${user.username}`} description={`${user.rbId}. Set permissions with the boxes in the table.`}
      footer={
        <>
          {!self && has('users.delete') && (confirmDelete
            ? <><span className="mr-auto text-sm text-destructive">Delete {user.username} for good?</span><Button variant="outline" onClick={() => setConfirmDelete(false)}>Keep</Button><Button className="bg-destructive hover:bg-destructive/90" loading={busy} onClick={remove}>Delete</Button></>
            : <Button variant="outline" className="mr-auto border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" />Delete user</Button>)}
          {!confirmDelete && <><Button variant="outline" onClick={onClose}>Cancel</Button>{canSave && <Button type="submit" form="edit-user" loading={busy}>Save</Button>}</>}
        </>
      }>
      <form id="edit-user" onSubmit={submit} className="grid gap-4">
        {has('users.rename') && <Field label="Username"><Input autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>}
        {has('users.password') && (
          <Field label="New password" hint={self ? 'Leave empty to keep your password.' : 'Leave empty to keep their password. Setting one signs them out everywhere.'}>
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {has('users.disable') && (
          <label className="flex items-start gap-3">
            <span className="mt-0.5"><Checkbox checked={active} disabled={self} onChange={setActive} /></span>
            <span>
              <span className="block text-sm font-medium">Account is on</span>
              <span className="block text-xs text-muted-foreground">
                {self ? "You can't turn off your own account." : 'Turning it off signs them out and stops them signing in, without deleting the account.'}
              </span>
            </span>
          </label>
        )}
        <p className="text-xs text-muted-foreground">Added {ago(user.created_at)}.</p>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}

function ApproveRequest({ request, groups, defaults, canSetPermissions, onClose, onApproved }: {
  request: UserRow; groups: [string, PermissionInfo[]][]; defaults: string[]; canSetPermissions: boolean; onClose: () => void; onApproved: (u: UserRow) => void;
}) {
  const [chosen, setChosen] = useState<string[]>(defaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = (k: string) => groups.flatMap(([, l]) => l).find((p) => p.key === k)?.label ?? k;

  async function approve() {
    setBusy(true); setError(null);
    try {
      onApproved(await api<UserRow>(`/users/${request.id}/approve`, { body: canSetPermissions ? { permissions: chosen } : {} }));
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <Dialog open onClose={onClose} title={`Approve ${request.username}`} description={`${request.rbId}. They can sign in as soon as you approve.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={approve}><Check className="size-4" />Approve</Button></>}>
      <div className="grid gap-4">
        {request.requestNote && <blockquote className="rounded-md border-l-2 border-gold/60 bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">{request.requestNote}</blockquote>}
        {canSetPermissions
          ? <PermissionList groups={groups} value={chosen} onChange={setChosen} />
          : <p className="text-sm text-muted-foreground">They'll start with: {defaults.map(label).join(', ') || 'no permissions'}. Someone with Set permissions can change that later.</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </Dialog>
  );
}
