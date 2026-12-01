import { SchedulingSettingsForm } from '@/components/features/forms/SchedulingSettingsForm';
import { auth } from '@clerk/nextjs/server';

export default async function LimitsPage() {
  const { userId, redirectToSignIn } = await auth();
  if (userId == null) return redirectToSignIn();

  return <SchedulingSettingsForm />;
}
