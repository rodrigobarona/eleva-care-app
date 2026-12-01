import { PageContainer, PageHeaderSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

/** Setup guide: header, then the list of six steps. */
export default function SetupLoading() {
  return (
    <PageContainer width="narrow">
      <PageHeaderSkeleton withAction />
      <div
        className="divide-y divide-eleva-neutral-200 rounded-lg border border-eleva-neutral-200"
        aria-hidden
      >
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex items-center gap-4 px-4 py-4">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-3 w-72 max-w-full" />
            </div>
            <Skeleton className="h-9 w-28" />
          </div>
        ))}
      </div>
    </PageContainer>
  );
}
