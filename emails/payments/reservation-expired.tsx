import * as React from 'react';
import { EmailButton, EmailLayout } from '@/components/emails';
import {
  createTableCellStyle,
  ELEVA_CARD_STYLES,
  ELEVA_COLORS,
  ELEVA_TEXT_STYLES,
} from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import { Heading, Hr, Section, Text } from '@react-email/components';

interface ReservationExpiredEmailProps {
  recipientName?: string;
  recipientType?: 'patient' | 'expert';
  expertName?: string;
  serviceName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  timezone?: string;
  locale?: SupportedLocale | string;
}

/** Stand-ins when the expert or service name is missing, in the reader's language. */
const FALLBACK_LABELS: Record<SupportedLocale, { expert: string; service: string }> = {
  en: { expert: 'your expert', service: 'your appointment' },
  pt: { expert: 'o seu especialista', service: 'a sua consulta' },
  br: { expert: 'seu especialista', service: 'sua consulta' },
  es: { expert: 'tu especialista', service: 'tu cita' },
};

const SUBJECTS: Record<SupportedLocale, (service: string) => string> = {
  en: (service) => `Your booking has expired - ${service}`,
  pt: (service) => `A sua reserva expirou - ${service}`,
  br: (service) => `Sua reserva expirou - ${service}`,
  es: (service) => `Tu reserva ha expirado - ${service}`,
};

/** Subject of the client's "reservation expired" email (en / pt / br / es). */
export function reservationExpiredSubject({
  serviceName,
  locale,
}: {
  serviceName?: string | null;
  locale?: string | null;
}): string {
  const lang = normalizeLocale(locale);
  return SUBJECTS[lang](serviceName?.trim() || FALLBACK_LABELS[lang].service);
}

// Local divider style for Hr component
const DIVIDER_STYLE = {
  borderColor: ELEVA_COLORS.neutral.light,
  borderTop: '1px solid',
  margin: '24px 0',
} as const;

/**
 * Email template sent when a Multibanco reservation expires without payment
 * Supports both patient and expert recipients with i18n translations
 *
 * @example
 * ```tsx
 * import { ReservationExpiredEmail } from '@/emails/payments/reservation-expired';
 * import { render } from '@react-email/render';
 *
 * // For patient notification
 * const patientHtml = render(
 *   <ReservationExpiredEmail
 *     recipientName="João Silva"
 *     recipientType="patient"
 *     expertName="Dr. Maria Santos"
 *     serviceName="Consulta de Cardiologia"
 *     appointmentDate="Monday, February 19, 2024"
 *     appointmentTime="2:30 PM"
 *     timezone="Europe/Lisbon"
 *     locale="pt"
 *   />
 * );
 *
 * // For expert notification
 * const expertHtml = render(
 *   <ReservationExpiredEmail
 *     recipientName="Dr. Maria Santos"
 *     recipientType="expert"
 *     expertName="Dr. Maria Santos"
 *     serviceName="Consulta de Cardiologia"
 *     appointmentDate="Monday, February 19, 2024"
 *     appointmentTime="2:30 PM"
 *     locale="en"
 *   />
 * );
 * ```
 */
