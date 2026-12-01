import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type EmptyStateProps = {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  /** Buttons (one primary, optionally one outline). */
  action?: ReactNode;
  /**
   * `panel`: a dashed box for an empty page or list (first-run states).
   * `inline`: one muted line inside a panel or section ("No blocked dates yet.").
   */
  variant?: 'panel' | 'inline';
  className?: string;
};

/** The one empty state for the expert app. */
export function EmptyState({
  title,
  description,
  icon: Icon,
  action,
  variant = 'panel',
  className,
}: EmptyStateProps) {
  if (variant === 'inline') {
    return (
      <div className={cn('px-4 py-6 text-center', className)}>
        <p className="text-sm text-eleva-neutral-900/60">{title}</p>
        {description ? (
          <p className="mt-1 text-xs text-eleva-neutral-900/50">{description}</p>
        ) : null}
        {action ? <div className="mt-3 flex justify-center gap-2">{action}</div> : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-col items-center rounded-lg border border-dashed border-eleva-neutral-200 px-6 py-12 text-center',
        className,
      )}
    >
      {Icon ? (
        <span className="mb-4 flex size-12 items-center justify-center rounded-full bg-eleva-primary/10 text-eleva-primary">
          <Icon className="size-6" aria-hidden />
        </span>
      ) : null}
      <h2 className="font-serif text-lg font-normal text-eleva-primary">{title}</h2>
      {description ? (
        <p className="mt-1 max-w-sm text-sm leading-6 text-eleva-neutral-900/70">{description}</p>
      ) : null}
      {action ? (
        <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row">{action}</div>
      ) : null}
    </div>
  );
}
