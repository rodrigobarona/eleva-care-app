'use client';

import { Callout, Panel, SettingsSection, StatusBadge } from '@/components/shared/page';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getIntlLocale } from '@/lib/i18n/utils';
import {
  BILLING_COUNTRIES,
  type BillingCountry,
  type BillingProfileInput,
  type BillingProfileStatus,
  createBillingProfileSchema,
  isBillingCountry,
} from '@/lib/invoicing/billing-profile';
import { saveOwnBillingProfile } from '@/server/actions/invoicing';
import { zodResolver } from '@hookform/resolvers/zod';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

/** The stored details; the country may be one the form doesn't offer. */
export type InvoiceDetails = Omit<BillingProfileInput, 'country'> & {
  country: string;
  status: BillingProfileStatus;
};

const STATUS_TONES = { missing: 'neutral', pending: 'warning', confirmed: 'success' } as const;
const FIELD_CLASS = 'border-eleva-neutral-200';
const LABEL_CLASS = 'text-sm font-medium text-eleva-neutral-900';
const ERROR_CLASS = 'text-xs text-eleva-danger';
const HINT_CLASS = 'text-xs text-eleva-neutral-900/60';

/**
 * Account → Billing: who Eleva makes its service-fee invoices out to. Any
 * change is checked by Eleva again before the next invoice.
 */
export function InvoiceDetailsSection({
  details,
  defaults,
}: {
  /** `unavailable`: they couldn't be loaded, so no form is offered. */
  details: InvoiceDetails | null | 'unavailable';
  /** Used until the expert saves their own. */
  defaults: { country: string; invoiceEmail: string };
}) {
  const t = useTranslations('app.billing.billing.invoiceDetails');

  return (
    <SettingsSection id="invoice-details" title={t('title')} description={t('description')}>
      {details === 'unavailable' ? (
        // An empty form here would invite retyping details that already exist.
        <Callout tone="danger">{t('loadError')}</Callout>
      ) : (
        <InvoiceDetailsForm details={details} defaults={defaults} />
      )}
    </SettingsSection>
  );
}

function InvoiceDetailsForm({
  details,
  defaults,
}: {
  details: InvoiceDetails | null;
  defaults: { country: string; invoiceEmail: string };
}) {
  const t = useTranslations('app.billing.billing.invoiceDetails');
  const locale = useLocale();
  const [status, setStatus] = useState<BillingProfileStatus | 'missing'>(
    details?.status ?? 'missing',
  );

  const schema = useMemo(
    () =>
      createBillingProfileSchema({
        required: t('validation.required'),
        tooLong: t('validation.tooLong'),
        email: t('validation.email'),
        taxId: t('validation.taxId'),
        taxIdPt: t('validation.taxIdPt'),
        postcode: t('validation.postcode'),
        postcodePt: t('validation.postcodePt'),
      }),
    [t],
  );

  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([getIntlLocale(locale)], { type: 'region' });
    const [portugal, ...others] = BILLING_COUNTRIES.map((code) => ({
      code,
      name: names.of(code) ?? code,
    }));
    return [portugal, ...others.sort((left, right) => left.name.localeCompare(right.name, locale))];
  }, [locale]);

  const storedCountry = details?.country ?? defaults.country;
  const form = useForm<BillingProfileInput>({
    resolver: zodResolver(schema),
    defaultValues: {
      legalName: details?.legalName ?? '',
      taxId: details?.taxId ?? '',
      addressLine: details?.addressLine ?? '',
      postcode: details?.postcode ?? '',
      city: details?.city ?? '',
      // An unsupported country shows the placeholder and has to be chosen again.
      country: isBillingCountry(storedCountry) ? storedCountry : ('' as BillingCountry),
      invoiceEmail: details?.invoiceEmail ?? defaults.invoiceEmail,
    },
  });
  const { isSubmitting, isDirty } = form.formState;

  async function onSubmit(values: BillingProfileInput) {
    // The request itself can fail (offline, a new deploy) before the action answers.
    const result = await saveOwnBillingProfile(values).catch(
      () => ({ ok: false, error: 'failed' }) as const,
    );
    if (!result.ok) {
      toast.error(t(`errors.${result.error}`));
      return;
    }
    toast.success(result.status === 'confirmed' ? t('savedUnchanged') : t('saved'));
    setStatus(result.status);
    form.reset(values);
  }

  return (
    <div className="space-y-4">
      <Callout tone="info">{t('intro')}</Callout>
      <Panel>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            {/* Locked while saving: an edit made meanwhile would be lost when the form resets. */}
            <fieldset disabled={isSubmitting} className="min-w-0 space-y-5">
              <div className="flex justify-end">
                <StatusBadge tone={STATUS_TONES[status]} dot={status !== 'missing'}>
                  {t(`status.${status}`)}
                </StatusBadge>
              </div>

              <FormField
                control={form.control}
                name="legalName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className={LABEL_CLASS}>{t('fields.legalName')}</FormLabel>
                    <FormControl>
                      <Input {...field} autoComplete="organization" className={FIELD_CLASS} />
                    </FormControl>
                    <p className={HINT_CLASS}>{t('fields.legalNameHint')}</p>
                    <FormMessage className={ERROR_CLASS} />
                  </FormItem>
                )}
              />

              <div className="grid gap-5 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="country"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={LABEL_CLASS}>{t('fields.country')}</FormLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger className={FIELD_CLASS}>
                            <SelectValue placeholder={t('fields.countryPlaceholder')} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {countries.map((country) => (
                            <SelectItem key={country.code} value={country.code}>
                              {country.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage className={ERROR_CLASS} />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="taxId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={LABEL_CLASS}>{t('fields.taxId')}</FormLabel>
                      <FormControl>
                        <Input {...field} autoComplete="off" className={FIELD_CLASS} />
                      </FormControl>
                      <FormMessage className={ERROR_CLASS} />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="addressLine"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className={LABEL_CLASS}>{t('fields.addressLine')}</FormLabel>
                    <FormControl>
                      <Input {...field} autoComplete="street-address" className={FIELD_CLASS} />
                    </FormControl>
                    <FormMessage className={ERROR_CLASS} />
                  </FormItem>
                )}
              />

              <div className="grid gap-5 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="postcode"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={LABEL_CLASS}>{t('fields.postcode')}</FormLabel>
                      <FormControl>
                        <Input {...field} autoComplete="postal-code" className={FIELD_CLASS} />
                      </FormControl>
                      <FormMessage className={ERROR_CLASS} />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="city"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className={LABEL_CLASS}>{t('fields.city')}</FormLabel>
                      <FormControl>
                        <Input {...field} autoComplete="address-level2" className={FIELD_CLASS} />
                      </FormControl>
                      <FormMessage className={ERROR_CLASS} />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="invoiceEmail"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className={LABEL_CLASS}>{t('fields.invoiceEmail')}</FormLabel>
                    <FormControl>
                      <Input {...field} type="email" autoComplete="email" className={FIELD_CLASS} />
                    </FormControl>
                    <p className={HINT_CLASS}>{t('fields.invoiceEmailHint')}</p>
                    <FormMessage className={ERROR_CLASS} />
                  </FormItem>
                )}
              />

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className={HINT_CLASS}>{t('changeNote')}</p>
                <Button type="submit" disabled={isSubmitting || (!isDirty && status !== 'missing')}>
                  {isSubmitting ? t('saving') : t('save')}
                </Button>
              </div>
            </fieldset>
          </form>
        </Form>
      </Panel>
    </div>
  );
}
