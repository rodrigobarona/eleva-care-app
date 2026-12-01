import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

type SettingsSectionProps = {
  /** Used for the heading id and as an anchor. */
  id: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
};

/**
 * A settings or form section: title and description on the left third,
 * controls on the right two thirds (stacked on small screens). The layout of
 * the Schedule, Limits and Account pages.
 */
export function SettingsSection({
  id,
  title,
  description,
  children,
  className,
}: SettingsSectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn('grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-3', className)}
    >
      <div>
        <h2
          id={`${id}-title`}
          className="font-serif text-xl font-normal tracking-tight text-eleva-primary"
        >
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-sm leading-6 text-eleva-neutral-900/70">{description}</p>
        ) : null}
      </div>
      <div className="min-w-0 lg:col-span-2">{children}</div>
    </section>
  );
}

/** Stacks settings sections with a divider between each. */
export function SettingsStack({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'space-y-8 [&>*+*]:border-t [&>*+*]:border-eleva-neutral-200 [&>*+*]:pt-8',
        className,
      )}
    >
      {children}
    </div>
  );
}

type FieldRowProps = {
  label: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
};

/** A label + description + control row for read-only or simple settings. */
export function FieldRow({ label, description, htmlFor, children, className }: FieldRowProps) {
  return (
    <div className={cn('space-y-2', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-eleva-neutral-900">
        {label}
      </label>
      {children}
      {description ? <p className="text-xs text-eleva-neutral-900/60">{description}</p> : null}
    </div>
  );
}
