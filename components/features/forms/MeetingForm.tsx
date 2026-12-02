'use client';

import * as React from 'react';
import {
  clearBookingDraft,
  readBookingDraft,
  readOpenCheckout,
  releaseCheckout,
  saveBookingDraft,
  saveOpenCheckout,
} from '@/components/features/booking/booking-draft';
import { BookingLayout } from '@/components/features/booking/BookingLayout';
import { BookingLoadingSkeleton } from '@/components/features/booking/BookingLoadingSkeleton';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getIntlLocale } from '@/lib/i18n/utils';
import { MAX_GUEST_NOTES_LENGTH } from '@/lib/payments/booking-notes';
import { cn } from '@/lib/utils';
import { meetingFormSchema } from '@/schema/meetings';
import { createMeeting } from '@/server/actions/meetings';
import { zodResolver } from '@hookform/resolvers/zod';
import { startOfDay } from 'date-fns';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import { CalendarIcon, Clock, Globe, Info, Lock, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  createParser,
  parseAsIsoDateTime,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from 'nuqs';
import { Suspense } from 'react';
import { useForm, type UseFormReturn, useWatch } from 'react-hook-form';
import { z } from 'zod';

// Stripe checkout URL validation
const ALLOWED_CHECKOUT_HOSTS = new Set(['checkout.stripe.com']);

/**
 * Validates a Stripe checkout URL
 * @param url - The URL to validate
 * @throws Error if the URL is invalid, not HTTPS, or not from an allowed host
 */
export function validateCheckoutUrl(url: string): void {
  try {
    const urlObject = new URL(url);

    if (urlObject.protocol !== 'https:') {
      throw new Error('Checkout URL must use HTTPS protocol');
    }

    if (!ALLOWED_CHECKOUT_HOSTS.has(urlObject.hostname)) {
      throw new Error('Invalid checkout URL domain');
    }
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error('Malformed checkout URL');
    }
    throw error;
  }
}

/**
 * Date parser that serializes/parses with local date methods instead of UTC
 * (parseAsIsoDate uses .toISOString(), shifting the day back one for users
 * east of UTC).
 */
