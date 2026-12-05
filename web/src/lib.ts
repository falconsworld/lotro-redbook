import { useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('redbook:signed-out'));
  if (!res.ok) throw new ApiError(data.error ?? `${res.status} ${res.statusText}`, res.status);
  return data as T;
}

export function useHashRoute(): [string, (to: string) => void] {
  const get = () => window.location.hash.replace(/^#/, '') || '/';
  const [route, setRoute] = useState(get);
  useEffect(() => {
    const on = () => setRoute(get());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (to) => { window.location.hash = to; }];
}

export const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** "just now", "5 min ago", "3 d ago"... */
export function ago(d: string | null | undefined): string {
  if (!d) return '-';
  let v = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (v < 60) return 'just now';
  v /= 60;
  for (const [n, label] of [[60, 'min'], [24, 'h'], [30, 'd'], [12, 'mo'], [Infinity, 'y']] as const) {
    if (v < n) return `${Math.floor(v)} ${label} ago`;
    v /= n;
  }
  return '';
}
