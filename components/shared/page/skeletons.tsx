import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Loading placeholders shaped like the shared page parts, for `loading.tsx`
 * files and `<Suspense>` fallbacks. Keep the shapes close to the real page so
 * nothing jumps when the content arrives.
 */

export function PageHeaderSkeleton({ withAction }: { withAction?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4" aria-hidden>
      <div className="space-y-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {withAction ? <Skeleton className="h-9 w-32" /> : null}
    </div>
  );
}

export function TabsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="flex gap-6 border-b border-eleva-neutral-200 pb-3" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} className="h-4 w-20" />
      ))}
    </div>
  );
}

/** A list panel with rows (events, packs, clients, bookings). */
export function ListSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div
      className={cn(
        'divide-y divide-eleva-neutral-200 rounded-lg border border-eleva-neutral-200',
        className,
      )}
      aria-hidden
    >
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-4 py-4">
          <Skeleton className="size-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-8 w-20" />
        </div>
      ))}
    </div>
  );
}

/** Settings sections: title on the left third, a panel on the right. */
export function SettingsSkeleton({ sections = 3 }: { sections?: number }) {
  return (
    <div
      className="space-y-8 [&>*+*]:border-t [&>*+*]:border-eleva-neutral-200 [&>*+*]:pt-8"
      aria-hidden
    >
      {Array.from({ length: sections }, (_, index) => (
        <div key={index} className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-3">
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-56 max-w-full" />
          </div>
          <div className="space-y-4 rounded-lg border border-eleva-neutral-200 p-4 lg:col-span-2">
            <Skeleton className="h-4 w-1/4" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-9 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A row of summary cards (dashboard, earnings). */
export function StatCardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-3 rounded-lg border border-eleva-neutral-200 p-5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-3 w-40" />
        </div>
      ))}
    </div>
  );
}

/** A single block placeholder (a chart or a big panel). */
export function BlockSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn('h-64 w-full rounded-lg', className)} aria-hidden />;
}
