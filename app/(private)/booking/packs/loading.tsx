import {
  ListSkeleton,
  PageContainer,
  PageHeaderSkeleton,
  TabsSkeleton,
} from '@/components/shared/page';

export default function PacksLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <TabsSkeleton count={2} />
      <ListSkeleton rows={4} />
    </PageContainer>
  );
}
