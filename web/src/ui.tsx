import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect } from 'react';
import { Loader2, X } from 'lucide-react';
import { cn } from './lib';

type Variant = 'default' | 'secondary' | 'outline' | 'ghost';
const variants: Record<Variant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm',
  secondary: 'bg-muted text-foreground hover:bg-muted/70',
  outline: 'border bg-card hover:bg-muted',
  ghost: 'hover:bg-muted text-muted-foreground hover:text-foreground',
};

export function Button({ variant = 'default', size = 'md', loading, className, children, disabled, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'icon'; loading?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 disabled:pointer-events-none',
        size === 'sm' ? 'h-8 px-3 text-xs' : size === 'icon' ? 'h-8 w-8' : 'h-9 px-4',
        variants[variant], className)}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('rounded-xl border bg-card shadow-sm', className)}>{children}</div>;
}

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={cn('h-9 w-full rounded-md border bg-background px-3 text-sm placeholder:text-muted-foreground/70',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40', className)}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

type Tone = 'neutral' | 'primary' | 'gold' | 'success' | 'destructive';
const tones: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground border-transparent',
  primary: 'bg-primary/12 text-primary border-primary/25',
  gold: 'bg-gold/12 text-gold border-gold/25',
  success: 'bg-success/12 text-success border-success/25',
  destructive: 'bg-destructive/12 text-destructive border-destructive/25',
};
export function Badge({ tone = 'neutral', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>;
}

export function Checkbox({ checked, onChange, disabled, label, title }:
  { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string; title?: string }) {
  return (
    <input type="checkbox" aria-label={label} title={title} checked={checked} disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      className="size-4 cursor-pointer rounded accent-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50" />
  );
}

const DIALOG_WIDTH = { md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-5xl' };

/** A modal window. `closeOnBackdrop` false keeps a stray click outside from closing it (Esc, X and Cancel still do). */
export function Dialog({ open, onClose, title, description, children, footer, size = 'md', closeOnBackdrop = true }:
  { open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode;
    size?: keyof typeof DIALOG_WIDTH; closeOnBackdrop?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="anim-fade fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={closeOnBackdrop ? onClose : undefined}>
      <div className={cn('flex max-h-[90vh] w-full flex-col rounded-xl border bg-card shadow-2xl', DIALOG_WIDTH[size])} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
        </div>
        <div className="overflow-y-auto px-5 pb-5">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}
