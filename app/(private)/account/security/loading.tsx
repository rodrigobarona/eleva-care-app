import { PageContainer, PageHeaderSkeleton, SettingsSkeleton } from '@/components/shared/page';

export default function SecurityLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <SettingsSkeleton sections={5} />
    </PageContainer>
  );
}
