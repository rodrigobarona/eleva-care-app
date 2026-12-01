import { PageContainer, PageHeaderSkeleton, SettingsSkeleton } from '@/components/shared/page';

/** Profile page: header with the publish toggle, then the four form sections. */
export default function ProfileLoading() {
  return (
    <PageContainer>
      <PageHeaderSkeleton withAction />
      <SettingsSkeleton sections={4} />
    </PageContainer>
  );
}
