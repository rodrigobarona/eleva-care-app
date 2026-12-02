'use client';

import {
  Callout,
  ErrorState,
  Panel,
  PanelHeader,
  PanelRow,
  SettingsSection,
  SettingsStack,
  StatusBadge,
} from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import { Link as LocalizedLink } from '@/lib/i18n/navigation';
import { getIntlLocale } from '@/lib/i18n/utils';
import { syncIdentityToConnect } from '@/server/actions/billing';
import { ArrowRight, FileText } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { ConnectEmbedded } from './connect-embedded';
import { type InvoiceDetails, InvoiceDetailsSection } from './invoice-details-section';

interface BillingPageClientProps {
  dbUser: {
    id: string;
    stripeConnectAccountId: string | null;
    stripeIdentityVerified: boolean;
  };
  accountStatus: {
    detailsSubmitted: boolean;
    chargesEnabled: boolean;
    payoutsEnabled: boolean;
  } | null;
  /** Email used when creating the Connect account. */
  email: string;
  /** ISO country code from the expert's profile ('PT' when unset). */
  country: string;
  /** Days Stripe holds a payment in this country before it can be paid out. */
  payoutDelayDays: number;
  /** Platform fee as a fraction (0.15 = 15%), from STRIPE_CONFIG. */
  platformFeeRate: number;
  /** Who Eleva invoices its fee to; null until the expert fills it in. */
  invoiceDetails: InvoiceDetails | null;
  /** They exist or not, but couldn't be read: the form is not shown. */
  invoiceDetailsUnavailable: boolean;
}

/**
 * Makes sure the cached Stripe customer data (KV) matches Clerk and Stripe,
 * rebuilding it when it doesn't. Never throws: a failed check must not block
 * billing.
 */