// Neutral fallbacks — realistic samples live only in PreviewProps below.
// See plan: fix_fake_email_content_bug.
export const ReservationExpiredEmail = ({
  recipientName: rawRecipientName = '',
  recipientType = 'patient',
  expertName: rawExpertName,
  serviceName: rawServiceName,
  appointmentDate = '',
  appointmentTime = '',
  timezone = '',
  locale: rawLocale = 'en',
}: ReservationExpiredEmailProps) => {
  const isPatient = recipientType === 'patient';
  const locale = normalizeLocale(rawLocale);
  const recipientName = cleanEmailName(rawRecipientName);
  const expertName = rawExpertName?.trim() || FALLBACK_LABELS[locale].expert;
  const serviceName = rawServiceName?.trim() || FALLBACK_LABELS[locale].service;
  const hello = (word: string) => (recipientName ? `${word} ${recipientName},` : `${word},`);

  // Internationalization support - using plain text messages (no HTML injection risk)
  const translations = {
    en: {
      // Patient-specific
      patientSubject: reservationExpiredSubject({ serviceName, locale: 'en' }),
      patientPreview: `Your reservation for ${serviceName} with ${expertName} has expired due to unpaid payment`,
      patientTitle: 'Booking Reservation Expired',
      patientGreeting: hello('Hello'),
      patientMessagePrefix: "We're writing to let you know that your booking reservation with",
      patientMessageSuffix:
        'has expired because the payment was not completed within the required timeframe.',
      patientExplanation:
        'Multibanco payments must be completed within 7 days of booking. Since the payment was not received, the time slot has been released and is now available to other clients.',
      // Expert-specific
      expertSubject: `Pending booking cancelled - Payment not received`,
      expertPreview: `A pending booking from ${recipientName} has been cancelled due to unpaid payment`,
      expertTitle: 'Pending Booking Cancelled',
      expertGreeting: hello('Hello'),
      expertMessage:
        'A pending booking has been automatically cancelled because the client did not complete the Multibanco payment within the required 7-day period.',
      expertExplanation:
        'The time slot has been automatically released and is now available for other bookings.',
      // Shared
      appointmentDetails: 'Appointment Details',
      service: 'Service',
      expert: 'Expert',
      client: 'Client',
      date: 'Date',
      time: 'Time',
      timezoneLabel: 'Timezone',
      whatNext: 'What happens next?',
      patientNextSteps:
        'If you still wish to book an appointment, you can do so through our platform. The same or different time slots may be available.',
      expertNextSteps:
        'No action is required from you. The slot is now free for other clients to book.',
      bookAgain: 'Book New Appointment',
      viewSchedule: 'View Schedule',
      needHelp: 'Need help?',
      supportText: "If you have any questions, please don't hesitate to contact our support team.",
    },
    pt: {
      // Patient-specific
      patientSubject: reservationExpiredSubject({ serviceName, locale: 'pt' }),
      patientPreview: `A sua reserva para ${serviceName} com ${expertName} expirou por falta de pagamento`,
      patientTitle: 'Reserva de Marcação Expirada',
      patientGreeting: hello('Olá'),
      patientMessagePrefix: 'Escrevemos para informar que a sua reserva com',
      patientMessageSuffix:
        'expirou porque o pagamento não foi concluído dentro do prazo necessário.',
      patientExplanation:
        'Os pagamentos por Multibanco devem ser concluídos dentro de 7 dias após a marcação. Como o pagamento não foi recebido, o horário foi libertado e está agora disponível para outros clientes.',
      // Expert-specific
      expertSubject: `Marcação pendente cancelada - Pagamento não recebido`,
      expertPreview: `Uma marcação pendente de ${recipientName} foi cancelada por falta de pagamento`,
      expertTitle: 'Marcação Pendente Cancelada',
      expertGreeting: hello('Olá'),
      expertMessage:
        'Uma marcação pendente foi automaticamente cancelada porque o cliente não completou o pagamento Multibanco dentro do período de 7 dias.',
      expertExplanation:
        'O horário foi automaticamente libertado e está agora disponível para outras marcações.',
      // Shared
      appointmentDetails: 'Detalhes da Consulta',
      service: 'Serviço',
      expert: 'Especialista',
      client: 'Cliente',
      date: 'Data',
      time: 'Hora',
      timezoneLabel: 'Fuso Horário',
      whatNext: 'O que acontece a seguir?',
      patientNextSteps:
        'Se ainda deseja marcar uma consulta, pode fazê-lo através da nossa plataforma. Os mesmos ou diferentes horários podem estar disponíveis.',
      expertNextSteps:
        'Não é necessária nenhuma ação da sua parte. O horário está agora livre para outros clientes marcarem.',
      bookAgain: 'Marcar Nova Consulta',
      viewSchedule: 'Ver Agenda',
      needHelp: 'Precisa de ajuda?',
      supportText: 'Se tiver alguma dúvida, não hesite em contactar a nossa equipa de suporte.',
    },
    br: {
      // Patient-specific
      patientSubject: reservationExpiredSubject({ serviceName, locale: 'br' }),
      patientPreview: `Sua reserva de ${serviceName} com ${expertName} expirou porque o pagamento não foi feito`,
      patientTitle: 'Reserva expirada',
      patientGreeting: hello('Olá'),
      patientMessagePrefix: 'Estamos escrevendo para avisar que sua reserva com',
      patientMessageSuffix: 'expirou porque o pagamento não foi concluído dentro do prazo.',
      patientExplanation:
        'Pagamentos via Multibanco precisam ser concluídos em até 7 dias após o agendamento. Como o pagamento não foi recebido, o horário foi liberado e agora está disponível para outros clientes.',
      // Expert-specific
      expertSubject: `Agendamento pendente cancelado - Pagamento não recebido`,
      expertPreview: `Um agendamento pendente de ${recipientName} foi cancelado porque o pagamento não foi feito`,
      expertTitle: 'Agendamento pendente cancelado',
      expertGreeting: hello('Olá'),
      expertMessage:
        'Um agendamento pendente foi cancelado automaticamente porque o cliente não concluiu o pagamento via Multibanco no prazo de 7 dias.',
      expertExplanation:
        'O horário foi liberado automaticamente e agora está disponível para outros agendamentos.',
      // Shared
      appointmentDetails: 'Detalhes da consulta',
      service: 'Serviço',
      expert: 'Especialista',
      client: 'Cliente',
      date: 'Data',
      time: 'Horário',
      timezoneLabel: 'Fuso horário',
      whatNext: 'E agora?',
      patientNextSteps:
        'Se você ainda quiser agendar uma consulta, é só fazer pela nossa plataforma. O mesmo horário ou outros podem estar disponíveis.',
      expertNextSteps:
        'Você não precisa fazer nada. O horário está livre para outros clientes agendarem.',
      bookAgain: 'Agendar nova consulta',
      viewSchedule: 'Ver agenda',
      needHelp: 'Precisa de ajuda?',
      supportText: 'Se tiver alguma dúvida, fale com a nossa equipe de suporte.',
    },
    es: {
      // Patient-specific
      patientSubject: reservationExpiredSubject({ serviceName, locale: 'es' }),
      patientPreview: `Tu reserva de ${serviceName} con ${expertName} ha expirado porque no se completó el pago`,
      patientTitle: 'Reserva expirada',
      patientGreeting: hello('Hola'),
      patientMessagePrefix: 'Te escribimos para informarte de que tu reserva con',
      patientMessageSuffix: 'ha expirado porque el pago no se completó dentro del plazo.',
      patientExplanation:
        'Los pagos por Multibanco deben completarse en los 7 días siguientes a la reserva. Como no recibimos el pago, el horario se ha liberado y ya está disponible para otros clientes.',
      // Expert-specific
      expertSubject: `Reserva pendiente cancelada - Pago no recibido`,
      expertPreview: `Una reserva pendiente de ${recipientName} se ha cancelado porque no se completó el pago`,
      expertTitle: 'Reserva pendiente cancelada',
      expertGreeting: hello('Hola'),
      expertMessage:
        'Una reserva pendiente se ha cancelado automáticamente porque el cliente no completó el pago por Multibanco en el plazo de 7 días.',
      expertExplanation:
        'El horario se ha liberado automáticamente y ya está disponible para otras reservas.',
      // Shared
      appointmentDetails: 'Detalles de la cita',
      service: 'Servicio',
      expert: 'Especialista',
      client: 'Cliente',
      date: 'Fecha',
      time: 'Hora',
      timezoneLabel: 'Zona horaria',
      whatNext: '¿Y ahora qué?',
      patientNextSteps:
        'Si todavía quieres reservar una cita, puedes hacerlo en nuestra plataforma. Puede que haya el mismo horario u otros disponibles.',
      expertNextSteps:
        'No tienes que hacer nada. El horario ya está libre para que otros clientes lo reserven.',
      bookAgain: 'Reservar nueva cita',
      viewSchedule: 'Ver agenda',
      needHelp: '¿Necesitas ayuda?',
      supportText:
        'Si tienes alguna pregunta, no dudes en contactar con nuestro equipo de soporte.',
    },
  };

  const t = translations[locale];

  const subject = isPatient ? t.patientSubject : t.expertSubject;
  const previewText = isPatient ? t.patientPreview : t.expertPreview;
  const title = isPatient ? t.patientTitle : t.expertTitle;
  const greeting = isPatient ? t.patientGreeting : t.expertGreeting;
  const explanation = isPatient ? t.patientExplanation : t.expertExplanation;
  const nextSteps = isPatient ? t.patientNextSteps : t.expertNextSteps;
  const actionButton = isPatient ? t.bookAgain : t.viewSchedule;
  const actionUrl = isPatient ? 'https://eleva.care' : 'https://eleva.care/account/schedule';

  // Render message as React elements to avoid dangerouslySetInnerHTML
  const renderMessage = () => {
    if (isPatient) {
      return (
        <>
          {t.patientMessagePrefix}{' '}
          <strong style={{ color: ELEVA_COLORS.primary }}>{expertName}</strong>{' '}
          {t.patientMessageSuffix}
        </>
      );
    }
    return t.expertMessage;
  };

  return (
    <EmailLayout
      subject={subject}
      previewText={previewText}
      headerVariant="branded"
      footerVariant="default"
      locale={locale}
    >
      {/* Warning Banner */}
      <Section style={ELEVA_CARD_STYLES.warning}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading2,
            margin: '0 0 8px 0',
            textAlign: 'center' as const,
            color: ELEVA_COLORS.warning,
          }}
        >
          {title}
        </Heading>
      </Section>

      {/* Greeting and Message */}
      <Section style={{ margin: '32px 0' }}>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyLarge, margin: '0 0 16px 0' }}>{greeting}</Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 16px 0' }}>
          {renderMessage()}
        </Text>
        <Text
          style={{
            ...ELEVA_TEXT_STYLES.bodyRegular,
            margin: '0',
            color: ELEVA_COLORS.neutral.medium,
          }}
        >
          {explanation}
        </Text>
      </Section>

      {/* Appointment Details */}
      <Section style={ELEVA_CARD_STYLES.default}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 24px 0',
          }}
        >
          {t.appointmentDetails}
        </Heading>

        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            <tr>
              <td style={createTableCellStyle(true)}>{t.service}:</td>
              <td style={createTableCellStyle(false, 'right')}>{serviceName}</td>
            </tr>
            <tr>
              <td style={createTableCellStyle(true)}>{isPatient ? t.expert : t.client}:</td>
              <td style={{ ...createTableCellStyle(false, 'right'), color: ELEVA_COLORS.primary }}>
                {isPatient ? expertName : recipientName}
              </td>
            </tr>
            {appointmentDate && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.date}:</td>
                <td style={createTableCellStyle(false, 'right')}>{appointmentDate}</td>
              </tr>
            )}
            {appointmentTime && (
              <tr>
                <td style={createTableCellStyle(true)}>{t.time}:</td>
                <td style={createTableCellStyle(false, 'right')}>
                  {appointmentTime}
                  {timezone && ` (${timezone})`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Section>

      {/* What's Next */}
      <Section style={{ margin: '32px 0' }}>
        <Heading
          style={{
            ...ELEVA_TEXT_STYLES.heading3,
            margin: '0 0 16px 0',
            color: ELEVA_COLORS.primary,
          }}
        >
          {t.whatNext}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 24px 0' }}>{nextSteps}</Text>

        <Section style={{ textAlign: 'center' as const }}>
          <EmailButton href={actionUrl} variant="primary" size="lg">
            {actionButton}
          </EmailButton>
        </Section>
      </Section>

      <Hr style={DIVIDER_STYLE} />

      {/* Support */}
      <Section
        style={{
          textAlign: 'center' as const,
          padding: '20px',
          backgroundColor: ELEVA_COLORS.surface,
          borderRadius: '8px',
        }}
      >
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>
          <strong style={{ color: ELEVA_COLORS.primary }}>{t.needHelp}</strong>
          <br />
          {t.supportText}
        </Text>
      </Section>
    </EmailLayout>
  );
};

export default ReservationExpiredEmail;

// Sample data for React Email preview
ReservationExpiredEmail.PreviewProps = {
  recipientName: 'João Silva',
  recipientType: 'patient',
  expertName: 'Dr. Maria Santos',
  serviceName: 'Consulta de Cardiologia',
  appointmentDate: 'Monday, February 19, 2024',
  appointmentTime: '2:30 PM',
  timezone: 'Europe/Lisbon',
  locale: 'en',
} as ReservationExpiredEmailProps;
