'use client';

import { ProfilePublishToggle } from '@/components/features/profile/ProfilePublishToggle';
import { Callout } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

interface SetupCompletePublishCardProps {
  isPublished: boolean;
  /** For the "View public profile" link; hidden without one. */
  username?: string | null;
}

/** Shown on the setup page once every step is done: publish from here. */
export function SetupCompletePublishCard({
  isPublished: initialIsPublished,
  username,
}: SetupCompletePublishCardProps) {
  const t = useTranslations('app.setup.complete');
  const router = useRouter();
  const [isPublished, setIsPublished] = useState(initialIsPublished);

  // The server's value after a refresh (tab focus, another tab published)
  useEffect(() => {
    setIsPublished(initialIsPublished);
  }, [initialIsPublished]);

  const handlePublishedChange = (newStatus: boolean) => {
    setIsPublished(newStatus);
    router.refresh();
  };

  return (
    <Callout
      tone="success"
      title={t('title')}
      action={
        <div className="flex flex-wrap items-center gap-3">
          {isPublished && username ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/${username}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden />
                {t('preview')}
              </Link>
            </Button>
          ) : null}
          <ProfilePublishToggle
            initialPublishedStatus={isPublished}
            onPublishedChange={handlePublishedChange}
          />
        </div>
      }
    >
      {isPublished ? t('published') : t('notPublished')}
    </Callout>
  );
}
