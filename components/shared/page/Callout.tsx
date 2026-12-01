import { cn } from '@/lib/utils';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type CalloutTone = 'info' | 'success' | 'warning' | 'danger';

const TONES: Record<CalloutTone, { box: string; icon: string; Icon: LucideIcon }> = {
  info: {
    box: 'border-eleva-primary/20 bg-eleva-primary/5',
    icon: 'text-eleva-primary',
    Icon: Info,
  },
  success: {
    box: 'border-eleva-success/20 bg-eleva-success/5',
    icon: 'text-eleva-success',
    Icon: CheckCircle2,
  },
  warning: {
    box: 'border-eleva-warning/25 bg-eleva-warning/5',
    icon: 'text-eleva-warning',
    Icon: AlertTriangle,
  },
  danger: {
    box: 'border-eleva-danger/20 bg-eleva-danger/5',
    icon: 'text-eleva-danger',
    Icon: AlertCircle,
  },
};

type CalloutProps = {
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  /** Replaces the tone's default icon. */
  icon?: LucideIcon;
  /** Buttons shown on the right (below on small screens). */
  action?: ReactNode;
  className?: string;
};

/**
 * A tinted message box (tips, warnings, "ready to go live"). Replaces the raw
 * blue/green/amber boxes and shadcn Alert in the expert app.
 */
export function Callout({ tone = 'info', title, children, icon, action, className }: CalloutProps) {
  const { box, icon: iconClass, Icon: DefaultIcon } = TONES[tone];
  const Icon = icon ?? DefaultIcon;

  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={cn(
        'flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-center',
        box,
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon className={cn('mt-0.5 size-4 shrink-0', iconClass)} aria-hidden />
        <div className="min-w-0 text-sm">
          {title ? <p className="font-medium text-eleva-neutral-900">{title}</p> : null}
          {children ? (
            <div className={cn('text-eleva-neutral-900/70', title && 'mt-0.5')}>{children}</div>
          ) : null}
        </div>
      </div>
      {action ? <div className="flex shrink-0 gap-2 sm:ml-4">{action}</div> : null}
    </div>
  );
}
