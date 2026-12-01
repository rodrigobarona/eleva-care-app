import { SchedulingSettingsForm } from '@/components/features/forms/SchedulingSettingsForm';
import { getSchedulingSettingsForEditing } from '@/server/schedulingSettings';
import { auth } from '@clerk/nextjs/server';

export default async function LimitsPage() {
  const { userId, redirectToSignIn } = await auth();
  if (userId == null) return redirectToSignIn();

  const settings = await getSchedulingSettingsForEditing(userId);

  return <SchedulingSettingsForm settings={settings} />;
}
