import { ListSkeleton } from '@/components/shared/page';

export default function AdminInvoicesLoading() {
  return (
    <div className="space-y-8" aria-hidden>
      <ListSkeleton rows={6} />
      <ListSkeleton rows={5} />
      <ListSkeleton rows={8} />
    </div>
  );
}
