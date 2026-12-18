import { EmailButton, EmailDetails, EmailLayout, EmailList } from '@/components/emails';
import { ELEVA_CARD_STYLES, ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import type { CancellationReason } from '@/lib/constants/cancellations';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

export type AppointmentCancelledRecipient = 'client' | 'expert';
export type AppointmentRefundMethod = 'card' | 'multibanco' | 'pack' | 'none';

/** Mirrors the `appointment-cancelled` workflow payload. Amounts arrive already formatted. */
export interface AppointmentCancelledEmailProps {
  recipient: AppointmentCancelledRecipient;
  recipientName: string;
  expertName: string;
  clientName: string;
  serviceName: string;
  /** Already formatted in the recipient's language and timezone. */
  appointmentDate: string;
  /** e.g. '16:00 – 16:45' */
  appointmentTime: string;
  timezone: string;
  reason: CancellationReason;
  /** The expert's message to the client. */
  note?: string;
  /** What the client paid for this session; absent for free sessions. */
  paidAmount?: string;
  /** Absent when no refund was made. */
  refundAmount?: string;
  refundPercentage?: number;
  refundMethod: AppointmentRefundMethod;
  /** Expert only. */
  expertGivesBack?: string;
  /** Expert only. */
  expertKeeps?: string;
  /** Expert only: the money had already been paid out to the expert's bank. */
  fromFutureEarnings?: boolean;
  /** Client only. */
  rebookUrl?: string;
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  recipient: AppointmentCancelledRecipient;
  serviceName?: string;
  clientName?: string;
  locale?: string | null;
}

type Copy = {
  subjectClient: string;
  subjectExpert: string;
  headingClient: string;
  headingExpert: string;
  greeting: (name: string) => string;
  expertFallback: string;
  clientFallback: string;
  sessionFallback: string;
  reasonClient: Record<CancellationReason, (expert: string) => string>;
  expertIntro: (client: string) => string;
  reasonLabel: string;
  reasonExpert: Record<CancellationReason, string>;
  expert: string;
  client: string;
  date: string;
  time: string;
  noteFromExpert: (expert: string) => string;
  noteToClient: string;
  quotes: [string, string];
  refundTitle: string;
  paymentTitle: string;
  refundLine: (amount: string) => string;
  refundOf: (percentage: number, paid: string) => string;
  refundTiming: Record<AppointmentRefundMethod, string>;
  noRefund: string;
  packSessionUsed: string;
  calendarRemovedClient: string;
  rebook: string;
  support: string;
  moneyTitle: string;
  clientPaid: string;
  clientGetsBack: string;
  takenFromBalance: string;
  youKeep: string;
  feeNote: string;
  noRefundExpert: string;
  packSessionUsedExpert: string;
  warningTitle: string;
  warningText: string;
  nextTitle: string;
  calendarRemovedExpert: string;
  clientEmailed: (client: string) => string;
};

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    subjectClient: 'Your session was cancelled',
    subjectExpert: 'Session cancelled',
    headingClient: 'Your session was cancelled',
    headingExpert: 'Session cancelled',
    greeting: (name) => (name ? `Hi ${name},` : 'Hi,'),
    expertFallback: 'your expert',
    clientFallback: 'your client',
    sessionFallback: 'Your session',
    reasonClient: {
      expert_unavailable: (expert) =>
        `Your session with ${expert} was cancelled because they can no longer hold it.`,
      client_requested: (expert) => `Your session with ${expert} was cancelled, as you asked.`,
      late_cancellation: (expert) =>
        `Your session with ${expert} was cancelled at your request, after the cancellation window had closed.`,
      other: (expert) => `Your session with ${expert} was cancelled.`,
    },
    expertIntro: (client) => `You cancelled your session with ${client}.`,
    reasonLabel: 'Reason',
    reasonExpert: {
      expert_unavailable: "You can't make it",
      client_requested: 'The client asked',
      late_cancellation: 'The client asked, after the cancellation window',
      other: 'Other',
    },
    expert: 'Expert',
    client: 'Client',
    date: 'Date',
    time: 'Time',
    noteFromExpert: (expert) => `A message from ${expert}`,
    noteToClient: 'Your message to the client',
    quotes: ['“', '”'],
    refundTitle: 'Your refund',
    paymentTitle: 'Payment',
    refundLine: (amount) => `Refund: ${amount}`,
    refundOf: (percentage, paid) => `(${percentage}% of ${paid})`,
    refundTiming: {
      card: 'It usually takes 5–10 business days to reach the card or account you paid with.',
      multibanco:
        'You paid by Multibanco, so Stripe, our payment provider, will email you to ask for the bank account (IBAN) to send it to. It arrives a few days after you reply.',
      pack: 'It goes back to the payment you made for your session pack.',
      none: '',
    },
    noRefund: 'No refund was issued for this session.',
    packSessionUsed: 'This session counted as one of your pack sessions.',
    calendarRemovedClient: 'The calendar invite for this session has been removed.',
    rebook: 'Book another time',
    support: 'Questions? Write to us at support@eleva.care.',
    moneyTitle: 'Payment and refund',
    clientPaid: 'Client paid',
    clientGetsBack: 'Client gets back',
    takenFromBalance: 'Taken back from your Stripe balance',
    youKeep: 'You keep',
    feeNote: "Eleva gives back its fee on the refunded part and covers Stripe's processing fee.",
    noRefundExpert: 'The client gets no refund.',
    packSessionUsedExpert: "This session still counts as one of the client's pack sessions.",
    warningTitle: 'Already paid out to you',
    warningText:
      'This money had already been sent to your bank, so it was taken from your Stripe balance. Stripe recovers it from your next earnings, or debits your bank account if there are none for a while.',
    nextTitle: 'What we did',
    calendarRemovedExpert: 'We removed the invite from your Google Calendar.',
    clientEmailed: (client) =>
      client ? `We emailed ${client} to let them know.` : 'We emailed the client to let them know.',
  },
  pt: {
    subjectClient: 'A sua sessão foi cancelada',
    subjectExpert: 'Sessão cancelada',
    headingClient: 'A sua sessão foi cancelada',
    headingExpert: 'Sessão cancelada',
    greeting: (name) => (name ? `Olá, ${name},` : 'Olá,'),
    expertFallback: 'o seu especialista',
    clientFallback: 'o seu cliente',
    sessionFallback: 'A sua sessão',
    reasonClient: {
      expert_unavailable: (expert) =>
        `A sua sessão com ${expert} foi cancelada, porque não vai ser possível realizá-la.`,
      client_requested: (expert) => `A sua sessão com ${expert} foi cancelada, tal como pediu.`,
      late_cancellation: (expert) =>
        `A sua sessão com ${expert} foi cancelada a seu pedido, já depois do prazo de cancelamento.`,
      other: (expert) => `A sua sessão com ${expert} foi cancelada.`,
    },
    expertIntro: (client) => `Cancelou a sua sessão com ${client}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'Não está disponível',
      client_requested: 'Pedido do cliente',
      late_cancellation: 'Pedido do cliente fora do prazo de cancelamento',
      other: 'Outro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    date: 'Data',
    time: 'Hora',
    noteFromExpert: (expert) => `Mensagem de ${expert}`,
    noteToClient: 'A sua mensagem para o cliente',
    quotes: ['«', '»'],
    refundTitle: 'O seu reembolso',
    paymentTitle: 'Pagamento',
    refundLine: (amount) => `Reembolso: ${amount}`,
    refundOf: (percentage, paid) => `(${percentage}% de ${paid})`,
    refundTiming: {
      card: 'Normalmente chega em 5 a 10 dias úteis ao cartão ou à conta com que pagou.',
      multibanco:
        'Como pagou por Multibanco, a Stripe, o nosso parceiro de pagamentos, vai enviar-lhe um email a pedir a conta bancária (IBAN) para onde o enviar. Chega uns dias depois de responder.',
      pack: 'É devolvido ao pagamento que fez pelo seu pack de sessões.',
      none: '',
    },
    noRefund: 'Não foi feito reembolso desta sessão.',
    packSessionUsed: 'Esta sessão contou como uma das sessões do seu pack.',
    calendarRemovedClient: 'O convite de calendário desta sessão foi removido.',
    rebook: 'Marcar outro horário',
    support: 'Dúvidas? Escreva-nos para support@eleva.care.',
    moneyTitle: 'Pagamento e reembolso',
    clientPaid: 'O cliente pagou',
    clientGetsBack: 'O cliente recebe de volta',
    takenFromBalance: 'Retirado do seu saldo Stripe',
    youKeep: 'Fica com',
    feeNote:
      'A Eleva devolve a comissão da parte reembolsada e assume a taxa de processamento da Stripe.',
    noRefundExpert: 'O cliente não recebe reembolso.',
    packSessionUsedExpert: 'Esta sessão conta como uma das sessões do pack do cliente.',
    warningTitle: 'Este valor já lhe tinha sido pago',
    warningText:
      'Este valor já tinha sido transferido para o seu banco, por isso foi retirado do seu saldo Stripe. A Stripe recupera-o dos seus próximos ganhos ou, se não houver ganhos durante algum tempo, debita-o da sua conta bancária.',
    nextTitle: 'O que fizemos',
    calendarRemovedExpert: 'Removemos o convite do seu Google Calendar.',
    clientEmailed: (client) =>
      client ? `Enviámos um email a ${client} a avisar.` : 'Enviámos um email ao cliente a avisar.',
  },
  br: {
    subjectClient: 'Sua sessão foi cancelada',
    subjectExpert: 'Sessão cancelada',
    headingClient: 'Sua sessão foi cancelada',
    headingExpert: 'Sessão cancelada',
    greeting: (name) => (name ? `Olá, ${name},` : 'Olá,'),
    expertFallback: 'seu especialista',
    clientFallback: 'seu cliente',
    sessionFallback: 'Sua sessão',
    reasonClient: {
      expert_unavailable: (expert) =>
        `Sua sessão com ${expert} foi cancelada porque não vai ser possível realizá-la.`,
      client_requested: (expert) => `Sua sessão com ${expert} foi cancelada, como você pediu.`,
      late_cancellation: (expert) =>
        `Sua sessão com ${expert} foi cancelada a seu pedido, depois do prazo de cancelamento.`,
      other: (expert) => `Sua sessão com ${expert} foi cancelada.`,
    },
    expertIntro: (client) => `Você cancelou sua sessão com ${client}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'Você não está disponível',
      client_requested: 'Pedido do cliente',
      late_cancellation: 'Pedido do cliente fora do prazo de cancelamento',
      other: 'Outro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    date: 'Data',
    time: 'Horário',
    noteFromExpert: (expert) => `Mensagem de ${expert}`,
    noteToClient: 'Sua mensagem para o cliente',
    quotes: ['“', '”'],
    refundTitle: 'Seu reembolso',
    paymentTitle: 'Pagamento',
    refundLine: (amount) => `Reembolso: ${amount}`,
    refundOf: (percentage, paid) => `(${percentage}% de ${paid})`,
    refundTiming: {
      card: 'Normalmente o valor cai em 5 a 10 dias úteis no cartão ou na conta que você usou para pagar.',
      multibanco:
        'Como você pagou via Multibanco, a Stripe, nossa parceira de pagamentos, vai mandar um e-mail pedindo a conta bancária (IBAN) para o envio. O valor chega alguns dias depois da sua resposta.',
      pack: 'O valor volta para o pagamento que você fez pelo seu pacote de sessões.',
      none: '',
    },
    noRefund: 'Não houve reembolso desta sessão.',
    packSessionUsed: 'Esta sessão contou como uma das sessões do seu pacote.',
    calendarRemovedClient: 'O convite da agenda desta sessão foi removido.',
    rebook: 'Agendar outro horário',
    support: 'Dúvidas? Fale com a gente em support@eleva.care.',
    moneyTitle: 'Pagamento e reembolso',
    clientPaid: 'O cliente pagou',
    clientGetsBack: 'O cliente recebe de volta',
    takenFromBalance: 'Retirado do seu saldo na Stripe',
    youKeep: 'Você fica com',
    feeNote:
      'A Eleva devolve a comissão da parte reembolsada e cobre a taxa de processamento da Stripe.',
    noRefundExpert: 'O cliente não recebe reembolso.',
    packSessionUsedExpert: 'Esta sessão conta como uma das sessões do pacote do cliente.',
    warningTitle: 'Esse valor já tinha sido pago a você',
    warningText:
      'Esse valor já tinha sido enviado para o seu banco, por isso foi retirado do seu saldo na Stripe. A Stripe recupera o valor dos seus próximos ganhos ou, se não houver ganhos por um tempo, debita da sua conta bancária.',
    nextTitle: 'O que fizemos',
    calendarRemovedExpert: 'Removemos o convite do seu Google Agenda.',
    clientEmailed: (client) =>
      client
        ? `Enviamos um e-mail para ${client} avisando.`
        : 'Enviamos um e-mail avisando o cliente.',
  },
  es: {
    subjectClient: 'Se ha cancelado tu sesión',
    subjectExpert: 'Sesión cancelada',
    headingClient: 'Se ha cancelado tu sesión',
    headingExpert: 'Sesión cancelada',
    greeting: (name) => (name ? `Hola, ${name}:` : 'Hola:'),
    expertFallback: 'tu especialista',
    clientFallback: 'tu cliente',
    sessionFallback: 'Tu sesión',
    reasonClient: {
      expert_unavailable: (expert) =>
        `Tu sesión con ${expert} se ha cancelado porque ya no podrá realizarla.`,
      client_requested: (expert) => `Tu sesión con ${expert} se ha cancelado, tal como pediste.`,
      late_cancellation: (expert) =>
        `Tu sesión con ${expert} se ha cancelado a petición tuya, una vez pasado el plazo de cancelación.`,
      other: (expert) => `Tu sesión con ${expert} se ha cancelado.`,
    },
    expertIntro: (client) => `Has cancelado tu sesión con ${client}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'No estás disponible',
      client_requested: 'Lo pidió el cliente',
      late_cancellation: 'Lo pidió el cliente fuera del plazo de cancelación',
      other: 'Otro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    date: 'Fecha',
    time: 'Hora',
    noteFromExpert: (expert) => `Mensaje de ${expert}`,
    noteToClient: 'Tu mensaje para el cliente',
    quotes: ['«', '»'],
    refundTitle: 'Tu reembolso',
    paymentTitle: 'Pago',
    refundLine: (amount) => `Reembolso: ${amount}`,
    refundOf: (percentage, paid) => `(${percentage}% de ${paid})`,
    refundTiming: {
      card: 'Normalmente llega en 5 a 10 días laborables a la tarjeta o cuenta con la que pagaste.',
      multibanco:
        'Como pagaste con Multibanco, Stripe, nuestro proveedor de pagos, te enviará un correo para pedirte la cuenta bancaria (IBAN) a la que enviarlo. Llega unos días después de que respondas.',
      pack: 'Se devuelve al pago que hiciste por tu pack de sesiones.',
      none: '',
    },
    noRefund: 'No se ha hecho ningún reembolso por esta sesión.',
    packSessionUsed: 'Esta sesión ha contado como una de las sesiones de tu pack.',
    calendarRemovedClient: 'Hemos eliminado la invitación de calendario de esta sesión.',
    rebook: 'Reservar otra hora',
    support: '¿Dudas? Escríbenos a support@eleva.care.',
    moneyTitle: 'Pago y reembolso',
    clientPaid: 'El cliente pagó',
    clientGetsBack: 'Se le devuelve al cliente',
    takenFromBalance: 'Se descuenta de tu saldo de Stripe',
    youKeep: 'Te quedas con',
    feeNote:
      'Eleva devuelve su comisión de la parte reembolsada y asume la comisión de procesamiento de Stripe.',
    noRefundExpert: 'El cliente no recibe reembolso.',
    packSessionUsedExpert: 'Esta sesión cuenta como una de las sesiones del pack del cliente.',
    warningTitle: 'Este dinero ya se te había pagado',
    warningText:
      'Este dinero ya se había enviado a tu banco, así que se ha descontado de tu saldo de Stripe. Stripe lo recupera de tus próximos ingresos o, si no hay ingresos durante un tiempo, lo carga en tu cuenta bancaria.',
    nextTitle: 'Lo que hemos hecho',
    calendarRemovedExpert: 'Hemos eliminado la invitación de tu Google Calendar.',
    clientEmailed: (client) =>
      client
        ? `Hemos enviado un correo a ${client} para avisarle.`
        : 'Hemos enviado un correo al cliente para avisarle.',
  },
};

/**
 * Subject of the expert-cancelled session email, for the client or the
 * expert (en / pt / br / es). Used by the template's <title> and by the
 * `appointment-cancelled` workflow so both always agree.
 */
export function appointmentCancelledSubject({
  recipient,
  serviceName,
  clientName,
  locale,
}: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  const service = (serviceName ?? '').trim();
  const parts =
    recipient === 'client'
      ? [t.subjectClient, service]
      : [t.subjectExpert, cleanEmailName(clientName), service];
  return parts.filter(Boolean).join(' · ');
}

/** Time with its timezone, unless the caller already put the zone in the string. */
function timeWithZone(time: string, timezone: string): string {
  if (!time) return '';
  if (!timezone || time.includes(timezone)) return time;
  return `${time} (${timezone})`;
}

function NoteBlock({
  title,
  note,
  quotes,
}: {
  title: string;
  note: string;
  quotes: Copy['quotes'];
}) {
  return (
    <Section style={ELEVA_CARD_STYLES.default}>
      <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '0 0 8px 0' }}>{title}</Text>
      <Text
        style={{
          ...ELEVA_TEXT_STYLES.bodyRegular,
          margin: '0',
          paddingLeft: '12px',
          borderLeft: `3px solid ${ELEVA_COLORS.primaryLight}`,
          fontStyle: 'italic',
          whiteSpace: 'pre-line',
        }}
      >
        {`${quotes[0]}${note}${quotes[1]}`}
      </Text>
    </Section>
  );
}

function WarningBlock({ title, text }: { title: string; text: string }) {
  return (
    <Section style={{ ...ELEVA_CARD_STYLES.warning, backgroundColor: ELEVA_COLORS.warningLight }}>
      <Text
        style={{
          ...ELEVA_TEXT_STYLES.bodyRegular,
          margin: '0 0 6px 0',
          color: ELEVA_COLORS.warning,
          fontWeight: 600,
        }}
      >
        {title}
      </Text>
      <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{text}</Text>
    </Section>
  );
}

/**
 * Sent when an expert cancels a booked session: one version for the client
 * (reason, the expert's note, refund and when it arrives, a rebook button)
 * and one for the expert (what goes back to the client, what comes out of
 * their Stripe balance, what they keep). en / pt / br / es; empty rows hidden.
 *
 * @example
 * ```tsx
 * <AppointmentCancelledEmail
 *   recipient="client"
 *   recipientName="Matilde Henriques"
 *   expertName="Patricia Mota"
 *   clientName="Matilde Henriques"
 *   serviceName="Fisioterapia pélvica"
 *   appointmentDate="terça-feira, 22 de dezembro de 2026"
 *   appointmentTime="16:00 – 16:45"
 *   timezone="Europe/Lisbon"
 *   reason="expert_unavailable"
 *   paidAmount="70,00 €"
 *   refundAmount="70,00 €"
 *   refundPercentage={100}
 *   refundMethod="card"
 *   rebookUrl="https://eleva.care/pt/patimota"
 *   locale="pt"
 * />
 * ```
 */
export function AppointmentCancelledEmail({
  recipient,
  recipientName,
  expertName,
  clientName,
  serviceName,
  appointmentDate,
  appointmentTime,
  timezone,
  reason,
  note,
  paidAmount,
  refundAmount,
  refundPercentage,
  refundMethod,
  expertGivesBack,
  expertKeeps,
  fromFutureEarnings,
  rebookUrl,
  locale,
}: AppointmentCancelledEmailProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];
  const isClient = recipient === 'client';

  const expertDisplay = cleanEmailName(expertName);
  const clientDisplay = cleanEmailName(clientName);
  const expert = expertDisplay || t.expertFallback;
  const service = (serviceName ?? '').trim();
  const message = note?.trim() ?? '';
  const paid = paidAmount?.trim() ?? '';
  const refund = refundAmount?.trim() ?? '';
  const hasPercentage = typeof refundPercentage === 'number';

  const subject = appointmentCancelledSubject({ recipient, serviceName, clientName, locale: lang });
  const intro = isClient
    ? t.reasonClient[reason](expert)
    : t.expertIntro(clientDisplay || t.clientFallback);

  const details = isClient
    ? [
        { label: t.expert, value: expertDisplay },
        { label: t.date, value: appointmentDate },
        { label: t.time, value: timeWithZone(appointmentTime, timezone) },
      ]
    : [
        { label: t.client, value: clientDisplay },
        { label: t.date, value: appointmentDate },
        { label: t.time, value: timeWithZone(appointmentTime, timezone) },
        { label: t.reasonLabel, value: t.reasonExpert[reason] },
      ];

  const clientMoneyLines = refund
    ? [
        [t.refundLine(refund), paid && hasPercentage ? t.refundOf(refundPercentage, paid) : '']
          .filter(Boolean)
          .join(' '),
        t.refundTiming[refundMethod],
      ].filter(Boolean)
    : refundMethod === 'pack'
      ? [t.packSessionUsed]
      : paid
        ? [t.noRefund]
        : [];

  const expertMoneyRows = [
    { label: t.clientPaid, value: paid },
    {
      label: t.clientGetsBack,
      value: refund && hasPercentage ? `${refund} (${refundPercentage}%)` : refund,
    },
    { label: t.takenFromBalance, value: expertGivesBack?.trim() },
    { label: t.youKeep, value: expertKeeps?.trim() },
  ];
  const expertMoneyNote = refund
    ? t.feeNote
    : refundMethod === 'pack'
      ? t.packSessionUsedExpert
      : paid
        ? t.noRefundExpert
        : '';
  const showExpertMoney =
    expertMoneyNote.length > 0 || expertMoneyRows.some((row) => Boolean(row.value));

  return (
    <EmailLayout subject={subject} previewText={intro} locale={lang}>
      <Section>
        <Heading style={{ ...ELEVA_TEXT_STYLES.heading1, margin: '0 0 20px 0' }}>
          {isClient ? t.headingClient : t.headingExpert}
        </Heading>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0 0 8px 0' }}>
          {t.greeting(cleanEmailName(recipientName))}
        </Text>
        <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '0' }}>{intro}</Text>
      </Section>

      <EmailDetails title={service || t.sessionFallback} items={details} />

      {message && (
        <NoteBlock
          title={isClient ? t.noteFromExpert(expert) : t.noteToClient}
          note={message}
          quotes={t.quotes}
        />
      )}

      {isClient && clientMoneyLines.length > 0 && (
        <Section style={ELEVA_CARD_STYLES.default}>
          <Heading as="h2" style={{ ...ELEVA_TEXT_STYLES.heading3, margin: '0 0 8px 0' }}>
            {refund ? t.refundTitle : t.paymentTitle}
          </Heading>
          {clientMoneyLines.map((line, index) => (
            <Text
              key={index}
              style={{
                ...ELEVA_TEXT_STYLES.bodyRegular,
                margin: '0 0 6px 0',
                ...(index === 0 && refund ? { fontWeight: 600 } : {}),
              }}
            >
              {line}
            </Text>
          ))}
        </Section>
      )}

      {!isClient && showExpertMoney && (
        <EmailDetails title={t.moneyTitle} items={expertMoneyRows}>
          {expertMoneyNote && (
            <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '12px 0 0 0' }}>
              {expertMoneyNote}
            </Text>
          )}
        </EmailDetails>
      )}

      {!isClient && fromFutureEarnings && (
        <WarningBlock title={t.warningTitle} text={t.warningText} />
      )}

      {isClient ? (
        <>
          <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '24px 0 0 0' }}>
            {t.calendarRemovedClient}
          </Text>
          {rebookUrl && (
            <Section style={{ textAlign: 'center' as const, margin: '28px 0' }}>
              <EmailButton href={rebookUrl}>{t.rebook}</EmailButton>
            </Section>
          )}
          <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '16px 0 0 0' }}>{t.support}</Text>
        </>
      ) : (
        <EmailList
          title={t.nextTitle}
          items={[t.calendarRemovedExpert, t.clientEmailed(clientDisplay)]}
        />
      )}
    </EmailLayout>
  );
}

export default AppointmentCancelledEmail;

// Sample data for React Email preview only — never used in production rendering.
AppointmentCancelledEmail.PreviewProps = {
  recipient: 'client',
  recipientName: 'Matilde Henriques',
  expertName: 'Patricia Mota',
  clientName: 'Matilde Henriques',
  serviceName: 'Fisioterapia pélvica',
  appointmentDate: 'terça-feira, 22 de dezembro de 2026',
  appointmentTime: '16:00 – 16:45',
  timezone: 'Europe/Lisbon',
  reason: 'expert_unavailable',
  note: 'Peço desculpa, tive um imprevisto. Marque outro horário quando lhe der jeito.',
  paidAmount: '70,00 €',
  refundAmount: '70,00 €',
  refundPercentage: 100,
  refundMethod: 'card',
  rebookUrl: 'https://eleva.care/pt/patimota',
  locale: 'pt',
} satisfies AppointmentCancelledEmailProps;
