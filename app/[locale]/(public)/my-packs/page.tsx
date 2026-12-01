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
import { desc, eq } from 'drizzle-orm';
import { Package, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const PACK_STATUSES = ['active', 'fully_redeemed', 'expired', 'cancelled'] as const;
type PackStatus = (typeof PACK_STATUSES)[number];

function isPackStatus(value: string): value is PackStatus {
  return (PACK_STATUSES as readonly string[]).includes(value);
}

export default async function MyPacksPage(props: PageProps) {
  const { locale } = await props.params;
  const searchParams = await props.searchParams;
  const email =
    typeof searchParams.email === 'string' ? searchParams.email.trim().toLowerCase() : '';
  const t = await getTranslations({ locale, namespace: 'MyPacks' });
  const intlLocale = getIntlLocale(locale);

  if (!email) {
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
            <form className="space-y-4">
              <div className="flex gap-2">
                <Input
                  name="email"
                  type="email"
                  placeholder={t('emailPlaceholder')}
                  required
                  className="flex-1"
                />
                <Button type="submit">
                  <Search className="mr-2 h-4 w-4" />
                  {t('lookUp')}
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
    .where(eq(PackPurchaseTable.buyerEmail, email))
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
        <p className="mt-2 text-muted-foreground">
          {t.rich('showingFor', { email, strong: (chunks) => <strong>{chunks}</strong> })}
        </p>
        <form className="mt-4 flex justify-center gap-2">
          <Input
            name="email"
            type="email"
            defaultValue={email}
            placeholder={t('emailPlaceholder')}
            className="max-w-xs"
          />
          <Button type="submit" variant="outline" size="sm">
            {t('change')}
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
