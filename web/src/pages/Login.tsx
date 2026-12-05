import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api } from '../lib';
import { Button, Card, Field, Input } from '../ui';

type Mode = 'signin' | 'request' | 'sent';

/**
 * Sign in, create the first account (setup), or ask for an account. A request waits until an admin approves it on
 * User Maintenance; then the person signs in with the username and password they chose here.
 */
export default function Login({ setup, registration, onDone }: { setup: boolean; registration: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState(''); // never shown; bots fill it in
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asking = !setup && mode === 'request';

  function switchTo(m: Mode) {
    setMode(m); setError(null); setPassword(''); setConfirm('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if ((setup || asking) && password !== confirm) return setError("Passwords don't match");
    setBusy(true);
    setError(null);
    try {
      if (asking) {
        await api('/auth/register', { body: { username, password, note, website } });
        setMode('sent');
      } else {
        await api(setup ? '/auth/setup' : '/auth/login', { body: { username, password } });
        onDone();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const subtitle = setup ? 'Create the admin account to get started.'
    : asking ? 'Ask for an account. An admin reviews each request.'
    : mode === 'sent' ? 'Request sent.'
    : 'Sign in to continue.';

  return (
    <div className="grid min-h-full place-items-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <img src="/icon.svg" alt="" className="size-12" />
          <div>
            <h1 className="font-serif text-2xl font-semibold tracking-tight">LOTRO Red Book</h1>
            <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <Card className="p-6">
          {mode === 'sent' ? (
            <div className="grid gap-4 text-sm">
              <p className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                <span>Thanks, <span className="font-medium">{username}</span>. Your request is waiting for an admin to approve it. Once it's approved, sign in with the username and password you just chose.</span>
              </p>
              <Button variant="outline" className="w-full" onClick={() => switchTo('signin')}>Back to sign in</Button>
            </div>
          ) : (
            <form onSubmit={submit} className="grid gap-4">
              <Field label="Username">
                <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
              </Field>
              <Field label="Password" hint={setup || asking ? 'At least 8 characters.' : undefined}>
                <Input type="password" autoComplete={setup || asking ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              {(setup || asking) && (
                <Field label="Confirm password">
                  <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </Field>
              )}
              {asking && (
                <>
                  <Field label="Who are you, and why do you want access?" hint="For example your in-game name and kinship, or the plugin you work on. Up to 500 characters.">
                    <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3}
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none" />
                  </Field>
                  {/* Hidden from people; a bot that fills it in is quietly ignored. */}
                  <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)}
                    className="absolute -left-[9999px] h-0 w-0 opacity-0" />
                </>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" loading={busy} className="w-full">{setup ? 'Create account' : asking ? 'Send request' : 'Sign in'}</Button>
              {!setup && registration && (
                <p className="text-center text-sm text-muted-foreground">
                  {asking
                    ? <>Already have an account? <button type="button" className="cursor-pointer text-primary hover:underline" onClick={() => switchTo('signin')}>Sign in</button></>
                    : <>No account? <button type="button" className="cursor-pointer text-primary hover:underline" onClick={() => switchTo('request')}>Request access</button></>}
                </p>
              )}
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
