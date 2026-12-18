import { PackPurchasesView } from '@/components/features/booking/PackPurchasesView';
import { PageContainer } from '@/components/shared/page';
import { calculateApplicationFee } from '@/config/stripe';
import { db } from '@/drizzle/db';
import { PackPurchaseTable, SessionPackTable } from '@/drizzle/schema';
import { getPrivateLocale } from '@/lib/i18n/private-locale';
import { keptShare } from '@/lib/payments/cancellation-math';
import { auth } from '@clerk/nextjs/server';
import { desc, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import { PacksHeader } from '../_components/PacksHeader';

export default async function PackPurchasesPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect(process.env.NEXT_PUBLIC_CLERK_UNAUTHORIZED_URL || '/');
  }

  const [locale, purchases] = await Promise.all([
    getPrivateLocale(),
    db
      .select({
        id: PackPurchaseTable.id,
        buyerEmail: PackPurchaseTable.buyerEmail,
        buyerName: PackPurchaseTable.buyerName,
        buyerPhone: PackPurchaseTable.buyerPhone,
        promotionCode: PackPurchaseTable.promotionCode,
        maxRedemptions: PackPurchaseTable.maxRedemptions,
        redemptionsUsed: PackPurchaseTable.redemptionsUsed,
        status: PackPurchaseTable.status,
        expiresAt: PackPurchaseTable.expiresAt,
        createdAt: PackPurchaseTable.createdAt,
        currency: PackPurchaseTable.currency,
        grossAmount: PackPurchaseTable.grossAmount,
        platformFeeAmount: PackPurchaseTable.platformFeeAmount,
        netAmount: PackPurchaseTable.netAmount,
        refundedAmount: PackPurchaseTable.refundedAmount,
        packName: SessionPackTable.name,
        packSessionsCount: SessionPackTable.sessionsCount,
        packPrice: SessionPackTable.price,
        packCurrency: SessionPackTable.currency,
      })
      .from(PackPurchaseTable)
      .innerJoin(SessionPackTable, eq(PackPurchaseTable.packId, SessionPackTable.id))
      .where(eq(SessionPackTable.clerkUserId, userId))
      .orderBy(desc(PackPurchaseTable.createdAt)),
  ]);

  const purchasesWithRevenue = purchases.map((purchase) => {
    const grossAmount = purchase.grossAmount ?? purchase.packPrice;
    const platformFeeAmount =
      purchase.platformFeeAmount ?? calculateApplicationFee(purchase.packPrice);
    const netAmount = purchase.netAmount ?? Math.max(grossAmount - platformFeeAmount, 0);
    // A refund takes back the same part of the expert's share and of the fee.
    const refunded = Math.min(purchase.refundedAmount, grossAmount);
    const keptNet = keptShare(netAmount, grossAmount, refunded);

    return {
      ...purchase,
      currency: purchase.currency ?? purchase.packCurrency,
      grossAmount,
      platformFeeAmount: Math.max(grossAmount - refunded - keptNet, 0),
      netAmount: keptNet,
    };
  });

  return (
    <PageContainer>
      <PacksHeader locale={locale} />
      <PackPurchasesView purchases={purchasesWithRevenue} locale={locale} />
    </PageContainer>
  );
}
