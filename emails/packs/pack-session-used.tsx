import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  createTableCellStyle,
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
  ELEVA_TYPOGRAPHY,
} from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

export interface PackSessionUsedProps {
  buyerName?: string;
  packName?: string;
  eventName?: string;
  expertName?: string;
  /** Sessions still available in the pack after this booking. */
  sessionsRemaining: number;
  /** Sessions the pack had in total (hides the "used" row when missing). */
  sessionsTotal?: number;
  myPacksUrl: string;
  locale?: SupportedLocale | string;
}

type Copy = {
  subjectRemaining: (remaining: number) => string;
  subjectAllUsed: string;
  title: string;
  greeting: string;
  booked: string;
  remaining: (remaining: number) => string;
  allUsed: string;
  detailsTitle: string;
  pack: string;
  service: string;
  expert: string;
  used: string;
  left: string;
  usedOf: (used: number, total: number) => string;
  viewPack: string;
  supportNote: string;
  supportText: string;
};

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    subjectRemaining: (n) => `Pack session booked – ${n} left`,
    subjectAllUsed: 'All pack sessions used',
    title: 'Pack session booked',
    greeting: 'Hello',
    booked: 'A session from your pack has been booked.',
    remaining: (n) => `You have ${n} ${n === 1 ? 'session' : 'sessions'} left in your pack.`,
    allUsed: 'All sessions in your pack have been used.',
    detailsTitle: 'Your pack',
    pack: 'Pack',
    service: 'Service',
    expert: 'Expert',
    used: 'Used',
    left: 'Left',
    usedOf: (used, total) => `${used} of ${total}`,
    viewPack: 'View your pack',
    supportNote: 'Need assistance?',
    supportText: 'If you have any questions about your pack, please contact our support team.',
  },
  pt: {
    subjectRemaining: (n) => `Sessão do pacote marcada – ${n === 1 ? 'resta 1' : `restam ${n}`}`,
    subjectAllUsed: 'Todas as sessões do pacote foram usadas',
    title: 'Sessão do pacote marcada',
    greeting: 'Olá',
    booked: 'Foi marcada uma sessão do seu pacote.',
    remaining: (n) =>
      n === 1 ? 'Resta-lhe 1 sessão no pacote.' : `Restam-lhe ${n} sessões no pacote.`,
    allUsed: 'Todas as sessões do seu pacote foram usadas.',
    detailsTitle: 'O seu pacote',
    pack: 'Pacote',
    service: 'Serviço',
    expert: 'Especialista',
    used: 'Usadas',
    left: 'Restantes',
    usedOf: (used, total) => `${used} de ${total}`,
    viewPack: 'Ver o seu pacote',
    supportNote: 'Precisa de ajuda?',
    supportText: 'Se tiver alguma dúvida sobre o seu pacote, contacte a nossa equipa de suporte.',
  },
  br: {
    subjectRemaining: (n) => `Sessão do pacote agendada – ${n === 1 ? 'resta 1' : `restam ${n}`}`,
    subjectAllUsed: 'Todas as sessões do pacote foram usadas',
    title: 'Sessão do pacote agendada',
    greeting: 'Olá',
    booked: 'Uma sessão do seu pacote foi agendada.',
    remaining: (n) =>
      n === 1 ? 'Você ainda tem 1 sessão no pacote.' : `Você ainda tem ${n} sessões no pacote.`,
    allUsed: 'Todas as sessões do seu pacote foram usadas.',
    detailsTitle: 'Seu pacote',
    pack: 'Pacote',
    service: 'Serviço',
    expert: 'Especialista',
    used: 'Usadas',
    left: 'Restantes',
    usedOf: (used, total) => `${used} de ${total}`,
    viewPack: 'Ver seu pacote',
    supportNote: 'Precisa de ajuda?',
    supportText: 'Se tiver alguma dúvida sobre seu pacote, fale com a nossa equipe de suporte.',
  },
  es: {
    subjectRemaining: (n) =>
      `Sesión del paquete reservada – ${n === 1 ? 'queda 1' : `quedan ${n}`}`,
    subjectAllUsed: 'Has usado todas las sesiones del paquete',
    title: 'Sesión del paquete reservada',
    greeting: 'Hola',
    booked: 'Se ha reservado una sesión de tu paquete.',
    remaining: (n) =>
      n === 1 ? 'Te queda 1 sesión en tu paquete.' : `Te quedan ${n} sesiones en tu paquete.`,
    allUsed: 'Has usado todas las sesiones de tu paquete.',
    detailsTitle: 'Tu paquete',
    pack: 'Paquete',
    service: 'Servicio',
    expert: 'Especialista',
    used: 'Usadas',
    left: 'Restantes',
    usedOf: (used, total) => `${used} de ${total}`,
    viewPack: 'Ver tu paquete',
    supportNote: '¿Necesitas ayuda?',
    supportText:
      'Si tienes alguna pregunta sobre tu paquete, contacta con nuestro equipo de soporte.',
  },
};

