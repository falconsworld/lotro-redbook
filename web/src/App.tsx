import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Import, LogOut, Moon, ScrollText, Sun, Users, Waypoints, type LucideIcon } from 'lucide-react';
import { api, cn, useHashRoute } from './lib';
import Login from './pages/Login';
import Welcome from './pages/Welcome';
import UserMaintenance from './pages/UserMaintenance';
import Activity from './pages/Activity';
import Travel from './pages/Travel';
import Importers from './pages/Importers';

export interface Me { id: number; username: string; permissions: string[]; sessionId?: string }
interface Auth { needsSetup: boolean; user: Me | null; version: string; registration?: boolean; pendingRequests?: number }

export default function App() {
  const [auth, setAuth] = useState<Auth | null>(null);
  const loadAuth = useCallback(() => api<Auth>('/auth/state').then(setAuth).catch(() => setAuth({ needsSetup: false, user: null, version: '' })), []);
  useEffect(() => {
    void loadAuth();
    const out = () => setAuth((a) => (a ? { ...a, user: null } : a));
    window.addEventListener('redbook:signed-out', out);
    return () => window.removeEventListener('redbook:signed-out', out);
  }, [loadAuth]);

  if (!auth) return null;
  if (!auth.user) return <Login setup={auth.needsSetup} registration={!!auth.registration} onDone={loadAuth} />;
  return <Shell user={auth.user} version={auth.version} pending={auth.pendingRequests ?? 0} onPendingChange={loadAuth} onSignOut={async () => { await api('/auth/logout', { method: 'POST' }); void loadAuth(); }} />;
}

const USER_PERMS = ['users.view', 'users.add', 'users.approve', 'users.rename', 'users.password', 'users.disable', 'users.delete', 'users.permissions'];
const LOG_PERMS = ['logs.data', 'logs.users', 'logs.signins'];

// New sections of the book get a line here and a case in Shell's page switch. A section with `perms` shows only to
// users who have at least one of them.
export interface Section { to: string; label: string; icon: LucideIcon; description: string; perms?: string[] }
const NAV: Section[] = [
  { to: '/', label: 'Welcome', icon: BookOpen, description: 'What the Red Book is.' },
  { to: '/stable-masters', label: 'Stable-masters', icon: Waypoints, perms: ['stablemasters.view'], description: 'Every stable-master and travel NPC, where they stand, and where they can send you. Export for plugins.' },
  { to: '/importers', label: 'Importers', icon: Import, perms: ['stablemasters.import'], description: "Fill the Red Book from the game's own data files." },
  { to: '/user-maintenance', label: 'User Maintenance', icon: Users, perms: USER_PERMS, description: 'Add users and choose exactly what each one can do.' },
  { to: '/activity', label: 'Activity log', icon: ScrollText, perms: LOG_PERMS, description: 'Every change to the Red Book and who made it.' },
];
const OLD_ROUTES: Record<string, string> = { '/admin': '/user-maintenance' };

function Shell({ user, version, pending, onPendingChange, onSignOut }: { user: Me; version: string; pending: number; onPendingChange: () => void; onSignOut: () => void }) {
  const [route, go] = useHashRoute();
  const nav = NAV.filter((n) => !n.perms || n.perms.some((p) => user.permissions.includes(p)));
  const page = nav.find((n) => n.to === (OLD_ROUTES[route] ?? route))?.to ?? '/';
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggleTheme = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try { localStorage.setItem('redbook-theme', next ? 'dark' : 'light'); } catch {}
    setDark(next);
  };

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-sidebar md:flex">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <img src="/icon.svg" alt="" className="size-7" />
          <span className="font-serif text-lg font-semibold tracking-tight">Red Book</span>
        </div>
        <nav className="grid gap-0.5 px-2">
          {nav.map(({ to, label, icon: Icon }) => (
            <button key={to} onClick={() => go(to)}
              className={cn('flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-3 text-sm transition-colors',
                page === to ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
              <Icon className="size-4" />
              {label}
              {to === '/user-maintenance' && pending > 0 && (
                <span title={`${pending} access request${pending === 1 ? '' : 's'} waiting`} className="ml-auto rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">{pending}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="mt-auto border-t p-3 text-xs text-muted-foreground">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate" title={user.sessionId ? `${user.username}, session ${user.sessionId}` : user.username}>{user.username}{user.sessionId && <span className="ml-1.5 font-mono text-xs text-muted-foreground">{user.sessionId}</span>}</span>
            <div className="flex gap-1">
              <IconButton label={dark ? 'Light theme' : 'Dark theme'} onClick={toggleTheme}>{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</IconButton>
              <IconButton label="Sign out" onClick={onSignOut}><LogOut className="size-4" /></IconButton>
            </div>
          </div>
          {version && <div className="mt-2">v{version}</div>}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b px-4 py-3 md:hidden">
          <span className="flex items-center gap-2 font-serif font-semibold"><img src="/icon.svg" alt="" className="size-6" />Red Book</span>
          <div className="flex gap-1">
            {nav.map(({ to, label, icon: Icon }) => <IconButton key={to} label={label} onClick={() => go(to)}><Icon className={cn('size-4', page === to && 'text-foreground')} /></IconButton>)}
            <IconButton label={dark ? 'Light theme' : 'Dark theme'} onClick={toggleTheme}>{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</IconButton>
            <IconButton label="Sign out" onClick={onSignOut}><LogOut className="size-4" /></IconButton>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-6 md:p-10">
          {page === '/user-maintenance' ? <UserMaintenance me={user} onRequestsChanged={onPendingChange} />
            : page === '/activity' ? <Activity />
            : page === '/stable-masters' ? <Travel me={user} />
            : page === '/importers' ? <Importers me={user} />
            : <Welcome username={user.username} sections={nav.filter((n) => n.to !== '/')} go={go} />}
        </main>
      </div>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={label} aria-label={label} onClick={onClick}
      className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
      {children}
    </button>
  );
}
