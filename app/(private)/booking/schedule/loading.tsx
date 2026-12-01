import { SettingsSkeleton } from '@/components/shared/page';

/** Shown inside the schedule layout, so the header and tabs stay in place. */
export default function ScheduleLoading() {
  return <SettingsSkeleton sections={3} />;
}
