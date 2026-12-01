import {
  ListSkeleton,
  PageContainer,
  PageHeaderSkeleton,
  TabsSkeleton,
} from '@/components/shared/page';

/** Bookings: header, Today / Upcoming / Past / All tabs, then the list. */
export default function BookingsLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <div className="space-y-6">
        <TabsSkeleton count={4} />
        <ListSkeleton rows={4} />
      </div>
    </PageContainer>
  );
}
