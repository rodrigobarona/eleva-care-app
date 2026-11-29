import { isExpertRole } from '@/lib/auth/roles';
import { auth, currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';

export const metadata = {
  title: 'Expert Setup - Eleva Care',
  description: 'Complete your expert profile setup',
};

export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  if (!userId) {
    return redirect('/sign-in');
  }

  // Get current user to check role
  const user = await currentUser();
  if (!user) return redirect('/sign-in');

  // Only allow experts to access this page
  if (!isExpertRole(user.publicMetadata?.role)) {
    return redirect('/');
  }

  return (
    <div className="flex min-h-screen flex-col">
      <main className="flex-1">{children}</main>
    </div>
  );
}
