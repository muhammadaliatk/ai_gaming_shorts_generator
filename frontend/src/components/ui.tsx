import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectStatus } from '../types/api';

const STATUS_STYLES: Record<ProjectStatus, string> = {
  DRAFT: 'bg-muted/15 text-muted ring-muted/30',
  QUEUED: 'bg-neon-2/10 text-neon-2 ring-neon-2/30',
  PROCESSING: 'bg-neon/15 text-neon ring-neon/40',
  COMPLETED: 'bg-ok/10 text-ok ring-ok/30',
  FAILED: 'bg-bad/10 text-bad ring-bad/30',
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase ring-1 ${STATUS_STYLES[status]}`}
    >
      {(status === 'PROCESSING' || status === 'QUEUED') && <Loader2 className="size-3 animate-spin" />}
      {status.toLowerCase()}
    </span>
  );
}

type Tone = 'error' | 'warning' | 'info' | 'success';
const TONES: Record<Tone, { cls: string; icon: typeof Info }> = {
  error: { cls: 'border-bad/40 bg-bad/10 text-bad', icon: XCircle },
  warning: { cls: 'border-warn/40 bg-warn/10 text-warn', icon: AlertTriangle },
  info: { cls: 'border-neon-2/30 bg-neon-2/10 text-neon-2', icon: Info },
  success: { cls: 'border-ok/40 bg-ok/10 text-ok', icon: CheckCircle2 },
};

export function Alert({ tone, title, children }: { tone: Tone; title?: string; children?: ReactNode }) {
  const { cls, icon: Icon } = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-3 rounded-xl border p-3.5 text-sm ${cls}`}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className="text-text/85 mt-0.5 break-words">{children}</div>}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <label className="border-line bg-panel-2 hover:border-neon/40 flex cursor-pointer items-center justify-between gap-4 rounded-xl border p-3.5 transition">
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        {description && <span className="text-muted block text-xs">{description}</span>}
      </span>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className={`relative h-6 w-11 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-neon-2 ${
          checked ? 'from-neon to-neon-2 bg-gradient-to-r' : 'bg-line'
        }`}
      >
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
    </label>
  );
}

export function ProgressBar({ value, active }: { value: number; active?: boolean }) {
  return (
    <div className="bg-line h-2.5 w-full overflow-hidden rounded-full" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={`from-neon to-neon-2 h-full rounded-full bg-gradient-to-r transition-[width] duration-500 ${active ? 'progress-shimmer' : ''}`}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="heading text-2xl md:text-3xl">{title}</h1>
        {subtitle && <p className="text-muted mt-1 text-sm">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="text-muted flex items-center justify-center gap-2 py-16 text-sm">
      <Loader2 className="size-5 animate-spin" /> {label ?? 'Loading...'}
    </div>
  );
}
