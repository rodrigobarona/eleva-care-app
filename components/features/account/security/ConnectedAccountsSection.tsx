'use client';

import { Callout, EmptyState, Panel, PanelRow, SettingsSection } from '@/components/shared/page';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { isExpertRole } from '@/lib/auth/roles';
import { syncGoogleAccountConnectionStatus } from '@/server/actions/expert-setup';
import { useReverification, useUser } from '@clerk/nextjs';
import type { CreateExternalAccountParams, ExternalAccountResource } from '@clerk/types';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

const RETURN_PATH = '/account/security';
const CONNECT_TOAST_ID = 'google-connect';

/** Google sign-in / calendar connection: connect, disconnect, and the OAuth return. */
export function ConnectedAccountsSection() {
  const t = useTranslations('app.account.security.connected');
  const tCommon = useTranslations('app.common');
  const router = useRouter();
  const { user } = useUser();
  const [isConnecting, setIsConnecting] = useState(false);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [accountToDisconnect, setAccountToDisconnect] = useState<{
    id: string;
    email: string;
  } | null>(null);

  const createExternalAccount = useReverification((params: CreateExternalAccountParams) =>
    user?.createExternalAccount(params),
  );
  const destroyExternalAccount = useReverification((account: ExternalAccountResource) =>
    account.destroy(),
  );

  const googleAccounts = useMemo(
    () => user?.externalAccounts?.filter((account) => account.provider === 'google') ?? [],
    [user?.externalAccounts],
  );

  // Back from Google's OAuth screen: sync the expert's calendar status, then
  // confirm. Runs once on mount (this section mounts after Clerk has loaded).
  const connectedMessage = t('connectedToast');
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const fromOAuth = sessionStorage.getItem('oauth_return_url');
    if (fromOAuth !== RETURN_PATH && urlParams.get('oauth_success') !== 'true') return;

    sessionStorage.removeItem('oauth_return_url');
    if (urlParams.get('oauth_success')) {
      // Drop the query flag without a navigation.
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const syncStatus = async () => {
      try {
        if (!user || !isExpertRole(user.publicMetadata?.role)) return;

        const syncResult = await syncGoogleAccountConnectionStatus();
        if (!syncResult.success) {
          console.warn('Failed to sync Google account status:', syncResult.error);
        }

        await user.reload();

        window.dispatchEvent(
          new CustomEvent('google-account-connected', {
            detail: {
              timestamp: new Date().toISOString(),
              userMetadata: user.unsafeMetadata,
            },
          }),
        );
      } catch (error) {
        console.error('Error updating Google account connection status:', error);
      }
    };

    void syncStatus().finally(() => {
      toast.success(connectedMessage, { duration: 4000 });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on return from OAuth
  }, []);

  async function handleConnect() {
    if (!user) return;
    setIsConnecting(true);
    try {
      if (isExpertRole(user.publicMetadata?.role)) {
        sessionStorage.setItem('is_expert_oauth_flow', 'true');
      }
      sessionStorage.setItem('oauth_return_url', RETURN_PATH);

      toast.loading(t('connectingToast'), { id: CONNECT_TOAST_ID });

      const externalAccount = await createExternalAccount({
        strategy: 'oauth_google',
        redirectUrl: `${window.location.origin}${RETURN_PATH}?oauth_success=true`,
      });

      const redirectUrl = externalAccount?.verification?.externalVerificationRedirectURL;
      if (!redirectUrl) {
        throw new Error('No verification URL provided by Clerk');
      }

      toast.dismiss(CONNECT_TOAST_ID);
      // Google's consent screen is off-site.
      router.push(redirectUrl.href);
    } catch (error) {
      console.error('Error connecting account:', error);

      const message = error instanceof Error ? error.message : '';
      let title = t('connectError');
      let description: string | undefined;
      if (message.includes('redirect')) title = t('redirectError');
      else if (message.includes('verification')) title = t('verificationError');
      else if (message.includes('already_connected')) title = t('alreadyConnected');
      else if (message) description = message;

      // Replaces the "Connecting…" toast: one toast per action.
      toast.error(title, { id: CONNECT_TOAST_ID, description });
      setIsConnecting(false);
    }
  }

  async function handleConfirmDisconnect() {
    if (!accountToDisconnect || !user) return;
    const { id } = accountToDisconnect;
    setAccountToDisconnect(null);
    setDisconnectingId(id);

    try {
      const account = user.externalAccounts.find((item) => item.id === id);
      if (!account) throw new Error('Account not found');

      const googleEmail = account.emailAddress;
      await destroyExternalAccount(account);

      // Also remove the Google email from the account unless it's the primary one.
      if (googleEmail && user.primaryEmailAddress?.emailAddress !== googleEmail) {
        const emailToRemove = user.emailAddresses.find(
          (email) => email.emailAddress === googleEmail,
        );
        if (emailToRemove) await emailToRemove.destroy();
      }

      await syncGoogleAccountConnectionStatus();
      await user.reload();

      window.dispatchEvent(
        new CustomEvent('google-account-disconnected', {
          detail: {
            timestamp: new Date().toISOString(),
            accountId: id,
            email: googleEmail,
          },
        }),
      );

      toast.success(
        googleEmail
          ? t('disconnectedToastWithEmail', { email: googleEmail })
          : t('disconnectedToast'),
      );
    } catch (error) {
      console.error('Error disconnecting account:', error);
      toast.error(t('disconnectError'));
    } finally {
      setDisconnectingId(null);
    }
  }

  return (
    <SettingsSection id="connected-accounts" title={t('title')} description={t('description')}>
      {googleAccounts.length === 0 ? (
        <Panel variant="list">
          <EmptyState
            variant="inline"
            title={t('empty')}
            action={
              <Button variant="outline" onClick={handleConnect} loading={isConnecting}>
                {isConnecting ? t('connecting') : t('connect')}
              </Button>
            }
          />
        </Panel>
      ) : (
        <Panel variant="list">
          {googleAccounts.map((account) => {
            const isDisconnecting = disconnectingId === account.id;
            return (
              <PanelRow key={account.id} className="py-4">
                <Mail className="size-4 shrink-0 text-eleva-neutral-900/50" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-eleva-neutral-900">{t('google')}</p>
                  <p className="truncate text-sm text-eleva-neutral-900/60">
                    {account.emailAddress}
                  </p>
                </div>
                <Button
                  variant="outline"
                  loading={isDisconnecting}
                  disabled={disconnectingId !== null}
                  onClick={() =>
                    setAccountToDisconnect({ id: account.id, email: account.emailAddress })
                  }
                >
                  {isDisconnecting ? t('disconnecting') : t('disconnect')}
                </Button>
              </PanelRow>
            );
          })}
        </Panel>
      )}

      <AlertDialog
        open={accountToDisconnect !== null}
        onOpenChange={(open) => {
          if (!open) setAccountToDisconnect(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('dialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('dialog.description', { email: accountToDisconnect?.email ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <Callout tone="warning" title={t('dialog.warningTitle')}>
              <ul className="mt-1 list-inside list-disc space-y-1">
                <li>{t('dialog.warningSlots')}</li>
                <li>{t('dialog.warningMeetings')}</li>
                <li>{t('dialog.warningProfile')}</li>
              </ul>
            </Callout>
            <p className="text-sm text-eleva-neutral-900/70">{t('dialog.reconnect')}</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDisconnect}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t('dialog.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
