import { EmailButton, EmailLayout } from '@/components/emails';
import { ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

interface BookingRequestDeclinedProps {
  clientName?: string;
  expertName?: string;
  serviceName?: string;
  /** Optional note from the expert. */
  message?: string;
  /** The expert's public profile. */
  profileUrl?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  expertName?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'About your request',
    expertFallback: 'your expert',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (expert: string, service: string) =>
      service
        ? `Thanks for your request. ${capitalize(expert)} can't offer a time for ${service} for now.`
        : `Thanks for your request. ${capitalize(expert)} can't offer a time for now.`,
    noteFrom: (expert: string) => `A note from ${expert}`,
    noCharge: 'Nothing was reserved or charged.',
    other: 'You can still see their other open times and services.',
    seeOther: 'See other times and services',
    subject: (expert: string) => `About your request to ${expert}`,
  },
  pt: {
    heading: 'Sobre o seu pedido',
    expertFallback: 'o seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string, service: string) =>
      service
        ? `Agradecemos o seu pedido. De momento, ${expert} não consegue oferecer um horário para ${service}.`
        : `Agradecemos o seu pedido. De momento, ${expert} não consegue oferecer um horário.`,
    noteFrom: (expert: string) => `Mensagem de ${expert}`,
    noCharge: 'Nenhum horário foi reservado e nada foi cobrado.',
    other: 'Pode ver os outros horários e serviços disponíveis.',
    seeOther: 'Ver outros horários e serviços',
    subject: (expert: string) => `Sobre o seu pedido a ${expert}`,
  },
  br: {
    heading: 'Sobre sua solicitação',
    expertFallback: 'seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string, service: string) =>
      service
        ? `Agradecemos sua solicitação. No momento, ${expert} não consegue oferecer um horário para ${service}.`
        : `Agradecemos sua solicitação. No momento, ${expert} não consegue oferecer um horário.`,
    noteFrom: (expert: string) => `Mensagem de ${expert}`,
    noCharge: 'Nenhum horário foi reservado e nada foi cobrado.',
    other: 'Você pode ver os outros horários e serviços disponíveis.',
    seeOther: 'Ver outros horários e serviços',
    subject: (expert: string) => `Sobre sua solicitação para ${expert}`,
  },
  es: {
    heading: 'Sobre tu solicitud',
    expertFallback: 'tu especialista',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (expert: string, service: string) =>
      service
        ? `Gracias por tu solicitud. Por ahora, ${expert} no puede ofrecerte una hora para ${service}.`
        : `Gracias por tu solicitud. Por ahora, ${expert} no puede ofrecerte una hora.`,
    noteFrom: (expert: string) => `Mensaje de ${expert}`,
    noCharge: 'No se ha reservado ninguna hora ni se ha cobrado nada.',
    other: 'Puedes ver otras horas y servicios disponibles.',
    seeOther: 'Ver otras horas y servicios',
    subject: (expert: string) => `Sobre tu solicitud a ${expert}`,
  },
} satisfies Record<SupportedLocale, unknown>;

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Subject of the client's "about your request" email, in the client's
 * language. Used by the template's <title> and by the
 * `booking-request-declined` workflow (config/email-workflows.ts).
 */
export function bookingRequestDeclinedSubject({ expertName, locale }: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  return t.subject(cleanEmailName(expertName) || t.expertFallback);
}

/**
 * Email sent to a CLIENT when the expert can't offer a time for their
 * booking request: a kind note, the expert's message as a quote when given,
 * and a button to the expert's profile to see other times and services —
 * in en / pt / es / br.
 */
export default function BookingRequestDeclinedTemplate({
  clientName = '',
  expertName = '',
  serviceName = '',
  message,
  profileUrl,
  locale = 'en',
}: BookingRequestDeclinedProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const expert = cleanEmailName(expertName) || t.expertFallback;
  const service = serviceName.trim();
  const note = message?.trim() ?? '';
  const intro = t.intro(expert, service);

  const subject = bookingRequestDeclinedSubject({ expertName, locale: lang });

  return (
    <EmailLayout subject={subject} previewText={intro} locale={lang}>
      <Section style={{ margin: '0 0 24px 0' }}>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(clientName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>{intro}</Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{t.noCharge}</Text>
      </Section>

      {note && (
        <Section
          style={{
            margin: '0 0 24px 0',
            padding: '2px 0 2px 16px',
            borderLeft: `3px solid ${ELEVA_COLORS.primaryLight}`,
          }}
        >
          <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '0 0 4px 0' }}>
            {t.noteFrom(expert)}
          </Text>
          <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0', whiteSpace: 'pre-line' }}>
            {note}
          </Text>
        </Section>
      )}

      <Section style={{ margin: '0 0 8px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 20px 0' }}>{t.other}</Text>
        {profileUrl && <EmailButton href={profileUrl}>{t.seeOther}</EmailButton>}
      </Section>
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
BookingRequestDeclinedTemplate.PreviewProps = {
  clientName: 'Ana Silva',
  expertName: 'Joana Costa',
  serviceName: 'Fisioterapia pélvica',
  message: 'Este mês tenho a agenda cheia. Volte a tentar em janeiro, por favor.',
  profileUrl: 'https://eleva.care/pt/joana-costa',
  locale: 'pt',
} as BookingRequestDeclinedProps;
