import { BlockSkeleton, PageContainer, PageHeaderSkeleton } from '@/components/shared/page';

export default function IdentityLoading() {
  return (
    <PageContainer width="narrow">
      <PageHeaderSkeleton />
      <BlockSkeleton className="h-72" />
    </PageContainer>
  );
}
