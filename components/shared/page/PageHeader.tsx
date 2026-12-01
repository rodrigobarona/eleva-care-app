import { cn } from '@/lib/utils';
import type { ReactNode } from 'react';

type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons or toggles shown on the right (below the title on small screens). */
  actions?: ReactNode;
  className?: string;
};

/**
 * The title block every expert-app page starts with: serif teal title and a
 * short muted description (the Schedule page design).
 */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div
      className={cn('flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between', className)}
    >
      <div className="min-w-0">
        <h1 className="font-serif text-3xl font-normal tracking-tight text-eleva-primary">
          {title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-2xl text-sm leading-6 text-eleva-neutral-900/70">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

type SectionHeadingProps = {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
  className?: string;
};

/** A heading inside a page (h2), in the same serif style one size down. */
export function SectionHeading({
  title,
  description,
  actions,
  id,
  className,
}: SectionHeadingProps) {
  return (
    <div className={cn('flex items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        <h2 id={id} className="font-serif text-xl font-normal tracking-tight text-eleva-primary">
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-sm leading-6 text-eleva-neutral-900/70">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
