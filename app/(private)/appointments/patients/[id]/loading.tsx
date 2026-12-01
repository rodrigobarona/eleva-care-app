import { ListSkeleton, PageContainer, PageHeaderSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

/** A client: back link, header, four stats, then the sessions. */
export default function ClientLoading() {
  return (
    <PageContainer>
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-4 w-24" />
        <PageHeaderSkeleton withAction />
      </div>
      {/* Same grid as the client page's stats (StatCardsSkeleton is three across). */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="space-y-2 rounded-lg border border-eleva-neutral-200 p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-6 w-32" />
        <ListSkeleton rows={2} />
        <ListSkeleton rows={3} />
      </div>
    </PageContainer>
  );
}
