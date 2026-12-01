import { ListSkeleton, PageContainer, PageHeaderSkeleton } from '@/components/shared/page';

/** Shown instantly on navigation while a private page loads on the server. */
export default function PrivateLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <ListSkeleton />
    </PageContainer>
  );
}
