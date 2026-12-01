'use client';

import { cn } from '@/lib/utils';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export type PageTab = {
  label: string;
  href: string;
  /** Overrides the pathname match, e.g. for tabs that differ only by `?view=`. */
  active?: boolean;
  /** Optional count shown after the label. */
  count?: number;
};

type PageTabsProps = {
  tabs: PageTab[];
  /** Accessible name for the tab bar, e.g. "Schedule sections". */
  label: string;
  className?: string;
};

/**
 * Underline tabs that link to routes (the Schedule page's Availability /
 * Limits bar). Each tab is a real link, so the URL is the source of truth and
 * tabs work with back/forward and new tabs.
 */
export function PageTabs({ tabs, label, className }: PageTabsProps) {
  const pathname = usePathname();

  return (
    <nav aria-label={label} className={cn('border-b border-eleva-neutral-200', className)}>
      <div className="-mb-px flex overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.active ?? tab.href === pathname;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-eleva-primary/40',
                isActive
                  ? 'border-eleva-primary text-eleva-primary'
                  : 'border-transparent text-eleva-neutral-900/50 hover:border-eleva-neutral-900/25 hover:text-eleva-neutral-900',
              )}
            >
              {tab.label}
              {tab.count !== undefined ? (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-xs tabular-nums',
                    isActive
                      ? 'bg-eleva-primary/10 text-eleva-primary'
                      : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/60',
                  )}
                >
                  {tab.count}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