async function ensureKvInSync() {
  try {
    const checkResponse = await fetch('/api/user/check-kv-sync', {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    });
    const checkData = await checkResponse.json();

    if (!checkData.isInSync) {
      const rebuildResponse = await fetch('/api/user/rebuild-kv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!rebuildResponse.ok) {
        console.error('Failed to rebuild KV data:', await rebuildResponse.json());
      }
    }
  } catch (error) {
    console.error('Error checking or rebuilding KV data:', error);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function BillingPageClient({
  dbUser,
  accountStatus,
  email,
  country,
  payoutDelayDays,
  platformFeeRate,
  invoiceDetails,
  invoiceDetailsUnavailable,
}: BillingPageClientProps) {
  const t = useTranslations('app.billing.billing');
  const locale = useLocale();
  const router = useRouter();
  const [isConnecting, setIsConnecting] = useState(false);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [isSyncingIdentity, setIsSyncingIdentity] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  // Stripe's embedded components failed: offer the Stripe-hosted pages instead.
  const [embeddedFailed, setEmbeddedFailed] = useState(false);

  const intlLocale = getIntlLocale(locale);
  const percent = new Intl.NumberFormat(intlLocale, { style: 'percent', maximumFractionDigits: 1 });
  const countryName = (code: string) => {
    try {
      return new Intl.DisplayNames([intlLocale], { type: 'region' }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  // Keep the cached Stripe data in sync in the background; nothing waits on it.
  useEffect(() => {
    void ensureKvInSync();
  }, []);

  const handleConnect = async () => {
    setIsConnecting(true);
    let leavingPage = false;

    try {
      await ensureKvInSync();

      // Status reads are safe to retry.
      const maxVerificationRetries = 3;
      let verificationData = null;
      for (let attempt = 1; attempt <= maxVerificationRetries; attempt++) {
        try {
          const verificationResponse = await fetch('/api/stripe/identity/verification/status');
          if (!verificationResponse.ok) {
            const errorData = await verificationResponse.json();
            throw new Error(errorData.error || 'Verification status check failed');
          }
          verificationData = await verificationResponse.json();
          break;
        } catch (error) {
          console.error(`Verification check attempt ${attempt} failed:`, error);
          if (attempt < maxVerificationRetries) {
            await wait(2 ** attempt * 500); // 1s, 2s backoff
          }
        }
      }

      if (!verificationData) {
        toast.error(t('toasts.verificationCheckFailed'), {
          description: t('toasts.verificationCheckFailedDescription'),
        });
        leavingPage = true;
        router.push('/account/identity');
        return;
      }

      if (!verificationData.verified) {
        toast.info(t('toasts.verificationRequired'), {
          description: t('toasts.verificationRequiredDescription'),
        });
        leavingPage = true;
        router.push('/account/identity');
        return;
      }

      // Sync the identity verification to the Connect account first.
      try {
        const syncResult = await syncIdentityToConnect();
        if (!syncResult.success) {
          console.warn('Identity sync warning:', syncResult.message);
          toast.info(t('toasts.preparing'), { description: t('toasts.preparingDescription') });
          // Give the sync a moment to finish in the background.
          await wait(1500);
        }
      } catch (error) {
        console.error('Error during identity sync:', error);
      }

      // Creating a Connect account is not idempotent (a timed-out request can
      // still create one), so it is sent once; the expert retries with the button.
      const createAccount = (accountCountry: string) =>
        fetch('/api/stripe/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, country: accountCountry }),
        });

      let response = await createAccount(country);
      let connectData = await response.json();

      if (!response.ok && connectData.error === 'Country not supported') {
        const suggested = String(connectData.suggestedCountry);
        toast.error(t('toasts.countryNotSupported'), {
          description: t('toasts.countryNotSupportedDescription', {
            country: countryName(country),
            suggested: countryName(suggested),
          }),
        });

        if (
          !confirm(
            t('toasts.confirmCountry', {
              country: countryName(country),
              suggested: countryName(suggested),
            }),
          )
        ) {
          return;
        }

        response = await createAccount(suggested);
        connectData = await response.json();
      }

      if (!response.ok || connectData.error) {
        throw new Error(connectData.error || 'Connect account creation failed');
      }

      // The account now exists: re-render with Stripe's embedded onboarding
      // (the hosted link in connectData.url is only used as a fallback).
      startRefresh(() => router.refresh());
    } catch (error) {
      console.error('Failed to connect Stripe:', error);
      toast.error(t('toasts.connectFailed'), {
        description: t('toasts.connectFailedDescription'),
      });
    } finally {
      if (!leavingPage) setIsConnecting(false);
    }
  };

  const handleDashboardClick = async () => {
    if (!dbUser.stripeConnectAccountId) return;
    setIsLoadingDashboard(true);
    try {
      const response = await fetch('/api/stripe/dashboard', { method: 'POST' });
      const data = await response.json();

      if (data.error) {
        throw new Error(data.error);
      }

      if (data.url) {
        // External Stripe URL; keep the button busy while the browser leaves.
        window.location.href = data.url;
        return;
      }
      setIsLoadingDashboard(false);
    } catch (error) {
      console.error('Failed to get dashboard URL:', error);
      toast.error(t('toasts.dashboardFailed'));
      setIsLoadingDashboard(false);
    }
  };

  const handleSyncIdentity = async () => {
    setIsSyncingIdentity(true);
    try {
      const result = await syncIdentityToConnect();

      if (result.success) {
        toast.success(t('toasts.syncSuccess'));
        // Reload the account status from Stripe.
        startRefresh(() => router.refresh());
      } else {
        console.error('Identity sync failed:', result.message);
        toast.error(t('toasts.syncFailed'));
      }
    } catch (error) {
      console.error('Failed to sync identity verification:', error);
      toast.error(t('toasts.syncFailed'));
    } finally {
      setIsSyncingIdentity(false);
    }
  };

  const showSyncIdentityButton =
    dbUser.stripeIdentityVerified &&
    dbUser.stripeConnectAccountId &&
    (!accountStatus?.payoutsEnabled || !accountStatus?.chargesEnabled);

  const refresh = () => startRefresh(() => router.refresh());

  const expertRate = 1 - platformFeeRate;
  const countryLabel = countryName(country);

  return (
    <SettingsStack>
      <SettingsSection
        id="payout-account"
        title={t('account.title')}
        description={t('account.description')}
      >
        {dbUser.stripeConnectAccountId ? (
          <div className="space-y-4">
            {accountStatus ? (
              <Panel variant="list">
                <PanelRow>
                  <span className="flex-1 text-sm text-eleva-neutral-900">
                    {t('account.setup')}
                  </span>
                  <StatusBadge tone={accountStatus.detailsSubmitted ? 'success' : 'warning'} dot>
                    {accountStatus.detailsSubmitted
                      ? t('account.complete')
                      : t('account.incomplete')}
                  </StatusBadge>
                </PanelRow>
                <PanelRow>
                  <span className="flex-1 text-sm text-eleva-neutral-900">
                    {t('account.payments')}
                  </span>
                  <StatusBadge tone={accountStatus.chargesEnabled ? 'success' : 'warning'} dot>
                    {accountStatus.chargesEnabled ? t('account.enabled') : t('account.disabled')}
                  </StatusBadge>
                </PanelRow>
                <PanelRow>
                  <span className="flex-1 text-sm text-eleva-neutral-900">
                    {t('account.payouts')}
                  </span>
                  <StatusBadge tone={accountStatus.payoutsEnabled ? 'success' : 'warning'} dot>
                    {accountStatus.payoutsEnabled ? t('account.enabled') : t('account.disabled')}
                  </StatusBadge>
                </PanelRow>
              </Panel>
            ) : (
              <ErrorState
                variant="section"
                title={t('account.statusUnavailable')}
                onRetry={refresh}
                retrying={isRefreshing}
              />
            )}

            {embeddedFailed ? (
              <Callout
                tone="warning"
                title={t('account.embeddedFailedTitle')}
                action={
                  <Button size="sm" onClick={handleDashboardClick} loading={isLoadingDashboard}>
                    {isLoadingDashboard
                      ? t('account.opening')
                      : accountStatus?.detailsSubmitted
                        ? t('account.openStripe')
                        : t('account.completeSetup')}
                  </Button>
                }
              >
                {t('account.embeddedFailedDescription')}
              </Callout>
            ) : (
              <ConnectEmbedded
                mode={accountStatus?.detailsSubmitted ? 'management' : 'onboarding'}
                onExit={refresh}
                onLoadError={() => setEmbeddedFailed(true)}
              />
            )}

            <div>
              <Button asChild variant="outline">
                <Link href="/dashboard/earnings">
                  {t('account.openEarnings')}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>

            {showSyncIdentityButton ? (
              <Callout
                tone="warning"
                title={t('account.syncTitle')}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleSyncIdentity}
                    loading={isSyncingIdentity || isRefreshing}
                  >
                    {isSyncingIdentity ? t('account.syncing') : t('account.sync')}
                  </Button>
                }
              >
                {t('account.syncDescription')}
              </Callout>
            ) : null}
          </div>
        ) : (
          <Panel className="space-y-4">
            <p className="text-sm text-eleva-neutral-900/70">{t('account.notConnected')}</p>
            <Callout tone="info" icon={FileText} title={t('account.termsTitle')}>
              {t.rich('account.terms', {
                link: (chunks) => (
                  <LocalizedLink
                    href="/legal/payment-policies"
                    className="font-medium text-eleva-primary underline underline-offset-4"
                  >
                    {chunks}
                  </LocalizedLink>
                ),
              })}
            </Callout>
            <Button
              onClick={handleConnect}
              loading={isConnecting || isRefreshing}
              className="w-full"
            >
              {isConnecting || isRefreshing ? t('account.connecting') : t('account.connect')}
            </Button>
          </Panel>
        )}
      </SettingsSection>

      <SettingsSection id="fees" title={t('fees.title')} description={t('fees.description')}>
        <Panel variant="list">
          <PanelRow>
            <span className="flex-1 text-sm text-eleva-neutral-900">{t('fees.youReceive')}</span>
            <span className="text-sm tabular-nums text-eleva-neutral-900/70">
              {t('fees.ofBooking', { percent: percent.format(expertRate) })}
            </span>
          </PanelRow>
          <PanelRow>
            <span className="flex-1 text-sm text-eleva-neutral-900">{t('fees.platformFee')}</span>
            <span className="text-sm tabular-nums text-eleva-neutral-900/70">
              {t('fees.ofBooking', { percent: percent.format(platformFeeRate) })}
            </span>
          </PanelRow>
        </Panel>
      </SettingsSection>

      <InvoiceDetailsSection
        details={invoiceDetailsUnavailable ? 'unavailable' : invoiceDetails}
        defaults={{ country, invoiceEmail: email }}
      />

      <SettingsSection
        id="payout-timing"
        title={t('timing.title')}
        description={t('timing.description')}
      >
        <Panel className="space-y-5 text-sm text-eleva-neutral-900/80">
          <p>{t('timing.intro')}</p>
          <div className="space-y-2">
            <PanelHeader title={t('timing.howTitle')} />
            <ol className="ml-5 list-decimal space-y-1">
              <li>{t('timing.steps.paid')}</li>
              <li>{t('timing.steps.hold', { days: payoutDelayDays, country: countryLabel })}</li>
              <li>{t('timing.steps.early')}</li>
              <li>{t('timing.steps.nextDay')}</li>
              <li>{t('timing.steps.lastMinute')}</li>
            </ol>
          </div>
          <div className="space-y-2">
            <PanelHeader
              title={t('timing.exampleTitle', { country: countryLabel, days: payoutDelayDays })}
            />
            <ul className="ml-5 list-disc space-y-1">
              <li>{t('timing.examples.tenDays')}</li>
              <li>{t('timing.examples.threeDays', { after: Math.max(1, payoutDelayDays - 3) })}</li>
              <li>{t('timing.examples.sameDay', { after: payoutDelayDays })}</li>
            </ul>
          </div>
          <p className="text-xs text-eleva-neutral-900/60">{t('timing.note')}</p>
        </Panel>
      </SettingsSection>

      <SettingsSection
        id="billing-and-earnings"
        title={t('earnings.title')}
        description={t('earnings.description')}
      >
        <Panel variant="list">
          <div className="space-y-2 px-4 py-4">
            <PanelHeader title={t('earnings.manageTitle')} />
            <ul className="ml-5 list-disc space-y-1 text-sm text-eleva-neutral-900/80">
              <li>{t('earnings.manageOnboarding')}</li>
              <li>{t('earnings.manageBank')}</li>
            </ul>
          </div>
          <div className="px-4 py-4">
            <PanelHeader
              title={t('earnings.viewTitle')}
              description={t('earnings.viewDescription')}
              actions={
                <Button asChild variant="outline" size="sm">
                  <Link href="/dashboard/earnings">{t('earnings.goToEarnings')}</Link>
                </Button>
              }
            />
          </div>
        </Panel>
      </SettingsSection>
    </SettingsStack>
  );
}
