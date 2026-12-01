import { cn } from '@/lib/utils';
import type { HTMLAttributes, ReactNode } from 'react';

type PanelProps = HTMLAttributes<HTMLDivElement> & {
  /** Rows separated by dividers (lists); otherwise a padded box. */
  variant?: 'list' | 'box';
};

/**
 * The flat white bordered panel of the Schedule page. Use it instead of
 * shadcn `Card` in the expert app (Card is tinted and has a shadow).
 */
export function Panel({ variant = 'box', className, ...props }: PanelProps) {
  return (
    <div
      className={cn(
        'rounded-lg border border-eleva-neutral-200 bg-white',
        variant === 'list' ? 'divide-y divide-eleva-neutral-200' : 'p-4 sm:p-6',
        className,
      )}
      {...props}
    />
  );
}

/** One row of a list panel. */
export function PanelRow({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex items-center gap-4 px-4 py-3', className)} {...props} />;
}

type PanelHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

/** Title row at the top of a panel (sans, smaller than section headings). */
export function PanelHeader({ title, description, actions, className }: PanelHeaderProps) {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-eleva-neutral-900">{title}</h3>
        {description ? (
          <p className="mt-0.5 text-sm text-eleva-neutral-900/60">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
