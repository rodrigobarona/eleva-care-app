import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import { ELEVA_CARD_STYLES, ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

export interface MyPacksLinkProps {
  /** Signed link to the "My packs" page (see lib/utils/server/my-packs-token.ts). */
  myPacksUrl: string;
  locale?: SupportedLocale | string;
}

type Copy = {
  subject: string;
  title: string;
  greeting: string;
  body: string;
  expiry: string;
  viewPacks: string;
  notYou: string;
  supportNote: string;
  supportText: string;
};

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    subject: 'Your link to your session packs',
    title: 'Your session packs',
    greeting: 'Hello,',
    body: 'You asked to see your session packs. Use the button below to open them and check the sessions you have left.',
    expiry: 'The link works for 24 hours.',
    viewPacks: 'View my packs',
    notYou: 'If you did not ask for this link, you can ignore this email.',
    supportNote: 'Need assistance?',
    supportText: 'If you have any questions about your packs, please contact our support team.',
  },
  pt: {
    subject: 'O link para os seus packs de sessões',
    title: 'Os seus packs de sessões',
    greeting: 'Olá,',
    body: 'Pediu para ver os seus packs de sessões. Use o botão abaixo para os abrir e ver as sessões que lhe restam.',
    expiry: 'O link é válido durante 24 horas.',
    viewPacks: 'Ver os meus packs',
    notYou: 'Se não pediu este link, pode ignorar este email.',
    supportNote: 'Precisa de ajuda?',
    supportText:
      'Se tiver alguma dúvida sobre os seus packs, contacte a nossa equipa de apoio ao cliente.',
  },
  br: {
    subject: 'O link para seus pacotes de sessões',
    title: 'Seus pacotes de sessões',
    greeting: 'Olá,',
    body: 'Você pediu para ver seus pacotes de sessões. Use o botão abaixo para abri-los e ver as sessões que ainda restam.',
    expiry: 'O link funciona por 24 horas.',
    viewPacks: 'Ver meus pacotes',
    notYou: 'Se você não pediu este link, pode ignorar este email.',
    supportNote: 'Precisa de ajuda?',
    supportText: 'Se tiver alguma dúvida sobre seus pacotes, fale com a nossa equipe de suporte.',
  },
  es: {
    subject: 'El enlace a tus packs de sesiones',
    title: 'Tus packs de sesiones',
    greeting: 'Hola,',
    body: 'Has pedido ver tus packs de sesiones. Usa el botón de abajo para abrirlos y ver las sesiones que te quedan.',
    expiry: 'El enlace funciona durante 24 horas.',
    viewPacks: 'Ver mis packs',
    notYou: 'Si no has pedido este enlace, puedes ignorar este email.',
    supportNote: '¿Necesitas ayuda?',
    supportText:
      'Si tienes alguna pregunta sobre tus packs, ponte en contacto con nuestro equipo de atención al cliente.',
  },
};

/** Subject of the "link to my packs" email (en / pt / br / es). */
export function myPacksLinkSubject({ locale }: { locale?: string | null }): string {
  return COPY[normalizeLocale(locale)].subject;
}

/**
 * Sent when someone asks on the "My packs" page for the link to their packs.
 * Only goes to an address that has bought a pack.
 *
 * @example
 * ```tsx
 * <MyPacksLink myPacksUrl="https://eleva.care/api/my-packs/open?locale=pt&token=…" locale="pt" />
 * ```
 */
export const MyPacksLink = ({ myPacksUrl, locale }: MyPacksLinkProps) => {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  return (
    <EmailLayout
      subject={t.subject}
      previewText={t.body}
      headerVariant="branded"
      footerVariant="default"
      locale={lang}
    >
      <Section style={{ margin: '32px 0' }}>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading2, margin: '0 0 24px 0' }}>{t.title}</Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>{t.greeting}</Text>
        <Text style={ELEVA_TEXT_STYLES.bodyRegular}>{t.body}</Text>
      </Section>

      <Section style={{ textAlign: 'center' as const, margin: '32px 0' }}>
        <EmailButton href={myPacksUrl} variant="primary">
          {t.viewPacks}
        </EmailButton>
      </Section>

      <Section>
        <Text style={ELEVA_TEXT_STYLES.bodySmall}>{t.expiry}</Text>
        <Text style={ELEVA_TEXT_STYLES.bodySmall}>{t.notYou}</Text>
      </Section>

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

export default MyPacksLink;

// Sample data for React Email preview only — never used in production rendering.
MyPacksLink.PreviewProps = {
  myPacksUrl: 'https://eleva.care/api/my-packs/open?locale=en&token=sample',
  locale: 'en',
} as MyPacksLinkProps;
