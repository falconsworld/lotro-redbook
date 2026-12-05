import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api, ago } from '../lib';
import { Badge, Button, Card, Checkbox, Dialog, Field, Input } from '../ui';

interface PermissionInfo { key: string; label: string; description: string }
interface UserRow { id: number; username: string; permissions: string[]; disabled: boolean; created_at: string; last_login_at: string | null }

/** Users and their permissions. Ticking a box in the table saves straight away. */
export default function Admin({ me }: { me: { id: number } }) {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [perms, setPerms] = useState<PermissionInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ users: UserRow[]; permissions: PermissionInfo[] }>('/users');
      setUsers(r.users);
      setPerms(r.permissions);
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const say = (text: string) => { setNotice(text); setError(null); window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 3000); };
  const replace = (u: UserRow) => setUsers((list) => list?.map((x) => (x.id === u.id ? u : x)) ?? null);

  async function toggle(u: UserRow, key: string, on: boolean) {
    const next = on ? [...u.permissions, key] : u.permissions.filter((p) => p !== key);
    replace({ ...u, permissions: next });
    try {
      replace(await api<UserRow>(`/users/${u.id}`, { method: 'PATCH', body: { permissions: next } }));
      say(`Saved ${u.username}'s permissions`);
    } catch (e) {
      replace(u);
      setError((e as Error).message);
    }
  }

  return (
    <div className="anim-fade mx-auto max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><ShieldCheck className="size-7 text-gold" />Admin</h1>
          <p className="mt-1 text-muted-foreground">Add users and choose what each one can do. Ticking a box saves straight away.</p>
        </div>
        <Button onClick={() => setAdding(true)}><Plus className="size-4" />Add user</Button>
      </div>

      <div className="mt-4 min-h-6 text-sm" aria-live="polite">
        {error ? <span className="text-destructive">{error}</span> : notice && <span className="text-success">{notice}</span>}
      </div>

      <Card className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-3 font-medium">User</th>
              {perms.map((p) => <th key={p.key} className="px-3 py-3 text-center font-medium" title={p.description}>{p.label}</th>)}
              <th className="px-4 py-3 font-medium">Last sign-in</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {users?.map((u) => {
              const self = u.id === me.id;
              return (
                <tr key={u.id} className={u.disabled ? 'border-b last:border-0 opacity-60' : 'border-b last:border-0'}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium">
                      {u.username}
                      {self && <Badge tone="gold">You</Badge>}
                      {u.disabled && <Badge tone="destructive">Off</Badge>}
                    </div>
                  </td>
                  {perms.map((p) => {
                    const locked = self && p.key === 'users.manage';
                    return (
                      <td key={p.key} className="px-3 py-3 text-center">
                        <Checkbox checked={u.permissions.includes(p.key)} onChange={(on) => toggle(u, p.key, on)} disabled={locked}
                          label={`${p.label} for ${u.username}`} title={locked ? "You can't take away your own admin access" : p.description} />
                      </td>
                    );
                  })}
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{u.last_login_at ? ago(u.last_login_at) : 'Never'}</td>
                  <td className="px-4 py-3 text-right">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(u)}><Pencil className="size-3.5" />Edit</Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!users && !error && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
      </Card>

      {perms.length > 0 && (
        <div className="mt-6 grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
          {perms.map((p) => <p key={p.key}><span className="font-medium text-foreground">{p.label}:</span> {p.description}</p>)}
        </div>
      )}

      <AddUser open={adding} perms={perms} onClose={() => setAdding(false)}
        onAdded={(u) => { setUsers((l) => [...(l ?? []), u].sort((a, b) => a.username.localeCompare(b.username))); setAdding(false); say(`Added ${u.username}`); }} />
      {editing && (
        <EditUser user={editing} self={editing.id === me.id} onClose={() => setEditing(null)}
          onSaved={(u) => { replace(u); setEditing(null); say(`Saved ${u.username}`); }}
          onDeleted={(u) => { setUsers((l) => l?.filter((x) => x.id !== u.id) ?? null); setEditing(null); say(`Deleted ${u.username}`); }} />
      )}
    </div>
  );
}

function PermissionList({ perms, value, onChange }: { perms: PermissionInfo[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">Permissions</span>
      {perms.map((p) => (
        <label key={p.key} className="flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 hover:bg-muted/50">
          <span className="mt-0.5"><Checkbox checked={value.includes(p.key)} onChange={(on) => onChange(on ? [...value, p.key] : value.filter((x) => x !== p.key))} /></span>
          <span>
            <span className="block text-sm font-medium">{p.label}</span>
            <span className="block text-xs text-muted-foreground">{p.description}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function AddUser({ open, perms, onClose, onAdded }: { open: boolean; perms: PermissionInfo[]; onClose: () => void; onAdded: (u: UserRow) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [chosen, setChosen] = useState<string[]>(['data.view']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setUsername(''); setPassword(''); setChosen(['data.view']); setError(null); } }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { onAdded(await api<UserRow>('/users', { body: { username, password, permissions: chosen } })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Add user" description="They sign in with this username and password. Share the password with them yourself."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="add-user" loading={busy}>Add user</Button></>}>
      <form id="add-user" onSubmit={submit} className="grid gap-4">
        <Field label="Username"><Input autoFocus autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label="Password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <PermissionList perms={perms} value={chosen} onChange={setChosen} />
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}

function EditUser({ user, self, onClose, onSaved, onDeleted }:
  { user: UserRow; self: boolean; onClose: () => void; onSaved: (u: UserRow) => void; onDeleted: (u: UserRow) => void }) {
  const [username, setUsername] = useState(user.username);
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(!user.disabled);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const body: Record<string, unknown> = {};
      if (username.trim() !== user.username) body.username = username;
      if (password) body.password = password;
      if (active === user.disabled) body.disabled = !active;
      onSaved(Object.keys(body).length ? await api<UserRow>(`/users/${user.id}`, { method: 'PATCH', body }) : user);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    try { await api(`/users/${user.id}`, { method: 'DELETE' }); onDeleted(user); } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <Dialog open onClose={onClose} title={`Edit ${user.username}`} description="Set permissions with the boxes in the table."
      footer={
        <>
          {!self && (confirmDelete
            ? <><span className="mr-auto text-sm text-destructive">Delete {user.username} for good?</span><Button variant="outline" onClick={() => setConfirmDelete(false)}>Keep</Button><Button className="bg-destructive hover:bg-destructive/90" loading={busy} onClick={remove}>Delete</Button></>
            : <Button variant="outline" className="mr-auto border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" />Delete user</Button>)}
          {!confirmDelete && <><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="edit-user" loading={busy}>Save</Button></>}
        </>
      }>
      <form id="edit-user" onSubmit={submit} className="grid gap-4">
        <Field label="Username"><Input autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label="New password" hint={self ? 'Leave empty to keep your password.' : 'Leave empty to keep their password. Setting one signs them out everywhere.'}>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <label className="flex items-start gap-3">
          <span className="mt-0.5"><Checkbox checked={active} disabled={self} onChange={setActive} /></span>
          <span>
            <span className="block text-sm font-medium">Account is on</span>
            <span className="block text-xs text-muted-foreground">
              {self ? "You can't turn off your own account." : 'Turning it off signs them out and stops them signing in, without deleting the account.'}
            </span>
          </span>
        </label>
        <p className="text-xs text-muted-foreground">Added {ago(user.created_at)}.</p>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}