/** Subject of the "pack session used" email (en / pt / br / es). */
export function packSessionUsedSubject({
  sessionsRemaining,
  locale,
}: {
  sessionsRemaining: number;
  locale?: string | null;
}): string {
  const t = COPY[normalizeLocale(locale)];
  return sessionsRemaining > 0 ? t.subjectRemaining(sessionsRemaining) : t.subjectAllUsed;
}

/**
 * Sent to the client each time a session from their pack is booked: how many
 * sessions are left (or that the pack is used up), with a link to the pack.
 *
 * @example
 * ```tsx
 * <PackSessionUsed
 *   buyerName="Matilde Henriques"
 *   packName="5-Session Wellness Pack"
 *   eventName="Physiotherapy session"
 *   expertName="Patricia Mota"
 *   sessionsRemaining={3}
 *   sessionsTotal={5}
 *   myPacksUrl="https://eleva.care/pt/my-packs?email=matilde%40example.com"
 *   locale="pt"
 * />
 * ```
 */
export const PackSessionUsed = ({
  buyerName: rawBuyerName = '',
  packName,
  eventName,
  expertName,
  sessionsRemaining,
  sessionsTotal,
  myPacksUrl,
  locale,
}: PackSessionUsedProps) => {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];
  const buyerName = cleanEmailName(rawBuyerName);
  const remaining = Math.max(0, sessionsRemaining);
  const subject = packSessionUsedSubject({ sessionsRemaining: remaining, locale: lang });
  const status = remaining > 0 ? t.remaining(remaining) : t.allUsed;
  const used =
    typeof sessionsTotal === 'number' && sessionsTotal > 0
      ? Math.min(sessionsTotal, Math.max(0, sessionsTotal - remaining))
      : null;

  const rows = [
    packName?.trim() ? { label: t.pack, value: packName.trim(), accent: true } : null,
    eventName?.trim() ? { label: t.service, value: eventName.trim(), accent: false } : null,
    expertName?.trim() ? { label: t.expert, value: expertName.trim(), accent: true } : null,
    used !== null && sessionsTotal
      ? { label: t.used, value: t.usedOf(used, sessionsTotal), accent: false }
      : null,
    { label: t.left, value: String(remaining), accent: false },
  ].filter((row): row is { label: string; value: string; accent: boolean } => row !== null);

  return (
    <EmailLayout
      subject={subject}
      previewText={`${t.booked} ${status}`}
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
          {t.title}
        </Heading>
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
            textAlign: 'center' as const,
            fontWeight: ELEVA_TYPOGRAPHY.weights.medium,
          }}
        >
          {status}
        </Text>
      </Section>

      <Section style={{ margin: '32px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>
          {buyerName ? `${t.greeting} ${buyerName},` : `${t.greeting},`}
        </Text>
        <Text style={ELEVA_TEXT_STYLES.bodyRegular}>{t.booked}</Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, fontWeight: 600 }}>{status}</Text>
      </Section>

      <Section style={ELEVA_CARD_STYLES.branded}>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading3, margin: '0 0 24px 0' }}>
          {t.detailsTitle}
        </Heading>
        <table style={{ width: '100%', borderCollapse: 'collapse' as const }}>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td style={createTableCellStyle(true)}>{row.label}:</td>
                <td
                  style={{
                    ...createTableCellStyle(false, 'right'),
                    ...(row.accent ? { color: ELEVA_COLORS.primary } : {}),
                  }}
                >
                  {row.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {myPacksUrl && (
        <Section style={{ textAlign: 'center' as const, margin: '32px 0' }}>
          <EmailButton href={myPacksUrl} variant="primary">
            {t.viewPack}
          </EmailButton>
        </Section>
      )}

      <Hr style={{ margin: '40px 0', borderColor: ELEVA_COLORS.neutral.border }} />

      <Section style={{ ...ELEVA_CARD_STYLES.default, textAlign: 'center' as const }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '0' }}>
          <strong style={{ color: ELEVA_COLORS.primary }}>{t.supportNote}</strong>
          <br />
          {t.supportText}
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default PackSessionUsed;

// Sample data for React Email preview only — never used in production rendering.
PackSessionUsed.PreviewProps = {
  buyerName: 'Matilde Henriques',
  packName: '5-Session Wellness Pack',
  eventName: 'Physiotherapy session',
  expertName: 'Patricia Mota',
  sessionsRemaining: 3,
  sessionsTotal: 5,
  myPacksUrl: 'https://eleva.care/my-packs?email=matilde%40example.com',
  locale: 'en',
} as PackSessionUsedProps;
