import { ListSkeleton } from '@/components/shared/page';
import { Skeleton } from '@/components/ui/skeleton';

export default function AdminCategoriesLoading() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="flex justify-end">
        <Skeleton className="h-9 w-36" />
      </div>
      <ListSkeleton rows={6} />
    </div>
  );
}
