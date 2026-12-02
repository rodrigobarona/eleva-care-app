import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  createTableCellStyle,
  ELEVA_BUTTON_STYLES,
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
  ELEVA_TYPOGRAPHY,
} from '@/emails/utils/brand-constants';
import {
  cleanEmailName,
  EMAIL_INTL_LOCALE,
  normalizeLocale,
  type SupportedLocale,
} from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

interface PackPurchaseConfirmationProps {
  buyerName?: string;
  packName?: string;
  eventName?: string;
  expertName?: string;
  sessionsCount?: number;
  promotionCode?: string;
  expiresAt?: string;
  bookingUrl?: string;
  /** Signed link to this purchase; without it the button opens the lookup page. */
  myPacksUrl?: string;
  locale?: string;
}

const i18n: Record<SupportedLocale, Record<string, string>> = {
  en: {
    successTitle: 'Session Pack Purchased!',
    successSubtitle: 'Your sessions are ready to be booked',
    greeting: 'Hello',
    intro:
      'Your session pack has been purchased successfully. Use the promotion code below when booking your sessions.',
    detailsTitle: 'Pack Details',
    pack: 'Pack',
    event: 'Event',
    expert: 'Expert',
    sessions: 'Sessions',
    validUntil: 'Valid Until',
    promoTitle: 'Your Promotion Code',
    promoInstructions:
      'Enter this code at checkout when booking your sessions to apply a 100% discount:',
    howToUse: 'How to use your code',
    step1: "Go to the expert's booking page and select a time slot",
    step2: 'Proceed to checkout',
    step3: 'Enter the promotion code in the discount field',
    step4: 'The session will be free — your pack covers it!',
    bookNow: 'Book a Session',
    viewPacks: 'View My Packs',
    supportNote: 'Need assistance?',
    supportText:
      'If you have any questions about your session pack, please contact our support team.',
    thanks: 'Thank you for choosing Eleva Care!',
  },
  pt: {
    successTitle: 'Pack de sessões adquirido!',
    successSubtitle: 'As suas sessões estão prontas a marcar',
    greeting: 'Olá',
    intro:
      'A compra do seu pack de sessões foi concluída. Utilize o código promocional abaixo quando marcar as suas sessões.',
    detailsTitle: 'Detalhes do pack',
    pack: 'Pack',
    event: 'Serviço',
    expert: 'Especialista',
    sessions: 'Sessões',
    validUntil: 'Válido até',
    promoTitle: 'O seu código promocional',
    promoInstructions:
      'Introduza este código no pagamento, ao marcar cada sessão, para obter um desconto de 100%:',
    howToUse: 'Como usar o seu código',
    step1: 'Aceda à página de marcações do especialista e escolha um horário',
    step2: 'Avance para o pagamento',
    step3: 'Introduza o código promocional no campo de desconto',
    step4: 'A sessão fica sem custos — já está incluída no seu pack!',
    bookNow: 'Marcar sessão',
    viewPacks: 'Ver os meus packs',
    supportNote: 'Precisa de ajuda?',
    supportText:
      'Se tiver alguma dúvida sobre o seu pack de sessões, contacte a nossa equipa de apoio ao cliente.',
    thanks: 'Obrigado por escolher a Eleva Care!',
  },
  br: {
    successTitle: 'Pacote de sessões adquirido!',
    successSubtitle: 'Suas sessões estão prontas para agendar',
    greeting: 'Olá',
    intro:
      'Seu pacote de sessões foi adquirido com sucesso. Use o código promocional abaixo ao agendar suas sessões.',
    detailsTitle: 'Detalhes do pacote',
    pack: 'Pacote',
    event: 'Serviço',
    expert: 'Especialista',
    sessions: 'Sessões',
    validUntil: 'Válido até',
    promoTitle: 'Seu código promocional',
    promoInstructions:
      'Digite este código no checkout ao agendar suas sessões para aplicar um desconto de 100%:',
    howToUse: 'Como usar seu código',
    step1: 'Acesse a página de agendamento do especialista e escolha um horário',
    step2: 'Siga para o checkout',
    step3: 'Digite o código promocional no campo de desconto',
    step4: 'A sessão sai de graça — seu pacote cobre!',
    bookNow: 'Agendar sessão',
    viewPacks: 'Ver meus pacotes',
    supportNote: 'Precisa de ajuda?',
    supportText:
      'Se tiver alguma dúvida sobre seu pacote de sessões, fale com a nossa equipe de suporte.',
    thanks: 'Obrigado por escolher a Eleva Care!',
  },
  es: {
    successTitle: '¡Pack de sesiones comprado!',
    successSubtitle: 'Tus sesiones están listas para reservar',
    greeting: 'Hola',
    intro:
      'Tu compra se ha completado correctamente. Usa el código promocional que encontrarás abajo cuando reserves tus sesiones.',
    detailsTitle: 'Detalles del pack',
    pack: 'Pack',
    event: 'Servicio',
    expert: 'Especialista',
    sessions: 'Sesiones',
    validUntil: 'Válido hasta',
    promoTitle: 'Tu código promocional',
    promoInstructions:
      'Introduce este código al pagar, cuando reserves cada sesión, para aplicar un descuento del 100%:',
    howToUse: 'Cómo usar tu código',
    step1: 'Ve a la página de reservas del especialista y elige una hora',
    step2: 'Continúa hasta el pago',
    step3: 'Introduce el código promocional en el campo de descuento',
    step4: '¡La sesión te sale gratis, ya está incluida en tu pack!',
    bookNow: 'Reservar sesión',
    viewPacks: 'Ver mis packs',
    supportNote: '¿Necesitas ayuda?',
    supportText:
      'Si tienes alguna pregunta sobre tu pack de sesiones, ponte en contacto con nuestro equipo de atención al cliente.',
    thanks: '¡Gracias por elegir Eleva Care!',
  },
};

