import { useState } from 'react';
import { api } from '../lib';
import { Button, Card, Field, Input } from '../ui';

export default function Login({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (setup && password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    setError(null);
    try {
      await api(setup ? '/auth/setup' : '/auth/login', { body: { username, password } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full place-items-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src="/icon.svg" alt="" className="size-12" />
          <div>
            <h1 className="font-serif text-2xl font-semibold tracking-tight">LOTRO Red Book</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {setup ? 'Create the admin account to get started.' : 'Sign in to continue.'}
            </p>
          </div>
        </div>
        <Card className="p-6">
          <form onSubmit={submit} className="grid gap-4">
            <Field label="Username">
              <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <Field label="Password" hint={setup ? 'At least 8 characters.' : undefined}>
              <Input type="password" autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {setup && (
              <Field label="Confirm password">
                <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" loading={busy} className="w-full">{setup ? 'Create account' : 'Sign in'}</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
