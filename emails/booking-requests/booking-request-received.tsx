import { EmailButton, EmailDetails, EmailLayout } from '@/components/emails';
import {
  formatPreferredDays,
  formatPreferredTimes,
} from '@/emails/utils/booking-request-preferences';
import { ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Link, Section, Text } from '@react-email/components';
import React from 'react';

interface BookingRequestReceivedProps {
  expertName?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  serviceName?: string;
  /** Keys among mon … sun. */
  preferredDays?: string[];
  /** Keys among morning, afternoon, evening. */
  preferredTimes?: string[];
  notes?: string;
  /** The client's IANA timezone, e.g. Europe/Lisbon. */
  clientTimezone?: string;
  /** Link to the request in the expert dashboard. */
  reviewUrl?: string;
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  clientName?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'New booking request',
    clientFallback: 'A client',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (client: string) =>
      `${client} would like a session with you and asked for a time that suits them.`,
    sessionFallback: 'Requested session',
    client: 'Client',
    email: 'Email',
    phone: 'Phone',
    days: 'Preferred days',
    times: 'Preferred times',
    timezone: 'Their timezone',
    notes: 'Their note',
    howItWorks:
      'Pick a time that suits you both; Eleva emails them a private link to book and pay.',
    review: 'Review request',
    subject: (client: string) => `New booking request from ${client}`,
  },
  pt: {
    heading: 'Novo pedido de marcação',
    clientFallback: 'Um cliente',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (client: string) =>
      `${client} gostaria de marcar uma sessão consigo e pediu um horário que lhe dê jeito.`,
    sessionFallback: 'Sessão pedida',
    client: 'Cliente',
    email: 'Email',
    phone: 'Telefone',
    days: 'Dias preferidos',
    times: 'Períodos preferidos',
    timezone: 'Fuso horário do cliente',
    notes: 'Nota do cliente',
    howItWorks:
      'Escolha um horário que sirva a ambos; a Eleva envia ao cliente, por email, um link privado para marcar e pagar.',
    review: 'Ver pedido',
    subject: (client: string) => `Novo pedido de marcação de ${client}`,
  },
  br: {
    heading: 'Nova solicitação de agendamento',
    clientFallback: 'Um cliente',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (client: string) =>
      `${client} gostaria de agendar uma sessão com você e pediu um horário que funcione.`,
    sessionFallback: 'Sessão solicitada',
    client: 'Cliente',
    email: 'E-mail',
    phone: 'Telefone',
    days: 'Dias preferidos',
    times: 'Períodos preferidos',
    timezone: 'Fuso horário do cliente',
    notes: 'Observações do cliente',
    howItWorks:
      'Escolha um horário bom para os dois; a Eleva envia por e-mail um link privado para agendar e pagar.',
    review: 'Ver solicitação',
    subject: (client: string) => `Nova solicitação de agendamento de ${client}`,
  },
  es: {
    heading: 'Nueva solicitud de reserva',
    clientFallback: 'Un cliente',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (client: string) =>
      `${client} quiere reservar una sesión contigo y te ha pedido una hora que le venga bien.`,
    sessionFallback: 'Sesión solicitada',
    client: 'Cliente',
    email: 'Correo electrónico',
    phone: 'Teléfono',
    days: 'Días preferidos',
    times: 'Franjas preferidas',
    timezone: 'Zona horaria del cliente',
    notes: 'Nota del cliente',
    howItWorks:
      'Elige una hora que os venga bien a los dos; Eleva le enviará por correo un enlace privado para reservar y pagar.',
    review: 'Revisar solicitud',
    subject: (client: string) => `Nueva solicitud de reserva de ${client}`,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject of the expert's "new booking request" email, in the expert's
 * language. Used by the template's <title> and by the
 * `booking-request-received` workflow (config/email-workflows.ts).
 */
export function bookingRequestReceivedSubject({ clientName, locale }: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  const client = cleanEmailName(clientName) || t.clientFallback.toLowerCase();
  return t.subject(client);
}

/**
 * Email sent to an EXPERT when a client asks for a time (the expert had no
 * open times, or none that suited). One details panel with the client's
 * contact, preferred days and times of day, timezone and note; one line on
 * how replying works; and a button to the request in the dashboard — in
 * en / pt / es / br. Rows with empty values are hidden.
 */
export default function BookingRequestReceivedTemplate({
  expertName = '',
  clientName = '',
  clientEmail,
  clientPhone,
  serviceName = '',
  preferredDays = [],
  preferredTimes = [],
  notes,
  clientTimezone,
  reviewUrl,
  locale = 'en',
}: BookingRequestReceivedProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const clientDisplay = cleanEmailName(clientName);
  const client = clientDisplay || t.clientFallback;
  const service = serviceName.trim();

  const subject = bookingRequestReceivedSubject({ clientName, locale: lang });
  const linkStyle = { color: ELEVA_COLORS.primary, textDecoration: 'none' };

  return (
    <EmailLayout subject={subject} previewText={t.intro(client)} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(expertName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{t.intro(client)}</Text>
      </Section>

      <EmailDetails
        title={service || t.sessionFallback}
        items={[
          { label: t.client, value: clientDisplay },
          {
            label: t.email,
            value: clientEmail?.trim() ? (
              <Link href={`mailto:${clientEmail.trim()}`} style={linkStyle}>
                {clientEmail.trim()}
              </Link>
            ) : undefined,
          },
          {
            label: t.phone,
            value: clientPhone?.trim() ? (
              <Link href={`tel:${clientPhone.replace(/\s+/g, '')}`} style={linkStyle}>
                {clientPhone.trim()}
              </Link>
            ) : undefined,
          },
          { label: t.days, value: formatPreferredDays(preferredDays, lang) },
          { label: t.times, value: formatPreferredTimes(preferredTimes, lang) },
          { label: t.timezone, value: clientTimezone },
          {
            label: t.notes,
            value: notes?.trim() ? (
              <span style={{ whiteSpace: 'pre-line' }}>{notes.trim()}</span>
            ) : undefined,
          },
        ]}
      />

      <Section style={{ margin: '0 0 8px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 20px 0' }}>
          {t.howItWorks}
        </Text>
        {reviewUrl && <EmailButton href={reviewUrl}>{t.review}</EmailButton>}
      </Section>
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
BookingRequestReceivedTemplate.PreviewProps = {
  expertName: 'Joana Costa',
  clientName: 'Ana Silva',
  clientEmail: 'ana.silva@example.com',
  clientPhone: '+351 912 345 678',
  serviceName: 'Fisioterapia pélvica',
  preferredDays: ['mon', 'wed', 'fri'],
  preferredTimes: ['morning', 'evening'],
  notes: 'Só consigo depois das 18h durante a semana.',
  clientTimezone: 'Europe/Lisbon',
  reviewUrl: 'https://eleva.care/dashboard',
  locale: 'pt',
} as BookingRequestReceivedProps;
