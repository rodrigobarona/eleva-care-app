import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

export type StatusTone = 'success' | 'warning' | 'info' | 'danger' | 'neutral';

const TONE_CLASSES: Record<StatusTone, string> = {
  success: 'bg-eleva-success/10 text-eleva-success',
  warning: 'bg-eleva-warning/10 text-eleva-warning',
  info: 'bg-eleva-primary/10 text-eleva-primary',
  danger: 'bg-eleva-danger/10 text-eleva-danger',
  neutral: 'bg-eleva-neutral-900/5 text-eleva-neutral-900/70',
};

const DOT_CLASSES: Record<StatusTone, string> = {
  success: 'bg-eleva-success',
  warning: 'bg-eleva-warning',
  info: 'bg-eleva-primary',
  danger: 'bg-eleva-danger',
  neutral: 'bg-eleva-neutral-900/40',
};

type StatusBadgeProps = {
  tone: StatusTone;
  children: ReactNode;
  /** A small dot before the label, for live states ("Published", "Paid out"). */
  dot?: boolean;
  className?: string;
};

/**
 * Status pill with semantic tones mapped to the Eleva palette. Use it instead
 * of raw green/amber/blue/red classes so every status looks the same.
 */
export function StatusBadge({ tone, children, dot, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {dot ? <span className={cn('size-1.5 rounded-full', DOT_CLASSES[tone])} aria-hidden /> : null}
      {children}
    </span>
  );
}
