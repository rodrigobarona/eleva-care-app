import { ListSkeleton, StatCardsSkeleton } from '@/components/shared/page';

export default function AdminCampaignsLoading() {
  return (
    <div className="space-y-8" aria-hidden>
      <StatCardsSkeleton count={4} />
      <ListSkeleton rows={6} />
      <ListSkeleton rows={8} />
    </div>
  );
}
