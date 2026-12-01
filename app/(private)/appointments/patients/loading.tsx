import { ListSkeleton, PageContainer, PageHeaderSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

/** Clients: header, search and filters, then the list. */
export default function ClientsLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <div className="space-y-4" aria-hidden>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Skeleton className="h-9 w-full lg:max-w-sm" />
          <div className="flex flex-1 items-center justify-between gap-3">
            <div className="flex gap-1.5">
              <Skeleton className="h-8 w-16 rounded-full" />
              <Skeleton className="h-8 w-24 rounded-full" />
            </div>
            <Skeleton className="h-8 w-36" />
          </div>
        </div>
        <ListSkeleton rows={6} />
      </div>
    </PageContainer>
  );
}
