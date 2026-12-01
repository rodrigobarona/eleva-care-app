import { ListSkeleton, PageContainer, PageHeaderSkeleton } from '@/components/shared/page';

export default function EventsLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <ListSkeleton rows={4} />
    </PageContainer>
  );
}
