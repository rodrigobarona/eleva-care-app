'use client';

import { Panel, SettingsSection } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { useUser } from '@clerk/nextjs';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

/** The Clerk user ID, with a copy button, for support requests. */
export function UserIdSection() {
  const t = useTranslations('app.account.security.userId');
  const { user } = useUser();
  const userId = user?.id ?? '';

  async function copyUserId() {
    try {
      await navigator.clipboard.writeText(userId);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyError'));
    }
  }

  return (
    <SettingsSection id="user-id" title={t('title')} description={t('description')}>
      <Panel className="flex items-center gap-2 bg-eleva-neutral-100/50 p-3 sm:p-3">
        <code className="min-w-0 flex-1 truncate font-mono text-sm text-eleva-neutral-900">
          {userId}
        </code>
        <Button
          variant="ghost"
          size="icon"
          onClick={copyUserId}
          aria-label={t('copy')}
          title={t('copy')}
          className="text-eleva-neutral-900/60 hover:text-eleva-primary"
        >
          <Copy aria-hidden />
        </Button>
      </Panel>
    </SettingsSection>
  );
}
