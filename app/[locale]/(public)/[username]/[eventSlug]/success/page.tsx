import { getProfileAccessData, ProfileAccessControl } from '@/components/auth/ProfileAccessControl';
import { BookingStatusPoller } from '@/components/features/booking/success/BookingStatusPoller';
import { ClearBookingDraft } from '@/components/features/booking/success/ClearBookingDraft';
import { CopyButton } from '@/components/features/booking/success/CopyButton';
import { ConfettiCelebration } from '@/components/shared/success/ConfettiCelebration';
import { ExpertPortraitCard } from '@/components/shared/success/ExpertPortraitCard';
import { Button } from '@/components/ui/button';
import { db } from '@/drizzle/db';
import { getCachedUserById } from '@/lib/cache/clerk-cache';
import {
  CATEGORY_TRANSLATABLE_FIELDS,
  EVENT_TRANSLATABLE_FIELDS,
  localizeContent,
  PROFILE_TRANSLATABLE_FIELDS,
} from '@/lib/i18n/content';
import {
  CATEGORY_CONTENT_OPTIONS,
  contentLang,
  expertContentOptions,
} from '@/lib/i18n/public-content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { cn } from '@/lib/utils';
import { googleCalendarUrl, icsDataUrl, outlookCalendarUrl } from '@/lib/utils/calendar-links';
import { type BookingOutcome, resolveBookingOutcome } from '@/server/booking-outcome';
import {
  CalendarDays,
  CalendarPlus,
  Check,
  Clock,
  CreditCard,
  ExternalLink,
  Globe,
  HelpCircle,
  Hourglass,
  Mail,
  ReceiptText,
  TriangleAlert,
  Video,
} from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

interface PageProps {
  params: Promise<{
    username: string;
    eventSlug: string;
    locale: string;
  }>;
  searchParams: Promise<{
    session_id?: string;
    meeting?: string;
    startTime?: string;
    timezone?: string;
  }>;
}

const SUPPORT_EMAIL = 'support@eleva.care';

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'BookingSuccess' });
  // A private confirmation: never indexed.
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

export default async function SuccessPage(props: PageProps) {
  const { username, eventSlug } = await props.params;

  return (
    <ProfileAccessControl username={username} context="SuccessPage" additionalPath={eventSlug}>
      <SuccessPageContent props={props} />
    </ProfileAccessControl>
  );
}

