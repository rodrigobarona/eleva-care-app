import { EmailDetails, EmailLayout, EmailList } from '@/components/emails';
import {
  formatPreferredDays,
  formatPreferredTimes,
} from '@/emails/utils/booking-request-preferences';
import { ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

interface BookingRequestSentProps {
  clientName?: string;
  expertName?: string;
  serviceName?: string;
  /** Keys among mon … sun. */
  preferredDays?: string[];
  /** Keys among morning, afternoon, evening. */
  preferredTimes?: string[];
  /** en | pt | es | br — regional tags like `pt-BR` are normalized. */
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  expertName?: string;
  locale?: string;
}

const COPY = {
  en: {
    heading: 'Request sent',
    expertFallback: 'your expert',
    greeting: (name: string) => (name ? `Hi ${name},` : 'Hi,'),
    intro: (expert: string) =>
      `Thanks for your request. We passed it on to ${expert}, along with the days and times that suit you.`,
    sessionFallback: 'Your request',
    expert: 'Expert',
    days: 'Preferred days',
    times: 'Preferred times',
    nextTitle: 'What happens next',
    nextReview: (expert: string) => `${expert} will review their calendar.`,
    nextLink: "If a time works, you'll get an email with a private link to book that time.",
    nextNoCharge: 'No time is reserved and nothing is charged until you book.',
    subject: (expert: string) => `We sent your request to ${expert}`,
  },
  pt: {
    heading: 'Pedido enviado',
    expertFallback: 'o seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) =>
      `Agradecemos o seu pedido. Já o enviámos a ${expert}, com os dias e horários que lhe dão jeito.`,
    sessionFallback: 'O seu pedido',
    expert: 'Especialista',
    days: 'Dias preferidos',
    times: 'Períodos preferidos',
    nextTitle: 'Próximos passos',
    nextReview: (expert: string) => `${expert} vai consultar o calendário.`,
    nextLink:
      'Se houver um horário possível, recebe um email com um link privado para marcar esse horário.',
    nextNoCharge: 'Nenhum horário fica reservado e nada é cobrado até fazer a marcação.',
    subject: (expert: string) => `Enviámos o seu pedido a ${expert}`,
  },
  br: {
    heading: 'Solicitação enviada',
    expertFallback: 'seu especialista',
    greeting: (name: string) => (name ? `Olá, ${name},` : 'Olá,'),
    intro: (expert: string) =>
      `Agradecemos sua solicitação. Já enviamos para ${expert}, junto com os dias e horários que funcionam para você.`,
    sessionFallback: 'Sua solicitação',
    expert: 'Especialista',
    days: 'Dias preferidos',
    times: 'Períodos preferidos',
    nextTitle: 'Próximos passos',
    nextReview: (expert: string) => `${expert} vai verificar a agenda.`,
    nextLink:
      'Se algum horário funcionar, você vai receber um e-mail com um link privado para agendar esse horário.',
    nextNoCharge: 'Nenhum horário fica reservado e nada é cobrado até você fazer o agendamento.',
    subject: (expert: string) => `Enviamos sua solicitação para ${expert}`,
  },
  es: {
    heading: 'Solicitud enviada',
    expertFallback: 'tu especialista',
    greeting: (name: string) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: (expert: string) =>
      `Gracias por tu solicitud. Se la hemos enviado a ${expert}, junto con los días y horas que te vienen bien.`,
    sessionFallback: 'Tu solicitud',
    expert: 'Especialista',
    days: 'Días preferidos',
    times: 'Franjas preferidas',
    nextTitle: 'Próximos pasos',
    nextReview: (expert: string) => `${expert} revisará su calendario.`,
    nextLink:
      'Si alguna hora le va bien, recibirás un correo con un enlace privado para reservar esa hora.',
    nextNoCharge: 'No se reserva ninguna hora ni se cobra nada hasta que reserves.',
    subject: (expert: string) => `Hemos enviado tu solicitud a ${expert}`,
  },
} satisfies Record<SupportedLocale, unknown>;

/**
 * Subject of the client's "request sent" email, in the client's language.
 * Used by the template's <title> and by the `booking-request-sent` workflow
 * (config/email-workflows.ts).
 */
export function bookingRequestSentSubject({ expertName, locale }: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  return t.subject(cleanEmailName(expertName) || t.expertFallback);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Email sent to a CLIENT after they ask an expert for a time: their request
 * and preferences went through, the expert will review their calendar, and
 * a private booking link follows by email if a time works. Nothing is
 * reserved or charged yet — in en / pt / es / br.
 */
export default function BookingRequestSentTemplate({
  clientName = '',
  expertName = '',
  serviceName = '',
  preferredDays = [],
  preferredTimes = [],
  locale = 'en',
}: BookingRequestSentProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];

  const expertDisplay = cleanEmailName(expertName);
  const expert = expertDisplay || t.expertFallback;
  const service = serviceName.trim();

  const subject = bookingRequestSentSubject({ expertName, locale: lang });

  return (
    <EmailLayout subject={subject} previewText={t.intro(expert)} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {t.heading}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(clientName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{t.intro(expert)}</Text>
      </Section>

      <EmailDetails
        title={service || t.sessionFallback}
        items={[
          { label: t.expert, value: expertDisplay },
          { label: t.days, value: formatPreferredDays(preferredDays, lang) },
          { label: t.times, value: formatPreferredTimes(preferredTimes, lang) },
        ]}
      />

      <EmailList
        title={t.nextTitle}
        items={[capitalize(t.nextReview(expert)), t.nextLink, t.nextNoCharge]}
      />
    </EmailLayout>
  );
}

// Sample data for React Email preview only — never used in production rendering.
BookingRequestSentTemplate.PreviewProps = {
  clientName: 'Ana Silva',
  expertName: 'Joana Costa',
  serviceName: 'Fisioterapia pélvica',
  preferredDays: ['mon', 'wed', 'fri'],
  preferredTimes: ['morning', 'evening'],
  locale: 'pt',
} as BookingRequestSentProps;
