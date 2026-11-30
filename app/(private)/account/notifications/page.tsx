import { SecurityPreferencesForm } from '@/components/features/profile/SecurityPreferencesForm';
import { auth } from '@clerk/nextjs/server';

// Force dynamic rendering - auth() makes this route inherently dynamic
export const dynamic = 'force-dynamic';

/**
 * NotificationsPage - User notifications and security settings page
 *
 * An async React Server Component that displays the user's notification inbox
 * security notification preferences. Requires authentication.
 *
 * @returns {Promise<JSX.Element>} The rendered notifications page or redirect to sign-in
 *
 * @example
 * ```tsx
 * import NotificationsPage from '@/app/(private)/account/notifications/page';
 *
 * // Used as a Next.js page route - automatically rendered at /account/notifications
 * <NotificationsPage />
 * ```
 */
export default async function NotificationsPage() {
  const { userId, redirectToSignIn } = await auth();
  if (userId == null) return redirectToSignIn();

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="space-y-8">
        {/* Page Header */}
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">Notification settings</h1>
          <p className="text-muted-foreground">
            Choose which security notifications you receive by email.
          </p>
        </div>

        {/* Security Preferences Section */}
        <div className="space-y-4">
          <div className="space-y-2">
            <h2 className="text-lg font-medium">Security & Privacy</h2>
            <p className="text-sm text-muted-foreground">
              Control when you receive security notifications and alerts about your account
              activity.
            </p>
          </div>
          <SecurityPreferencesForm />
        </div>
      </div>
    </div>
  );
}
