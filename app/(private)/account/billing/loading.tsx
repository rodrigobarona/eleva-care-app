import { PageContainer, PageHeaderSkeleton, SettingsSkeleton } from '@/components/shared/page';

export default function BillingLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <SettingsSkeleton sections={4} />
    </PageContainer>
  );
}
