import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { db } from '@/drizzle/db';
import { PackPurchaseTable, ProfileTable, SessionPackTable } from '@/drizzle/schema';
import { localizeContent, PACK_TRANSLATABLE_FIELDS } from '@/lib/i18n/content';
import { contentLang, expertContentOptions } from '@/lib/i18n/public-content';
import { getIntlLocale } from '@/lib/i18n/utils';
import { MY_PACKS_COOKIE, verifyMyPacksToken } from '@/lib/utils/server/my-packs-token';
import { closeMyPacks, requestMyPacksLink } from '@/server/actions/my-packs';
import { desc, eq } from 'drizzle-orm';
import { Mail, Package } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import Link from 'next/link';

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// A personal page: keep it out of search engines.
export const metadata: Metadata = { robots: { index: false, follow: false } };

const PACK_STATUSES = ['active', 'fully_redeemed', 'expired', 'cancelled'] as const;
type PackStatus = (typeof PACK_STATUSES)[number];

function isPackStatus(value: string): value is PackStatus {
  return (PACK_STATUSES as readonly string[]).includes(value);
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** Message shown above the form for a `?status=` value. */
const NOTICES = new Map([
  ['invalid-link', 'linkInvalid'],
  ['invalid', 'emailInvalid'],
  ['limited', 'tooManyRequests'],
  ['unverified', 'notVerified'],
] as const);

/**
 * Clients have no account. Packs are shown only to someone who opened a signed
 * link we emailed (see lib/utils/server/my-packs-token.ts): `/api/my-packs/open`
 * checks the link and leaves its token in a cookie, read here. Everyone else
 * gets the form that emails such a link.
 */
export default async function MyPacksPage(props: PageProps) {
  const { locale } = await props.params;
  const searchParams = await props.searchParams;
  const t = await getTranslations({ locale, namespace: 'MyPacks' });
  const intlLocale = getIntlLocale(locale);

  const access = verifyMyPacksToken((await cookies()).get(MY_PACKS_COOKIE)?.value);

  if (!access) {
    const status = single(searchParams.status);

    if (status === 'sent') {
      return (
        <div className="container flex min-h-[60vh] items-center justify-center py-16">
          <Card className="mx-auto w-full max-w-md">
            <CardHeader className="text-center">
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
                <Mail className="h-8 w-8 text-primary" />
              </div>
              <CardTitle className="text-2xl">{t('linkSentTitle')}</CardTitle>
              <CardDescription>{t('linkSentDescription')}</CardDescription>
            </CardHeader>
            <CardContent className="text-center">
              <Button asChild variant="outline">
                <Link href={`/${locale}/my-packs`}>{t('useAnotherEmail')}</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      );
    }

    const noticeKey = (
      NOTICES as ReadonlyMap<
        string,
        'linkInvalid' | 'emailInvalid' | 'tooManyRequests' | 'notVerified'
      >
    ).get(status);
    const notice = noticeKey ? t(noticeKey) : null;

    return (
      <div className="container flex min-h-[60vh] items-center justify-center py-16">
        <Card className="mx-auto w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
              <Package className="h-8 w-8 text-primary" />
            </div>
            <CardTitle className="text-2xl">{t('title')}</CardTitle>
            <CardDescription>{t('lookupDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            {notice && (
              <p role="alert" className="mb-4 text-center text-sm text-destructive">
                {notice}
              </p>
            )}
            <form action={requestMyPacksLink} className="space-y-4">
              <input type="hidden" name="locale" value={locale} />
              <div className="flex gap-2">
                <Input
                  name="email"
                  type="email"
                  // Links in emails sent before the signed links carried the address.
                  defaultValue={single(searchParams.email)}
                  placeholder={t('emailPlaceholder')}
                  aria-label={t('emailLabel')}
                  autoComplete="email"
                  required
                  className="flex-1"
                />
                <Button type="submit">
                  <Mail className="mr-2 h-4 w-4" />
                  {t('sendLink')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  const rawPurchases = await db
    .select({
      id: PackPurchaseTable.id,
      promotionCode: PackPurchaseTable.promotionCode,
      maxRedemptions: PackPurchaseTable.maxRedemptions,
      redemptionsUsed: PackPurchaseTable.redemptionsUsed,
      status: PackPurchaseTable.status,
      expiresAt: PackPurchaseTable.expiresAt,
      createdAt: PackPurchaseTable.createdAt,
      name: SessionPackTable.name,
      description: SessionPackTable.description,
      translations: SessionPackTable.translations,
      contentLocale: ProfileTable.contentLocale,
      languages: ProfileTable.languages,
    })
    .from(PackPurchaseTable)
    .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
    .leftJoin(ProfileTable, eq(ProfileTable.clerkUserId, SessionPackTable.clerkUserId))
    .where(
      access.scope === 'email'
        ? eq(PackPurchaseTable.buyerEmail, access.email)
        : // A link from an email about one pack opens that pack only.
          eq(PackPurchaseTable.id, access.purchaseId),
    )
    .orderBy(desc(PackPurchaseTable.createdAt));

  const purchases = rawPurchases.map((p) => {
    // Pack name and description in the visitor's language.
    const options = expertContentOptions(p);
    const pack = localizeContent(p, PACK_TRANSLATABLE_FIELDS, locale, options);
    return {
      ...p,
      packName: pack.name,
      packDescription: pack.description,
      packNameLang: contentLang(p.translations, 'name', locale, options),
      packDescriptionLang: contentLang(p.translations, 'description', locale, options),
      maskedPromoCode: p.promotionCode.length > 4 ? p.promotionCode.slice(0, 4) + '****' : '****',
    };
  });

  return (
    <div className="container max-w-2xl py-16">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        {access.scope === 'email' && (
          <p className="mt-2 text-muted-foreground">
            {t.rich('showingFor', {
              email: access.email,
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </p>
        )}
        {/* Forgets the opened link and shows the form that emails one for an address. */}
        <form action={closeMyPacks} className="mt-4">
          <input type="hidden" name="locale" value={locale} />
          <Button type="submit" variant="outline" size="sm">
            {access.scope === 'email' ? t('useAnotherEmail') : t('seeAllPacks')}
          </Button>
        </form>
      </div>

      {purchases.length > 0 ? (
        <div className="space-y-4">
          {purchases.map((purchase) => {
            const remaining = purchase.maxRedemptions - purchase.redemptionsUsed;
            const progressPercent =
              purchase.maxRedemptions > 0
                ? (purchase.redemptionsUsed / purchase.maxRedemptions) * 100
                : 0;
            const isExpired = purchase.expiresAt && new Date(purchase.expiresAt) < new Date();
            const displayStatus =
              isExpired && purchase.status === 'active' ? 'expired' : purchase.status;

            return (
              <Card key={purchase.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                        <Package className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <CardTitle className="text-base" lang={purchase.packNameLang}>
                          {purchase.packName}
                        </CardTitle>
                        {purchase.packDescription && (
                          <CardDescription className="mt-1" lang={purchase.packDescriptionLang}>
                            {purchase.packDescription}
                          </CardDescription>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={
                        displayStatus === 'active'
                          ? 'default'
                          : displayStatus === 'fully_redeemed'
                            ? 'secondary'
                            : 'destructive'
                      }
                    >
                      {isPackStatus(displayStatus) ? t(`status.${displayStatus}`) : displayStatus}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">{t('sessionsUsed')}</span>
                      <span className="font-medium">
                        {purchase.redemptionsUsed} / {purchase.maxRedemptions}
                      </span>
                    </div>
                    <Progress value={progressPercent} className="h-2" />
                    {remaining > 0 && displayStatus === 'active' && (
                      <p className="text-sm font-medium text-green-600">
                        {t('remaining', { count: remaining })}
                      </p>
                    )}
                  </div>

                  {displayStatus === 'active' && remaining > 0 && (
                    <div className="rounded-lg border bg-muted/50 p-3">
                      <p className="text-xs text-muted-foreground">{t('promoCode')}</p>
                      <p className="mt-1 font-mono text-lg font-bold tracking-wider text-primary">
                        {purchase.maskedPromoCode}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{t('fullCodeSent')}</p>
                      {purchase.expiresAt && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('validUntil', {
                            date: new Date(purchase.expiresAt).toLocaleDateString(intlLocale, {
                              month: 'long',
                              day: 'numeric',
                              year: 'numeric',
                            }),
                          })}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="text-xs text-muted-foreground">
                    {t('purchased', {
                      date: new Date(purchase.createdAt).toLocaleDateString(intlLocale, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      }),
                    })}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="text-center">
          <CardContent className="pb-8 pt-8">
            <Package className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
            <h3 className="mb-2 text-lg font-semibold">{t('noneTitle')}</h3>
            <p className="text-muted-foreground">{t('noneDescription')}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