/** Stand-ins when a name is missing, in the reader's language. */
const FALLBACKS: Record<SupportedLocale, { pack: string; event: string; expert: string }> = {
  en: { pack: 'Your session pack', event: 'Your sessions', expert: 'Your expert' },
  pt: { pack: 'O seu pack de sessões', event: 'As suas sessões', expert: 'O seu especialista' },
  br: { pack: 'Seu pacote de sessões', event: 'Suas sessões', expert: 'Seu especialista' },
  es: { pack: 'Tu pack de sesiones', event: 'Tus sesiones', expert: 'Tu especialista' },
};

const SUBJECTS: Record<SupportedLocale, (count: number) => string> = {
  en: (count) => `Your ${count}-session pack is ready!`,
  pt: (count) => `O seu pack de ${count} sessões está pronto!`,
  br: (count) => `Seu pacote de ${count} sessões está pronto!`,
  es: (count) => `¡Tu pack de ${count} sesiones está listo!`,
};

/** Subject of the pack purchase confirmation (en / pt / br / es). */
export function packPurchaseConfirmationSubject({
  sessionsCount,
  locale,
}: {
  sessionsCount: number;
  locale?: string | null;
}): string {
  return SUBJECTS[normalizeLocale(locale)](sessionsCount);
}

/**
 * Email sent to the buyer after a successful session-pack purchase. Renders
 * pack details, the promotion code to apply at booking, and a CTA linking to
 * the booking page. Localized for `en` / `pt` / `es` / `pt-BR`.
 *
 * Realistic sample values live only in `PreviewProps` so React Email's dev
 * preview is rich while production rendering can never inherit them.
 *
 * @example
 * ```tsx
 * <PackPurchaseConfirmation
 *   buyerName="Matilde Henriques"
 *   packName="5-Session Wellness Pack"
 *   eventName="Wellness Consultation"
 *   expertName="Patricia Mota"
 *   sessionsCount={5}
 *   promotionCode="PACK-XY7K9M"
 *   expiresAt="2026-09-01T00:00:00.000Z"
 *   bookingUrl="https://eleva.care/en/dr-maria-santos"
 *   myPacksUrl="https://eleva.care/api/my-packs/open?locale=en&token=…"
 *   locale="en"
 * />
 * ```
 */
