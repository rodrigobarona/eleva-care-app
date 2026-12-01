import { BlockSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

export default function AdminTransferLoading() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="space-y-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <BlockSkeleton className="h-80" />
        <BlockSkeleton className="h-80" />
      </div>
      <BlockSkeleton className="h-48" />
    </div>
  );
}