const parseAsLocalDate = createParser({
  parse: (v: string) => {
    const [year, month, day] = v.split('-').map(Number);
    if (!year || !month || !day) return null;
    const date = new Date(year, month - 1, day);
    return isNaN(date.getTime()) ? null : date;
  },
  serialize: (v: Date) => {
    const year = v.getFullYear();
    const month = String(v.getMonth() + 1).padStart(2, '0');
    const day = String(v.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  },
  eq: (a: Date, b: Date) => a.getTime() === b.getTime(),
});

/**
 * Booking state in the URL: step, date, time and timezone only. The guest's
 * name, email and phone never go in the URL (browser history, analytics and
 * server logs); they are kept in this tab's sessionStorage instead.
 * `n`/`e`/`p` are read only to remove them from old links.
 */
const queryParsers = {
  step: parseAsStringLiteral(['1', '2', '3'] as const).withDefault('1'),
  date: parseAsLocalDate,
  time: parseAsIsoDateTime,
  timezone: parseAsString,
  checkout: parseAsString,
  legacyName: parseAsString,
  legacyEmail: parseAsString,
  legacyPhone: parseAsString,
};

const queryUrlKeys = {
  step: 's',
  date: 'd',
  time: 't',
  timezone: 'tz',
  checkout: 'checkout',
  legacyName: 'n',
  legacyEmail: 'e',
  legacyPhone: 'p',
};

/** Server error codes → `BookingForm.errors` keys. */
const ERROR_MESSAGE_KEYS = {
  ALREADY_BOOKED_BY_YOU: 'alreadyBookedByYou',
  PAYMENT_PENDING: 'paymentPending',
  SLOT_ALREADY_BOOKED: 'slotTaken',
  SLOT_TEMPORARILY_RESERVED: 'slotHeld',
  INVALID_TIME_SLOT: 'slotUnavailable',
  INVITE_EMAIL_MISMATCH: 'inviteEmailMismatch',
  AVAILABILITY_UNAVAILABLE: 'availabilityUnavailable',
  CONNECT_ACCOUNT_NOT_READY: 'expertCannotAcceptPayments',
  EVENT_OWNERSHIP_MISMATCH: 'refreshPage',
  EVENT_NOT_FOUND: 'refreshPage',
  EVENT_NOT_PAYABLE: 'notPayable',
  PRICE_MISMATCH: 'priceChanged',
  PAYMENT_REQUIRED: 'priceChanged',
  VALIDATION_ERROR: 'checkDetails',
  IDEMPOTENCY_MISMATCH: 'tryAgain',
  RATE_LIMITED: 'tooManyAttempts',
  GENERIC: 'generic',
} as const;

type ErrorMessageKey = (typeof ERROR_MESSAGE_KEYS)[keyof typeof ERROR_MESSAGE_KEYS];

/** Errors where the fix is choosing another time. */
const PICK_ANOTHER_TIME_ERRORS = new Set<ErrorMessageKey>([
  'slotTaken',
  'slotHeld',
  'slotUnavailable',
  'alreadyBookedByYou',
  'paymentPending',
]);

function errorKeyFor(code: string | undefined, status?: number): ErrorMessageKey {
  if (code && code in ERROR_MESSAGE_KEYS) {
    return ERROR_MESSAGE_KEYS[code as keyof typeof ERROR_MESSAGE_KEYS];
  }
  if (status === 429) return 'tooManyAttempts';
  return 'generic';
}

const subscribeNoop = () => () => {};

/** A timezone from the URL is used only if the browser knows it. */
function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

type BookingFormTranslator = ReturnType<typeof useTranslations<'BookingForm'>>;

/** The form schema, with messages in the page's language. */
function buildFormSchema(t: BookingFormTranslator) {
  return meetingFormSchema.extend({
    guestName: z
      .string()
      .trim()
      .min(1, t('validation.nameRequired'))
      .max(100, t('validation.tooLong')),
    guestEmail: z
      .string()
      .trim()
      .min(1, t('validation.emailRequired'))
      .email(t('validation.emailInvalid'))
      .max(120, t('validation.tooLong')),
    guestPhone: z.string().trim().max(30, t('validation.tooLong')).optional(),
    guestNotes: z
      .string()
      .max(MAX_GUEST_NOTES_LENGTH, t('validation.notesTooLong', { max: MAX_GUEST_NOTES_LENGTH }))
      .optional(),
  });
}

type BookingFormValues = z.infer<ReturnType<typeof buildFormSchema>>;

interface BlockedDate {
  id: number;
  date: Date;
  reason?: string;
  timezone: string;
}

interface MeetingFormProps {
  validTimes: Date[];
  eventId: string;
  clerkUserId: string;
  price: number;
  username: string;
  eventSlug: string;
  expertName?: string;
  expertImageUrl?: string;
  expertLocation?: string;
  eventTitle?: string;
  eventDescription?: string;
  eventDuration?: number;
  eventLocation?: string;
  locale?: string;
  /** Expert-side buffers: enforced by the server, not shown to the client. */
  beforeEventBuffer?: number;
  afterEventBuffer?: number;
  blockedDates?: BlockedDate[];
  /** Signed private-booking token, forwarded to the server to bypass schedule checks. */
  inviteToken?: string;
  /** When true, the form offers a single pre-selected slot (private link). */
  lockedSlot?: boolean;
  /** Email a private link is locked to: pre-filled (only it can book). */
  invitedGuestEmail?: string;
}

export function MeetingFormContent({
  validTimes,
  eventId,
  clerkUserId,
  price,
  username,
  eventSlug,
  expertName = 'Expert',
  expertImageUrl = '/placeholder-avatar.jpg',
  expertLocation,
  eventTitle = '',
  eventDescription = '',
  eventDuration = 45,
  eventLocation = 'Google Meet',
  locale = 'en',
  blockedDates,
  inviteToken,
  invitedGuestEmail,
  lockedSlot = false,
}: MeetingFormProps) {
  const t = useTranslations('BookingForm');
  const router = useRouter();
  const intlLocale = getIntlLocale(locale);

  // The browser's timezone is only known on the client: render the slots
  // after hydration so server and client HTML match.
  const isClient = React.useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );

  const [query, setQuery] = useQueryStates(queryParsers, {
    history: 'push',
    shallow: true,
    urlKeys: queryUrlKeys,
  });

  const urlTimezone = query.timezone && isValidTimeZone(query.timezone) ? query.timezone : null;

  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [redirecting, setRedirecting] = React.useState(false);
  const [notice, setNotice] = React.useState<'canceled' | null>(null);
  const [errorKey, setErrorKey] = React.useState<ErrorMessageKey | null>(null);

  const formSchema = React.useMemo(() => buildFormSchema(t), [t]);

  const form = useForm<BookingFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      timezone: urlTimezone ?? '',
      guestName: '',
      guestEmail: invitedGuestEmail ?? '',
      guestPhone: '',
      guestNotes: '',
    },
    mode: 'onTouched',
  });

  const watchedTimezone = useWatch({ control: form.control, name: 'timezone' });
  const browserTimezone = isClient ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
  const timezone = watchedTimezone || urlTimezone || browserTimezone;

  // Blocked dates are already applied on the server; private links bypass them.
  const filteredValidTimes = React.useMemo(() => {
    if (lockedSlot || !blockedDates || blockedDates.length === 0) return validTimes;
    const blockedDays = new Set(
      blockedDates.map((blocked) => formatInTimeZone(blocked.date, blocked.timezone, 'yyyy-MM-dd')),
    );
    return validTimes.filter((time) =>
      blockedDates.every(
        (blocked) => !blockedDays.has(formatInTimeZone(time, blocked.timezone, 'yyyy-MM-dd')),
      ),
    );
  }, [validTimes, blockedDates, lockedSlot]);

  const validTimeSet = React.useMemo(
    () => new Set(filteredValidTimes.map((time) => time.getTime())),
    [filteredValidTimes],
  );

  // A time from the URL counts only while it is still bookable.
  const selectedTime = query.time && validTimeSet.has(query.time.getTime()) ? query.time : null;
  const selectedDate = query.date ?? (selectedTime ? startOfDay(selectedTime) : null);
  // Step 3 is only the hand-off to Stripe: coming back lands on the details.
  const currentStep: '1' | '2' = query.step !== '1' && selectedTime ? '2' : '1';

  // Remove personal data left in the URL by old links.
  React.useEffect(() => {
    if (query.legacyName || query.legacyEmail || query.legacyPhone) {
      void setQuery(
        { legacyName: null, legacyEmail: null, legacyPhone: null },
        { history: 'replace' },
      );
    }
  }, [query.legacyName, query.legacyEmail, query.legacyPhone, setQuery]);

  // Restore and remember the guest's details in this tab.
  React.useEffect(() => {
    const draft = readBookingDraft(eventId);
    if (draft) {
      const fields = ['guestName', 'guestPhone', 'guestNotes'] as const;
      for (const field of fields) {
        const value = draft[field];
        if (typeof value === 'string' && value) form.setValue(field, value);
      }
      if (!invitedGuestEmail && typeof draft.guestEmail === 'string' && draft.guestEmail) {
        form.setValue('guestEmail', draft.guestEmail);
      }
    }
    const subscription = form.watch((values) => {
      saveBookingDraft(eventId, {
        guestName: values.guestName ?? '',
        guestEmail: values.guestEmail ?? '',
        guestPhone: values.guestPhone ?? '',
        guestNotes: values.guestNotes ?? '',
      });
    });
    return () => subscription.unsubscribe();
  }, [eventId, form, invitedGuestEmail]);

  // Back from Stripe with "cancel": free the slot the checkout was holding.
  React.useEffect(() => {
    if (query.checkout !== 'canceled') return;
    const sessionId = readOpenCheckout(eventId);
    saveOpenCheckout(eventId, null);
    if (sessionId) void releaseCheckout(sessionId);
    setNotice('canceled');
    void setQuery({ checkout: null, step: '2' }, { history: 'replace' });
  }, [query.checkout, eventId, setQuery]);

  // Back from Stripe with the browser's back button (page restored from the
  // back/forward cache): the button must not stay on "Opening payment…".
  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      submittingRef.current = false;
      setSubmitting(false);
      setRedirecting(false);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Open the calendar on the first day with free times.
  React.useEffect(() => {
    if (!isClient || query.date || !filteredValidTimes.length) return;
    const firstDay = startOfDay(toZonedTime(filteredValidTimes[0], timezone));
    void setQuery({ date: firstDay }, { history: 'replace' });
  }, [isClient, query.date, filteredValidTimes, timezone, setQuery]);

  // Private booking links: preselect the one shared slot.
  React.useEffect(() => {
    if (!lockedSlot || !validTimes.length || query.time) return;
    void setQuery({ time: validTimes[0], step: '2' }, { history: 'replace' });
  }, [lockedSlot, validTimes, query.time, setQuery]);

  const handleDateSelect = React.useCallback(
    (date: Date) => {
      setErrorKey(null);
      void setQuery({ date });
    },
    [setQuery],
  );

  const handleTimeSelect = React.useCallback(
    (time: Date) => {
      setErrorKey(null);
      setNotice(null);
      void setQuery({ time, step: '2' });
    },
    [setQuery],
  );

  const handleTimezoneChange = React.useCallback(
    (newTimezone: string) => {
      form.setValue('timezone', newTimezone);
      void setQuery({ timezone: newTimezone }, { history: 'replace' });
    },
    [form, setQuery],
  );

  const goToStepOne = React.useCallback(() => {
    setErrorKey(null);
    void setQuery({ step: '1' });
  }, [setQuery]);

  const handleConfirm = React.useCallback(async () => {
    if (submittingRef.current) return;
    if (!selectedTime) {
      goToStepOne();
      return;
    }

    setErrorKey(null);
    setNotice(null);
    form.setValue('startTime', selectedTime);
    form.setValue('date', selectedDate ?? startOfDay(selectedTime));
    if (!form.getValues('timezone')) form.setValue('timezone', timezone);

    const valid = await form.trigger(undefined, { shouldFocus: true });
    if (!valid) return;

    submittingRef.current = true;
    setSubmitting(true);
    let leavingPage = false;

    try {
      const values = form.getValues();

      if (price === 0) {
        const result = await createMeeting({
          ...values,
          eventId,
          clerkUserId,
          locale,
          inviteToken,
        });
        if (result?.error) {
          setErrorKey(errorKeyFor(result.code));
          return;
        }
        clearBookingDraft(eventId);
        const meetingId = result && 'meeting' in result ? result.meeting?.id : undefined;
        const params = new URLSearchParams(
          meetingId
            ? { meeting: meetingId }
            : { startTime: values.startTime.toISOString(), timezone: values.timezone },
        );
        leavingPage = true;
        router.push(`/${locale}/${username}/${eventSlug}/success?${params.toString()}`);
        return;
      }

      // One checkout at a time: close the one this tab left unfinished (it may
      // be for another time or email) so its slot isn't held for nothing.
      const previousCheckout = readOpenCheckout(eventId);
      if (previousCheckout) {
        saveOpenCheckout(eventId, null);
        await releaseCheckout(previousCheckout);
      }

      // Lets the booking page show this guest's own held slot if they return.
      document.cookie = `eleva_booking_email=${encodeURIComponent(values.guestEmail)}; path=/; max-age=3600; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`;

      const response = await fetch('/api/create-payment-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          eventId,
          clerkUserId,
          price,
          meetingData: {
            guestName: values.guestName,
            guestEmail: values.guestEmail,
            guestPhone: values.guestPhone || undefined,
            guestNotes: values.guestNotes || undefined,
            startTime: values.startTime.toISOString(),
            timezone: values.timezone || 'UTC',
            locale,
          },
          username,
          eventSlug,
          inviteToken,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        url?: string;
        sessionId?: string;
        code?: string;
      };

      if (!response.ok || !data.url) {
        setErrorKey(errorKeyFor(data.code, response.status));
        return;
      }

      validateCheckoutUrl(data.url);
      if (data.sessionId) saveOpenCheckout(eventId, data.sessionId);
      leavingPage = true;
      setRedirecting(true);
      window.location.assign(data.url);
    } catch (error) {
      console.error('[MeetingForm] booking failed', error);
      setErrorKey('generic');
    } finally {
      if (!leavingPage) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }, [
    selectedTime,
    selectedDate,
    goToStepOne,
    form,
    timezone,
    price,
    eventId,
    clerkUserId,
    locale,
    inviteToken,
    router,
    username,
    eventSlug,
  ]);

  if (!isClient) {
    return <BookingLoadingSkeleton />;
  }

  const steps = [
    { id: '1', label: t('steps.dateTime') },
    { id: '2', label: t('steps.details') },
    ...(price > 0 ? [{ id: '3', label: t('steps.payment') }] : []),
  ];
  const activeStep = redirecting ? '3' : currentStep;

  return (
    <Form {...form}>
      <form
        className="space-y-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (currentStep === '2') void handleConfirm();
        }}
      >
        <ol className="mb-6 flex w-full flex-wrap items-center justify-center gap-2 sm:gap-4">
          {steps.map((step, index) => (
            <li key={step.id} className="flex items-center gap-2">
              {index > 0 ? (
                <span aria-hidden className="h-px w-4 bg-eleva-neutral-200 md:w-6" />
              ) : null}
              <span
                aria-current={activeStep === step.id ? 'step' : undefined}
                className={cn(
                  'flex size-7 items-center justify-center rounded-full text-sm font-medium',
                  activeStep === step.id
                    ? 'bg-eleva-primary text-white'
                    : 'bg-eleva-neutral-900/5 text-eleva-neutral-900/60',
                )}
              >
                {step.id}
              </span>
              <span
                className={cn(
                  'text-sm',
                  activeStep === step.id
                    ? 'font-medium text-eleva-neutral-900'
                    : 'text-eleva-neutral-900/60',
                )}
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>

        <BookingLayout
          expert={{
            id: clerkUserId,
            name: expertName,
            imageUrl: expertImageUrl,
            location: expertLocation,
            username,
          }}
          event={{
            id: eventId,
            title: eventTitle,
            description: eventDescription,
            duration: eventDuration,
            price,
            location: eventLocation,
          }}
          validTimes={filteredValidTimes}
          onDateSelect={handleDateSelect}
          onTimeSlotSelect={handleTimeSelect}
          selectedDate={selectedDate}
          selectedTime={selectedTime}
          timezone={timezone}
          onTimezoneChange={handleTimezoneChange}
          showCalendar={currentStep === '1'}
          blockedDates={blockedDates}
          shareable={!inviteToken}
        >
          {currentStep === '2' && selectedTime ? (
            redirecting ? (
              <RedirectingToPayment />
            ) : (
              <DetailsStep
                form={form}
                selectedTime={selectedTime}
                timezone={timezone}
                intlLocale={intlLocale}
                expertName={expertName}
                price={price}
                invitedGuestEmail={invitedGuestEmail}
                submitting={submitting}
                notice={notice}
                errorKey={errorKey}
                onBack={goToStepOne}
                onPickAnotherTime={goToStepOne}
                onConfirm={handleConfirm}
              />
            )
          ) : null}
        </BookingLayout>
      </form>
    </Form>
  );
}

function DetailsStep({
  form,
  selectedTime,
  timezone,
  intlLocale,
  expertName,
  price,
  invitedGuestEmail,
  submitting,
  notice,
  errorKey,
  onBack,
  onPickAnotherTime,
  onConfirm,
}: {
  form: UseFormReturn<BookingFormValues>;
  selectedTime: Date;
  timezone: string;
  intlLocale: string;
  expertName: string;
  price: number;
  invitedGuestEmail?: string;
  submitting: boolean;
  notice: 'canceled' | null;
  errorKey: ErrorMessageKey | null;
  onBack: () => void;
  onPickAnotherTime: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations('BookingForm');
  const notesLength = (useWatch({ control: form.control, name: 'guestNotes' }) ?? '').length;

  const formattedDate = new Intl.DateTimeFormat(intlLocale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timezone,
  }).format(selectedTime);
  const dateLabel = formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1);
  const timeLabel = new Intl.DateTimeFormat(intlLocale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  }).format(selectedTime);

  return (
    <div className="rounded-lg border border-eleva-neutral-200 bg-white p-6">
      <h2 className="font-serif text-xl font-normal tracking-tight text-eleva-primary">
        {t('details.title')}
      </h2>
      <div className="mt-3 flex flex-col gap-1.5 rounded-md bg-eleva-neutral-50 p-3 text-sm text-eleva-neutral-900/80">
        <p className="flex items-center gap-2">
          <CalendarIcon className="size-4 shrink-0" aria-hidden />
          {dateLabel}
        </p>
        <p className="flex items-center gap-2">
          <Clock className="size-4 shrink-0" aria-hidden />
          {timeLabel}
        </p>
        <p className="flex items-center gap-2">
          <Globe className="size-4 shrink-0" aria-hidden />
          {timezone.replace(/_/g, ' ')}
        </p>
        <button
          type="button"
          onClick={onBack}
          disabled={submitting}
          className="mt-1 self-start text-sm font-medium text-eleva-primary underline-offset-4 hover:underline disabled:opacity-50"
        >
          {t('details.changeTime')}
        </button>
      </div>

      {notice === 'canceled' ? (
        <div
          role="status"
          className="mt-4 flex gap-2 rounded-md border border-eleva-neutral-200 bg-eleva-neutral-50 p-3 text-sm text-eleva-neutral-900/80"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{t('notices.paymentCanceled')}</p>
        </div>
      ) : null}

      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <FormField
          control={form.control}
          name="guestName"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('details.nameLabel')}</FormLabel>
              <FormControl>
                <Input autoComplete="name" maxLength={100} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="guestEmail"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('details.emailLabel')}</FormLabel>
              <FormControl>
                <Input
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  maxLength={120}
                  placeholder={t('details.emailPlaceholder')}
                  readOnly={Boolean(invitedGuestEmail)}
                  {...field}
                />
              </FormControl>
              <FormDescription>
                {invitedGuestEmail ? t('details.invitedEmailHint') : t('details.emailHint')}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="guestPhone"
          render={({ field }) => (
            <FormItem className="md:col-span-2">
              <FormLabel>{t('details.phoneLabel')}</FormLabel>
              <FormControl>
                <Input
                  type="tel"
                  autoComplete="tel"
                  maxLength={30}
                  placeholder="+351 912 345 678"
                  {...field}
                  value={field.value ?? ''}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="guestNotes"
          render={({ field }) => (
            <FormItem className="md:col-span-2">
              <FormLabel>{t('details.notesLabel')}</FormLabel>
              <FormControl>
                <Textarea
                  placeholder={t('details.notesPlaceholder')}
                  className="min-h-28"
                  maxLength={MAX_GUEST_NOTES_LENGTH}
                  {...field}
                  value={field.value ?? ''}
                />
              </FormControl>
              <FormDescription className="flex justify-between gap-4">
                <span>{t('details.notesHint', { expertName })}</span>
                <span className="shrink-0 tabular-nums">
                  {notesLength}/{MAX_GUEST_NOTES_LENGTH}
                </span>
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      {errorKey ? (
        <div
          role="alert"
          className="mt-5 flex gap-2 rounded-md border border-eleva-danger/30 bg-eleva-danger/5 p-3 text-sm text-eleva-danger"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="space-y-2">
            <p>{t(`errors.${errorKey}`)}</p>
            {PICK_ANOTHER_TIME_ERRORS.has(errorKey) ? (
              <button
                type="button"
                onClick={onPickAnotherTime}
                className="font-medium underline underline-offset-4"
              >
                {t('details.pickAnotherTime')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" variant="outline" onClick={onBack} disabled={submitting}>
          {t('details.back')}
        </Button>
        <Button
          type="button"
          onClick={onConfirm}
          loading={submitting}
          className="bg-eleva-primary text-white hover:bg-eleva-primary/90"
        >
          {submitting
            ? price > 0
              ? t('details.openingPayment')
              : t('details.booking')
            : price > 0
              ? t('details.continueToPayment')
              : t('details.confirmBooking')}
        </Button>
      </div>
      {price > 0 ? (
        <p className="mt-3 flex items-center justify-end gap-1.5 text-xs text-eleva-neutral-900/60">
          <Lock className="size-3.5" aria-hidden />
          {t('details.securePayment')}
        </p>
      ) : null}
    </div>
  );
}

function RedirectingToPayment() {
  const t = useTranslations('BookingForm');
  return (
    <div
      role="status"
      className="flex flex-col items-center justify-center rounded-lg border border-eleva-neutral-200 bg-white px-6 py-12 text-center"
    >
      <span
        aria-hidden
        className="size-8 animate-spin rounded-full border-2 border-eleva-primary border-t-transparent"
      />
      <p className="mt-4 font-medium text-eleva-neutral-900">{t('redirecting.title')}</p>
      <p className="mt-1 text-sm text-eleva-neutral-900/60">{t('redirecting.description')}</p>
    </div>
  );
}

export function MeetingForm(props: MeetingFormProps) {
  return (
    <Suspense fallback={<BookingLoadingSkeleton />}>
      <MeetingFormContent {...props} />
    </Suspense>
  );
}
