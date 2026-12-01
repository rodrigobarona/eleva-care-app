import { PageContainer, PageHeaderSkeleton, SettingsSkeleton } from '@/components/shared/page';

export default function NotificationsLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton />
      <SettingsSkeleton sections={3} />
    </PageContainer>
  );
}
