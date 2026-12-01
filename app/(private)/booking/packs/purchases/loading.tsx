import {
  ListSkeleton,
  PageContainer,
  PageHeaderSkeleton,
  TabsSkeleton,
} from '@/components/shared/page';

export default function PackPurchasesLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <TabsSkeleton count={2} />
      <ListSkeleton rows={3} />
    </PageContainer>
  );
}
