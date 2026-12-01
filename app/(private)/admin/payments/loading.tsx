import { ListSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

export default function AdminPaymentsLoading() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="space-y-2 rounded-lg border border-eleva-neutral-200 p-4">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-7 w-10" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <Skeleton className="h-9 w-44" />
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-9 w-44" />
        <Skeleton className="h-9 w-44" />
      </div>
      <ListSkeleton rows={10} />
    </div>
  );
}