async function SuccessPageContent({ props }: { props: PageProps }) {
  const [{ username, eventSlug, locale }, searchParams] = await Promise.all([
    props.params,
    props.searchParams,
  ]);

  const data = await getProfileAccessData(username);
  if (!data) notFound();
  const { user } = data;

  // Inactive events too: a private-link booking can be for one.
  const storedEvent = await db.query.EventTable.findFirst({
    where: ({ clerkUserId, slug }, { eq, and }) =>
      and(eq(clerkUserId, user.id), eq(slug, eventSlug)),
  });
  if (!storedEvent) notFound();

  // The service name in the visitor's language (page, calendar links, .ics).
  const contentOptions = expertContentOptions(data.profile);
  const event = localizeContent(storedEvent, EVENT_TRANSLATABLE_FIELDS, locale, contentOptions);
  const eventNameLang = contentLang(storedEvent.translations, 'name', locale, contentOptions);

  const [t, tExperts, expertProfile, calendarUser, outcome] = await Promise.all([
    getTranslations({ locale, namespace: 'BookingSuccess' }),
    getTranslations({ locale, namespace: 'experts' }),
    db.query.ProfileTable.findFirst({
      where: ({ clerkUserId }, { eq }) => eq(clerkUserId, user.id),
      with: { primaryCategory: true },
    }),
    getCachedUserById(user.id),
    resolveBookingOutcome({
      eventId: event.id,
      meetingId: searchParams.meeting,
      sessionId: searchParams.session_id,
      startTime: searchParams.startTime,
    }),
  ]);

  const expertName =
    (expertProfile ? `${expertProfile.firstName} ${expertProfile.lastName}`.trim() : '') ||
    calendarUser?.fullName ||
    '';
  const expertImage = expertProfile?.profilePicture || calendarUser?.imageUrl || '';
  const expertHeadline = expertProfile
    ? localizeContent(expertProfile, PROFILE_TRANSLATABLE_FIELDS, locale, contentOptions).headline
    : null;
  const category = expertProfile?.primaryCategory ?? null;
  const intlLocale = getIntlLocale(locale);
  const eventUrl = `/${locale}/${username}/${eventSlug}`;
  const profileUrl = `/${locale}/${username}`;

  const formatMoney = (cents: number, currency: string) =>
    new Intl.NumberFormat(intlLocale, {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(cents / 100);

  const sessionWhen = (start: Date | null, timeZone: string | null) => {
    if (!start) return null;
    const zone = timeZone || searchParams.timezone || 'UTC';
    const end = new Date(start.getTime() + event.durationInMinutes * 60_000);
    const date = new Intl.DateTimeFormat(intlLocale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: zone,
    }).format(start);
    const time = new Intl.DateTimeFormat(intlLocale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: zone,
    }).formatRange(start, end);
    return {
      date: date.charAt(0).toUpperCase() + date.slice(1),
      time,
      zone: zone.replace(/_/g, ' '),
    };
  };

  const expertCard = (
    <ExpertPortraitCard
      imageUrl={expertImage}
      name={expertName}
      headline={expertHeadline ?? undefined}
      headlineLang={contentLang(expertProfile?.translations, 'headline', locale, contentOptions)}
      category={
        category
          ? localizeContent(
              category,
              CATEGORY_TRANSLATABLE_FIELDS,
              locale,
              CATEGORY_CONTENT_OPTIONS,
            ).name
          : undefined
      }
      categoryLang={
        category
          ? contentLang(category.translations, 'name', locale, CATEGORY_CONTENT_OPTIONS)
          : undefined
      }
      isTopExpert={expertProfile?.isTopExpert ?? false}
      isVerified={expertProfile?.isVerified ?? false}
      topExpertLabel={tExperts('topExpertBadge')}
      verifiedBadgeAlt={tExperts('verifiedBadgeAlt')}
      profileUrl={profileUrl}
    />
  );

  const support = (
    <footer className="mt-12 flex flex-col items-center gap-2 text-center text-sm text-eleva-neutral-900/60 sm:flex-row sm:justify-center sm:gap-4">
      <span className="flex items-center gap-2">
        <HelpCircle className="size-4" aria-hidden />
        {t('support.text')}
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          className="font-medium text-eleva-primary underline-offset-4 hover:underline"
        >
          {t('support.contact')}
        </a>
      </span>
      <Link
        href={`/${locale}/legal/payment-policies`}
        className="underline-offset-4 hover:underline"
      >
        {t('support.policies')}
      </Link>
    </footer>
  );

  const sessionSummary = (when: ReturnType<typeof sessionWhen>, extra?: ReactNode) => (
    <Panel>
      <h2
        className="font-serif text-xl font-normal tracking-tight text-eleva-primary"
        lang={eventNameLang}
      >
        {event.name}
      </h2>
      <p className="mt-1 text-sm text-eleva-neutral-900/60">
        {t('details.withExpert', { expertName, minutes: event.durationInMinutes })}
      </p>
      <dl className="mt-5 space-y-3 text-sm">
        {when ? (
          <>
            <DetailRow icon={<CalendarDays className="size-4" aria-hidden />}>
              <span className="font-medium text-eleva-neutral-900">{when.date}</span>
            </DetailRow>
            <DetailRow icon={<Clock className="size-4" aria-hidden />}>{when.time}</DetailRow>
            <DetailRow icon={<Globe className="size-4" aria-hidden />}>{when.zone}</DetailRow>
          </>
        ) : null}
        <DetailRow icon={<Video className="size-4" aria-hidden />}>{t('details.online')}</DetailRow>
        {extra}
      </dl>
    </Panel>
  );

  switch (outcome.kind) {
    case 'confirmed':
      return (
        <ConfirmedView
          outcome={outcome}
          t={t}
          when={sessionWhen(outcome.meeting.startTime, outcome.meeting.timezone)}
          sessionSummary={sessionSummary}
          expertCard={expertCard}
          support={support}
          expertName={expertName}
          eventId={event.id}
          eventName={event.name}
          eventUrl={eventUrl}
          profileUrl={profileUrl}
          formatMoney={(cents) => formatMoney(cents, event.currency || 'eur')}
        />
      );

    case 'awaitingPayment': {
      const voucher = outcome.voucher;
      const when = sessionWhen(outcome.startTime, outcome.timezone);
      const deadline = voucher?.expiresAt
        ? new Intl.DateTimeFormat(intlLocale, {
            dateStyle: 'full',
            timeStyle: 'short',
            timeZone: outcome.timezone || 'Europe/Lisbon',
          }).format(voucher.expiresAt)
        : null;
      return (
        <PageShell support={support}>
          <ClearBookingDraft eventId={event.id} />
          <Hero
            tone="warning"
            icon={<Hourglass className="size-7" aria-hidden />}
            title={t('voucher.title')}
            subtitle={t('voucher.subtitle', { expertName })}
          />
          <TwoColumns aside={expertCard}>
            <Panel className="border-eleva-warning/30">
              <h2 className="font-serif text-xl font-normal tracking-tight text-eleva-primary">
                {t('voucher.heading')}
              </h2>
              {voucher ? (
                <>
                  <dl className="mt-5 grid gap-4 sm:grid-cols-3">
                    <VoucherField
                      label={t('voucher.entity')}
                      value={voucher.entity}
                      copy={{ label: t('copy'), copied: t('copied') }}
                    />
                    <VoucherField
                      label={t('voucher.reference')}
                      value={voucher.reference.replace(/(\d{3})(?=\d)/g, '$1 ')}
                      rawValue={voucher.reference}
                      copy={{ label: t('copy'), copied: t('copied') }}
                    />
                    <VoucherField
                      label={t('voucher.amount')}
                      value={formatMoney(voucher.amount, voucher.currency)}
                    />
                  </dl>
                  <p className="mt-5 flex items-start gap-2 rounded-md bg-eleva-warning/10 p-3 text-sm font-medium text-eleva-warning">
                    <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {deadline
                      ? t('voucher.deadline', { date: deadline })
                      : t('voucher.deadlineUnknown')}
                  </p>
                  {voucher.hostedVoucherUrl ? (
                    <Button asChild variant="outline" className="mt-4">
                      <a href={voucher.hostedVoucherUrl} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="size-4" aria-hidden />
                        {t('voucher.openVoucher')}
                      </a>
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="mt-3 text-sm text-eleva-neutral-900/70">{t('voucher.noDetails')}</p>
              )}
              <ul className="mt-5 space-y-2 text-sm text-eleva-neutral-900/70">
                <li>{t('voucher.howTo')}</li>
                <li>{t('voucher.afterPayment')}</li>
                <li>{t('voucher.ifNotPaid')}</li>
              </ul>
            </Panel>
            {sessionSummary(when)}
          </TwoColumns>
        </PageShell>
      );
    }

    case 'finalizing':
      return (
        <PageShell support={support}>
          <ClearBookingDraft eventId={event.id} />
          <Hero
            tone="success"
            icon={<CreditCard className="size-7" aria-hidden />}
            title={t('finalizing.title')}
            subtitle={t('finalizing.subtitle')}
          />
          <TwoColumns aside={expertCard}>
            <Panel>
              <ol className="space-y-4 text-sm">
                <ProgressStep state="done">{t('finalizing.stepPaid')}</ProgressStep>
                <ProgressStep state="active">{t('finalizing.stepBooking')}</ProgressStep>
                <ProgressStep state="todo">{t('finalizing.stepEmail')}</ProgressStep>
              </ol>
              <div className="mt-6">
                <BookingStatusPoller
                  waitingText={t('finalizing.waiting')}
                  slowText={t('finalizing.slow')}
                  checkAgainLabel={t('finalizing.checkAgain')}
                />
              </div>
            </Panel>
            {sessionSummary(sessionWhen(outcome.startTime, outcome.timezone))}
          </TwoColumns>
        </PageShell>
      );

    case 'notPaid':
      return (
        <ProblemView
          support={support}
          icon={<CreditCard className="size-7" aria-hidden />}
          title={t('notPaid.title')}
          subtitle={t('notPaid.subtitle')}
          actions={
            <>
              {outcome.checkoutUrl ? (
                <Button asChild className="bg-eleva-primary text-white hover:bg-eleva-primary/90">
                  <a href={outcome.checkoutUrl}>{t('notPaid.resume')}</a>
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <Link href={eventUrl}>{t('actions.chooseTime')}</Link>
              </Button>
            </>
          }
        />
      );

    case 'expired':
    case 'cancelled':
    case 'failed':
    case 'notFound':
      return (
        <ProblemView
          support={support}
          icon={<TriangleAlert className="size-7" aria-hidden />}
          title={t(`${outcome.kind}.title`)}
          subtitle={t(`${outcome.kind}.subtitle`)}
          actions={
            <>
              <Button asChild className="bg-eleva-primary text-white hover:bg-eleva-primary/90">
                <Link href={eventUrl}>{t('actions.chooseTime')}</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={profileUrl}>{t('actions.viewProfile', { expertName })}</Link>
              </Button>
            </>
          }
        />
      );
  }
}

type Translator = Awaited<ReturnType<typeof getTranslations<'BookingSuccess'>>>;

function ConfirmedView({
  outcome,
  t,
  when,
  sessionSummary,
  expertCard,
  support,
  expertName,
  eventId,
  eventName,
  eventUrl,
  profileUrl,
  formatMoney,
}: {
  outcome: Extract<BookingOutcome, { kind: 'confirmed' }>;
  t: Translator;
  when: { date: string; time: string; zone: string } | null;
  sessionSummary: (
    when: { date: string; time: string; zone: string } | null,
    extra?: ReactNode,
  ) => ReactNode;
  expertCard: ReactNode;
  support: ReactNode;
  expertName: string;
  eventId: string;
  eventName: string;
  eventUrl: string;
  profileUrl: string;
  formatMoney: (cents: number) => string;
}) {
  const { meeting, trusted, amountPaid, receiptUrl, isPast } = outcome;
  const meetingUrl = trusted ? meeting.meetingUrl : null;
  const calendarEvent = {
    title: t('calendar.title', { eventName, expertName }),
    description: [t('calendar.description', { expertName }), meetingUrl]
      .filter(Boolean)
      .join('\n\n'),
    start: meeting.startTime,
    end: meeting.endTime,
    location: meetingUrl,
    uid: meeting.id,
  };

  return (
    <PageShell support={support}>
      <ConfettiCelebration />
      <ClearBookingDraft eventId={eventId} />
      <Hero
        tone="success"
        icon={<Check className="size-8" aria-hidden />}
        title={t('confirmed.title')}
        subtitle={t('confirmed.subtitle', { expertName })}
      />

      <TwoColumns aside={expertCard}>
        {sessionSummary(
          when,
          <>
            <DetailRow icon={<CreditCard className="size-4" aria-hidden />}>
              {amountPaid === null
                ? t('details.free')
                : t('details.paid', { amount: formatMoney(amountPaid) })}
              {receiptUrl ? (
                <a
                  href={receiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-3 inline-flex items-center gap-1 font-medium text-eleva-primary underline-offset-4 hover:underline"
                >
                  <ReceiptText className="size-3.5" aria-hidden />
                  {t('details.receipt')}
                </a>
              ) : null}
            </DetailRow>
          </>,
        )}

        {meetingUrl && !isPast ? (
          <Panel>
            <h2 className="flex items-center gap-2 text-sm font-medium text-eleva-neutral-900">
              <Video className="size-4 text-eleva-primary" aria-hidden />
              {t('meetingLink.title')}
            </h2>
            <div className="mt-3 flex items-center gap-2 rounded-md border border-eleva-neutral-200 bg-eleva-neutral-50 px-3 py-2">
              <a
                href={meetingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 truncate text-sm text-eleva-primary underline-offset-4 hover:underline"
              >
                {meetingUrl.replace(/^https?:\/\//, '')}
              </a>
              <CopyButton value={meetingUrl} label={t('copy')} copiedLabel={t('copied')} />
            </div>
            <p className="mt-2 text-xs text-eleva-neutral-900/60">{t('meetingLink.hint')}</p>
          </Panel>
        ) : null}

        {!isPast ? (
          <Panel>
            <h2 className="flex items-center gap-2 text-sm font-medium text-eleva-neutral-900">
              <CalendarPlus className="size-4 text-eleva-primary" aria-hidden />
              {t('calendar.heading')}
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <a
                  href={googleCalendarUrl(calendarEvent)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Calendar
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a
                  href={outlookCalendarUrl(calendarEvent)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Outlook
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a
                  href={icsDataUrl(calendarEvent)}
                  download={`${eventName.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.ics`}
                >
                  {t('calendar.ics')}
                </a>
              </Button>
            </div>
          </Panel>
        ) : null}

        <Panel>
          <h2 className="font-serif text-xl font-normal tracking-tight text-eleva-primary">
            {t('next.title')}
          </h2>
          <ol className="mt-4 space-y-4 text-sm text-eleva-neutral-900/80">
            <NextStep number={1} icon={<Mail className="size-4" aria-hidden />}>
              {trusted ? t('next.emailSentTo', { email: meeting.guestEmail }) : t('next.emailSent')}
            </NextStep>
            <NextStep number={2}>{t('next.expert', { expertName })}</NextStep>
            <NextStep number={3}>{t('next.join')}</NextStep>
          </ol>
        </Panel>

        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild className="flex-1 bg-eleva-primary text-white hover:bg-eleva-primary/90">
            <Link href={eventUrl}>{t('actions.bookAnother')}</Link>
          </Button>
          <Button asChild variant="outline" className="flex-1">
            <Link href={profileUrl}>{t('actions.viewProfile', { expertName })}</Link>
          </Button>
        </div>
      </TwoColumns>
    </PageShell>
  );
}

function PageShell({ children, support }: { children: ReactNode; support: ReactNode }) {
  return (
    <main className="min-h-[60vh] bg-white px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-5xl">
        {children}
        {support}
      </div>
    </main>
  );
}

function Hero({
  tone,
  icon,
  title,
  subtitle,
}: {
  tone: 'success' | 'warning' | 'neutral';
  icon: ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-10 text-center">
      <div
        className={cn(
          'mx-auto mb-5 flex size-16 items-center justify-center rounded-full',
          tone === 'success' && 'bg-eleva-success/10 text-eleva-success',
          tone === 'warning' && 'bg-eleva-warning/10 text-eleva-warning',
          tone === 'neutral' && 'bg-eleva-neutral-900/5 text-eleva-neutral-900/70',
        )}
      >
        {icon}
      </div>
      <h1 className="font-serif text-3xl font-normal tracking-tight text-eleva-primary sm:text-4xl">
        {title}
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-base text-eleva-neutral-900/70">{subtitle}</p>
    </div>
  );
}

function TwoColumns({ aside, children }: { aside: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
      <div className="mx-auto w-full max-w-xs lg:max-w-none">{aside}</div>
      <div className="space-y-5 lg:col-span-2">{children}</div>
    </div>
  );
}

function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border border-eleva-neutral-200 bg-white p-6', className)}>
      {children}
    </section>
  );
}

function DetailRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 text-eleva-neutral-900/80">
      <dt className="mt-0.5 text-eleva-neutral-900/50">{icon}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function VoucherField({
  label,
  value,
  rawValue,
  copy,
}: {
  label: string;
  value: string;
  rawValue?: string;
  copy?: { label: string; copied: string };
}) {
  return (
    <div className="rounded-md bg-eleva-neutral-50 p-3">
      <dt className="text-xs uppercase tracking-wide text-eleva-neutral-900/60">{label}</dt>
      <dd className="mt-1 flex items-center justify-between gap-2">
        <span className="font-mono text-lg font-semibold tabular-nums text-eleva-neutral-900">
          {value}
        </span>
        {copy ? (
          <CopyButton value={rawValue ?? value} label={copy.label} copiedLabel={copy.copied} />
        ) : null}
      </dd>
    </div>
  );
}

function NextStep({
  number,
  icon,
  children,
}: {
  number: number;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-eleva-primary text-xs font-medium text-white">
        {icon ?? number}
      </span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}

function ProgressStep({
  state,
  children,
}: {
  state: 'done' | 'active' | 'todo';
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3">
      {state === 'done' ? (
        <span className="flex size-6 items-center justify-center rounded-full bg-eleva-success text-white">
          <Check className="size-3.5" aria-hidden />
        </span>
      ) : state === 'active' ? (
        <span
          aria-hidden
          className="size-6 animate-spin rounded-full border-2 border-eleva-primary border-t-transparent"
        />
      ) : (
        <span aria-hidden className="size-6 rounded-full border-2 border-eleva-neutral-200" />
      )}
      <span
        className={cn(state === 'todo' ? 'text-eleva-neutral-900/50' : 'text-eleva-neutral-900')}
      >
        {children}
      </span>
    </li>
  );
}

function ProblemView({
  icon,
  title,
  subtitle,
  actions,
  support,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  actions: ReactNode;
  support: ReactNode;
}) {
  return (
    <PageShell support={support}>
      <div className="mx-auto max-w-lg">
        <Hero tone="neutral" icon={icon} title={title} subtitle={subtitle} />
        <div className="flex flex-col justify-center gap-3 sm:flex-row">{actions}</div>
      </div>
    </PageShell>
  );
}