export const PackPurchaseConfirmation = ({
  buyerName: rawBuyerName = '',
  packName: rawPackName,
  eventName: rawEventName,
  expertName: rawExpertName,
  sessionsCount = 0,
  promotionCode = '',
  expiresAt = '',
  bookingUrl = 'https://eleva.care',
  myPacksUrl = '',
  locale = 'en',
}: PackPurchaseConfirmationProps) => {
  const lang = normalizeLocale(locale);
  const t = i18n[lang];
  const buyerName = cleanEmailName(rawBuyerName);
  const packName = rawPackName?.trim() || FALLBACKS[lang].pack;
  const eventName = rawEventName?.trim() || FALLBACKS[lang].event;
  const expertName = rawExpertName?.trim() || FALLBACKS[lang].expert;
  const localeTag = EMAIL_INTL_LOCALE[lang];
  // Guard against missing or malformed `expiresAt` so the "Valid Until" row
  // never renders the literal string "Invalid Date".
  const expiryDate = expiresAt ? new Date(expiresAt) : null;
  const formattedExpiry =
    expiryDate && !isNaN(expiryDate.getTime())
      ? expiryDate.toLocaleDateString(localeTag, {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
      : '—';

  const subject = `${t.successTitle} - ${packName}`;
  // Only append the promo code to the inbox preview when it's actually
  // present. Without this guard the preview reads "Use the code  to redeem"
  // (double space + dangling clause) when the code is missing.
  const previewText = promotionCode ? `${t.promoInstructions} ${promotionCode}` : t.successTitle;

  return (
    <EmailLayout
      subject={subject}
      previewText={previewText}
      headerVariant="branded"
      footerVariant="default"
      locale={lang}
    >
      <Section style={ELEVA_CARD_STYLES.success}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading2,
            margin: '0 0 8px 0',
            textAlign: 'center' as const,
          }}
        >
          {t.successTitle}
        </Heading>
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
            textAlign: 'center' as const,
            fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
          }}
        >
          {t.successSubtitle}
        </Text>
      </Section>

      <Section style={{ margin: '32px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>
          {buyerName ? `${t.greeting} ${buyerName},` : `${t.greeting},`}
        </Text>
        <Text style={ELEVA_TEXT_STYLES.bodyRegular}>{t.intro}</Text>
      </Section>

      <Section style={ELEVA_CARD_STYLES.branded}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 24px 0',
            borderBottom: `2px solid ${ELEVA_COLORS.primary}`,
            paddingBottom: '12px',
          }}
        >
          {t.detailsTitle}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          <tr>
            <td style={createTableCellStyle(true)}>{t.pack}:</td>
            <td style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}>
              {packName}
            </td>
          </tr>
          <tr>
            <td style={createTableCellStyle(true)}>{t.event}:</td>
            <td style={createTableCellStyle(false, 'right')}>{eventName}</td>
          </tr>
          <tr>
            <td style={createTableCellStyle(true)}>{t.expert}:</td>
            <td style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}>
              {expertName}
            </td>
          </tr>
          <tr>
            <td style={createTableCellStyle(true)}>{t.sessions}:</td>
            <td
              style={{
                ...createTableCellStyle(false, 'right'),
                fontSize: '20px',
                fontWeight: ELEVA_TYPOGRAPHY.weights.bold,
                color: ELEVA_COLORS.success,
              }}
            >
              {sessionsCount}
            </td>
          </tr>
          <tr>
            <td style={createTableCellStyle(true)}>{t.validUntil}:</td>
            <td style={createTableCellStyle(false, 'right')}>{formattedExpiry}</td>
          </tr>
        </table>
      </Section>

      {/* Only render the promo block when there is actually a code to show.
          An empty dashed border with no code in the middle would look like
          a layout bug to the buyer. */}
      {promotionCode && (
        <Section
          style={{
            margin: '32px 0',
            padding: '32px',
            backgroundColor: ELEVA_COLORS.neutral.extraLight,
            borderRadius: '12px',
            border: `2px dashed ${ELEVA_COLORS.primary}`,
            textAlign: 'center' as const,
          }}
        >
          <Text
            style={{
              ...ELEVA_TEXT_STYLES.heading3,
              margin: '0 0 12px 0',
              color: ELEVA_COLORS.primary,
            }}
          >
            {t.promoTitle}
          </Text>
          <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 20px 0' }}>
            {t.promoInstructions}
          </Text>
          <div
            style={{
              display: 'inline-block',
              padding: '16px 32px',
              backgroundColor: ELEVA_COLORS.surface,
              borderRadius: '8px',
              border: `2px solid ${ELEVA_COLORS.primary}`,
            }}
          >
            <Text
              style={{
                margin: '0',
                fontSize: '28px',
                fontWeight: ELEVA_TYPOGRAPHY.weights.bold,
                fontFamily: 'monospace',
                color: ELEVA_COLORS.primary,
                letterSpacing: '3px',
              }}
            >
              {promotionCode}
            </Text>
          </div>
        </Section>
      )}

      {/* "How to use your code" steps reference the promo code in the
          previous block. If we don't have a code to redeem, omit the steps
          entirely — otherwise the buyer sees redemption instructions
          ("Visit your expert's booking page... Enter the code...") with
          no code to enter. */}
      {promotionCode && (
        <Section style={ELEVA_CARD_STYLES.default}>
          <Heading style={{ ...ELEVA_TEXT_STYLES.heading3, margin: '0 0 16px 0' }}>
            {t.howToUse}
          </Heading>
          <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
            {[t.step1, t.step2, t.step3, t.step4].map((step, index) => (
              <tr key={index}>
                <td
                  style={{
                    padding: '8px 12px 8px 0',
                    verticalAlign: 'top' as const,
                    width: '32px',
                    fontSize: '16px',
                    fontWeight: ELEVA_TYPOGRAPHY.weights.bold,
                    color: ELEVA_COLORS.primary,
                  }}
                >
                  {index + 1}.
                </td>
                <td style={{ padding: '8px 0', ...ELEVA_TEXT_STYLES.bodyRegular, margin: 0 }}>
                  {step}
                </td>
              </tr>
            ))}
          </table>
        </Section>
      )}

      <Section style={{ textAlign: 'center' as const, margin: '32px 0' }}>
        <EmailButton
          href={bookingUrl}
          style={{
            ...ELEVA_BUTTON_STYLES.primary,
            backgroundColor: ELEVA_COLORS.primary,
            borderColor: ELEVA_COLORS.primary,
            marginRight: '12px',
          }}
        >
          {t.bookNow}
        </EmailButton>
        <EmailButton
          href={myPacksUrl || `${bookingUrl.split('/').slice(0, 4).join('/')}/my-packs`}
          style={ELEVA_BUTTON_STYLES.secondary}
        >
          {t.viewPacks}
        </EmailButton>
      </Section>

      <Hr style={{ margin: '40px 0', borderColor: ELEVA_COLORS.neutral.border }} />

      <Section style={{ ...ELEVA_CARD_STYLES.default, textAlign: 'center' as const }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '0' }}>
          <strong style={{ color: ELEVA_COLORS.primary }}>{t.supportNote}</strong>
          <br />
          {t.supportText}
        </Text>
      </Section>

      <Section
        style={{
          ...ELEVA_CARD_STYLES.branded,
          textAlign: 'center' as const,
          marginTop: '32px',
        }}
      >
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyLarge,
            color: ELEVA_COLORS.primary,
            fontWeight: ELEVA_TYPOGRAPHY.weights.semibold,
            margin: '0',
          }}
        >
          {t.thanks}
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default PackPurchaseConfirmation;

PackPurchaseConfirmation.PreviewProps = {
  buyerName: 'João Silva',
  packName: '5-Session Wellness Pack',
  eventName: 'Wellness Consultation',
  expertName: 'Dr. Maria Santos',
  sessionsCount: 5,
  promotionCode: 'PACK-XY7K9M',
  expiresAt: '2026-09-01T00:00:00.000Z',
  bookingUrl: 'https://eleva.care/en/dr-maria-santos',
  myPacksUrl: 'https://eleva.care/api/my-packs/open?locale=en&token=sample',
  locale: 'en',
} as PackPurchaseConfirmationProps;
