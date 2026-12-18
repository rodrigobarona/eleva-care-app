import { EmailDetails, EmailLayout, EmailList } from '@/components/emails';
import { ELEVA_CARD_STYLES, ELEVA_COLORS, ELEVA_TEXT_STYLES } from '@/emails/utils/brand-constants';
import { cleanEmailName, normalizeLocale, type SupportedLocale } from '@/emails/utils/i18n';
import type { CancellationReason } from '@/lib/constants/cancellations';
import { Heading, Section, Text } from '@react-email/components';
import React from 'react';

export type PackCancelledRecipient = 'client' | 'expert';
export type PackRefundMethod = 'card' | 'multibanco' | 'none';

export interface PackCancelledSession {
  date: string;
  time: string;
}

/** Mirrors the `pack-cancelled` workflow payload. Amounts arrive already formatted. */
export interface PackCancelledEmailProps {
  recipient: PackCancelledRecipient;
  recipientName: string;
  expertName: string;
  clientName: string;
  packName: string;
  sessionsTotal: number;
  sessionsUsed: number;
  reason: CancellationReason;
  /** The expert's message to the client. */
  note?: string;
  paidAmount: string;
  /** Absent when no refund was made. */
  refundAmount?: string;
  refundPercentage?: number;
  refundMethod: PackRefundMethod;
  /** Booked sessions from the pack that were cancelled with it. */
  cancelledSessions?: PackCancelledSession[];
  /** Booked sessions from the pack that still go ahead. */
  keptSessions?: PackCancelledSession[];
  /** Expert only. */
  expertGivesBack?: string;
  /** Expert only. */
  expertKeeps?: string;
  /** Expert only: the money had already been paid out to the expert's bank. */
  fromFutureEarnings?: boolean;
  locale?: SupportedLocale | string;
}

interface SubjectInput {
  recipient: PackCancelledRecipient;
  packName?: string;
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
  packFallback: string;
  clientIntro: (pack: string, expert: string) => string;
  reasonClient: Record<CancellationReason, (expert: string) => string>;
  expertIntro: (client: string, pack: string) => string;
  reasonLabel: string;
  reasonExpert: Record<CancellationReason, string>;
  expert: string;
  client: string;
  sessionsUsed: string;
  usedOf: (used: number, total: number) => string;
  noteFromExpert: (expert: string) => string;
  noteToClient: string;
  quotes: [string, string];
  refundTitle: string;
  paymentTitle: string;
  refundLine: (amount: string) => string;
  refundOf: (percentage: number, paid: string) => string;
  refundTiming: Record<PackRefundMethod, string>;
  noRefund: string;
  cancelledTitle: string;
  keptTitle: string;
  calendarRemovedClient: string;
  support: string;
  moneyTitle: string;
  clientPaid: string;
  clientGetsBack: string;
  takenFromBalance: string;
  youKeep: string;
  feeNote: string;
  noRefundExpert: string;
  warningTitle: string;
  warningText: string;
  nextTitle: string;
  calendarRemovedExpert: string;
  clientEmailed: (client: string) => string;
};

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    subjectClient: 'Your session pack was cancelled',
    subjectExpert: 'Pack cancelled',
    headingClient: 'Your session pack was cancelled',
    headingExpert: 'Pack cancelled',
    greeting: (name) => (name ? `Hi ${name},` : 'Hi,'),
    expertFallback: 'your expert',
    packFallback: 'Your pack',
    clientIntro: (pack, expert) =>
      `Your pack${pack ? ` “${pack}”` : ''} with ${expert} was cancelled, so its pack code no longer works.`,
    reasonClient: {
      expert_unavailable: (expert) =>
        `It was cancelled because ${expert} can no longer offer these sessions.`,
      client_requested: () => 'This was done as you asked.',
      late_cancellation: () =>
        'This was done at your request, after the cancellation window had closed.',
      other: () => '',
    },
    expertIntro: (client, pack) =>
      `You cancelled ${client ? `${client}'s` : "your client's"} pack${pack ? ` “${pack}”` : ''}.`,
    reasonLabel: 'Reason',
    reasonExpert: {
      expert_unavailable: "You can't offer it",
      client_requested: 'The client asked',
      late_cancellation: 'The client asked, after the cancellation window',
      other: 'Other',
    },
    expert: 'Expert',
    client: 'Client',
    sessionsUsed: 'Sessions used',
    usedOf: (used, total) => `${used} of ${total}`,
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
      none: '',
    },
    noRefund: 'No refund was issued for this pack.',
    cancelledTitle: 'These booked sessions were cancelled too',
    keptTitle: 'These booked sessions still go ahead',
    calendarRemovedClient: 'The calendar invites for the cancelled sessions have been removed.',
    support: 'Questions? Write to us at support@eleva.care.',
    moneyTitle: 'Payment and refund',
    clientPaid: 'Client paid',
    clientGetsBack: 'Client gets back',
    takenFromBalance: 'Taken back from your Stripe balance',
    youKeep: 'You keep',
    feeNote: "Eleva gives back its fee on the refunded part and covers Stripe's processing fee.",
    noRefundExpert: 'The client gets no refund.',
    warningTitle: 'Already paid out to you',
    warningText:
      'This money had already been sent to your bank, so it was taken from your Stripe balance. Stripe recovers it from your next earnings, or debits your bank account if there are none for a while.',
    nextTitle: 'What we did',
    calendarRemovedExpert: 'We removed the cancelled sessions from your Google Calendar.',
    clientEmailed: (client) =>
      client ? `We emailed ${client} to let them know.` : 'We emailed the client to let them know.',
  },
  pt: {
    subjectClient: 'O seu pack de sessões foi cancelado',
    subjectExpert: 'Pack cancelado',
    headingClient: 'O seu pack de sessões foi cancelado',
    headingExpert: 'Pack cancelado',
    greeting: (name) => (name ? `Olá, ${name},` : 'Olá,'),
    expertFallback: 'o seu especialista',
    packFallback: 'O seu pack',
    clientIntro: (pack, expert) =>
      `O seu pack${pack ? ` «${pack}»` : ''} com ${expert} foi cancelado, por isso o código do pack deixou de funcionar.`,
    reasonClient: {
      expert_unavailable: (expert) =>
        `Foi cancelado porque ${expert} já não pode realizar estas sessões.`,
      client_requested: () => 'Foi cancelado tal como pediu.',
      late_cancellation: () => 'Foi cancelado a seu pedido, já depois do prazo de cancelamento.',
      other: () => '',
    },
    expertIntro: (client, pack) =>
      `Cancelou o pack${pack ? ` «${pack}»` : ''} ${client ? `de ${client}` : 'do seu cliente'}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'Não está disponível',
      client_requested: 'Pedido do cliente',
      late_cancellation: 'Pedido do cliente fora do prazo de cancelamento',
      other: 'Outro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    sessionsUsed: 'Sessões utilizadas',
    usedOf: (used, total) => `${used} de ${total}`,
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
      none: '',
    },
    noRefund: 'Não foi feito reembolso deste pack.',
    cancelledTitle: 'Estas sessões marcadas também foram canceladas',
    keptTitle: 'Estas sessões marcadas mantêm-se',
    calendarRemovedClient: 'Os convites de calendário das sessões canceladas foram removidos.',
    support: 'Dúvidas? Escreva-nos para support@eleva.care.',
    moneyTitle: 'Pagamento e reembolso',
    clientPaid: 'O cliente pagou',
    clientGetsBack: 'O cliente recebe de volta',
    takenFromBalance: 'Retirado do seu saldo Stripe',
    youKeep: 'Fica com',
    feeNote:
      'A Eleva devolve a comissão da parte reembolsada e assume a taxa de processamento da Stripe.',
    noRefundExpert: 'O cliente não recebe reembolso.',
    warningTitle: 'Este valor já lhe tinha sido pago',
    warningText:
      'Este valor já tinha sido transferido para o seu banco, por isso foi retirado do seu saldo Stripe. A Stripe recupera-o dos seus próximos ganhos ou, se não houver ganhos durante algum tempo, debita-o da sua conta bancária.',
    nextTitle: 'O que fizemos',
    calendarRemovedExpert: 'Removemos as sessões canceladas do seu Google Calendar.',
    clientEmailed: (client) =>
      client ? `Enviámos um email a ${client} a avisar.` : 'Enviámos um email ao cliente a avisar.',
  },
  br: {
    subjectClient: 'Seu pacote de sessões foi cancelado',
    subjectExpert: 'Pacote cancelado',
    headingClient: 'Seu pacote de sessões foi cancelado',
    headingExpert: 'Pacote cancelado',
    greeting: (name) => (name ? `Olá, ${name},` : 'Olá,'),
    expertFallback: 'seu especialista',
    packFallback: 'Seu pacote',
    clientIntro: (pack, expert) =>
      `Seu pacote${pack ? ` “${pack}”` : ''} com ${expert} foi cancelado, então o código do pacote não funciona mais.`,
    reasonClient: {
      expert_unavailable: (expert) =>
        `Foi cancelado porque ${expert} não pode mais realizar estas sessões.`,
      client_requested: () => 'Foi cancelado como você pediu.',
      late_cancellation: () => 'Foi cancelado a seu pedido, depois do prazo de cancelamento.',
      other: () => '',
    },
    expertIntro: (client, pack) =>
      `Você cancelou o pacote${pack ? ` “${pack}”` : ''} ${client ? `de ${client}` : 'do seu cliente'}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'Você não está disponível',
      client_requested: 'Pedido do cliente',
      late_cancellation: 'Pedido do cliente fora do prazo de cancelamento',
      other: 'Outro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    sessionsUsed: 'Sessões usadas',
    usedOf: (used, total) => `${used} de ${total}`,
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
      none: '',
    },
    noRefund: 'Não houve reembolso deste pacote.',
    cancelledTitle: 'Estas sessões agendadas também foram canceladas',
    keptTitle: 'Estas sessões agendadas continuam de pé',
    calendarRemovedClient: 'Os convites da agenda das sessões canceladas foram removidos.',
    support: 'Dúvidas? Fale com a gente em support@eleva.care.',
    moneyTitle: 'Pagamento e reembolso',
    clientPaid: 'O cliente pagou',
    clientGetsBack: 'O cliente recebe de volta',
    takenFromBalance: 'Retirado do seu saldo na Stripe',
    youKeep: 'Você fica com',
    feeNote:
      'A Eleva devolve a comissão da parte reembolsada e cobre a taxa de processamento da Stripe.',
    noRefundExpert: 'O cliente não recebe reembolso.',
    warningTitle: 'Esse valor já tinha sido pago a você',
    warningText:
      'Esse valor já tinha sido enviado para o seu banco, por isso foi retirado do seu saldo na Stripe. A Stripe recupera o valor dos seus próximos ganhos ou, se não houver ganhos por um tempo, debita da sua conta bancária.',
    nextTitle: 'O que fizemos',
    calendarRemovedExpert: 'Removemos as sessões canceladas do seu Google Agenda.',
    clientEmailed: (client) =>
      client
        ? `Enviamos um e-mail para ${client} avisando.`
        : 'Enviamos um e-mail avisando o cliente.',
  },
  es: {
    subjectClient: 'Se ha cancelado tu pack de sesiones',
    subjectExpert: 'Pack cancelado',
    headingClient: 'Se ha cancelado tu pack de sesiones',
    headingExpert: 'Pack cancelado',
    greeting: (name) => (name ? `Hola, ${name}:` : 'Hola:'),
    expertFallback: 'tu especialista',
    packFallback: 'Tu pack',
    clientIntro: (pack, expert) =>
      `Tu pack${pack ? ` «${pack}»` : ''} con ${expert} se ha cancelado, así que el código del pack ya no funciona.`,
    reasonClient: {
      expert_unavailable: (expert) =>
        `Se ha cancelado porque ${expert} ya no puede ofrecer estas sesiones.`,
      client_requested: () => 'Se ha cancelado tal como pediste.',
      late_cancellation: () =>
        'Se ha cancelado a petición tuya, una vez pasado el plazo de cancelación.',
      other: () => '',
    },
    expertIntro: (client, pack) =>
      `Has cancelado el pack${pack ? ` «${pack}»` : ''} ${client ? `de ${client}` : 'de tu cliente'}.`,
    reasonLabel: 'Motivo',
    reasonExpert: {
      expert_unavailable: 'No estás disponible',
      client_requested: 'Lo pidió el cliente',
      late_cancellation: 'Lo pidió el cliente fuera del plazo de cancelación',
      other: 'Otro',
    },
    expert: 'Especialista',
    client: 'Cliente',
    sessionsUsed: 'Sesiones usadas',
    usedOf: (used, total) => `${used} de ${total}`,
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
      none: '',
    },
    noRefund: 'No se ha hecho ningún reembolso por este pack.',
    cancelledTitle: 'Estas sesiones reservadas también se han cancelado',
    keptTitle: 'Estas sesiones reservadas se mantienen',
    calendarRemovedClient:
      'Hemos eliminado las invitaciones de calendario de las sesiones canceladas.',
    support: '¿Dudas? Escríbenos a support@eleva.care.',
    moneyTitle: 'Pago y reembolso',
    clientPaid: 'El cliente pagó',
    clientGetsBack: 'Se le devuelve al cliente',
    takenFromBalance: 'Se descuenta de tu saldo de Stripe',
    youKeep: 'Te quedas con',
    feeNote:
      'Eleva devuelve su comisión de la parte reembolsada y asume la comisión de procesamiento de Stripe.',
    noRefundExpert: 'El cliente no recibe reembolso.',
    warningTitle: 'Este dinero ya se te había pagado',
    warningText:
      'Este dinero ya se había enviado a tu banco, así que se ha descontado de tu saldo de Stripe. Stripe lo recupera de tus próximos ingresos o, si no hay ingresos durante un tiempo, lo carga en tu cuenta bancaria.',
    nextTitle: 'Lo que hemos hecho',
    calendarRemovedExpert: 'Hemos eliminado las sesiones canceladas de tu Google Calendar.',
    clientEmailed: (client) =>
      client
        ? `Hemos enviado un correo a ${client} para avisarle.`
        : 'Hemos enviado un correo al cliente para avisarle.',
  },
};

/**
 * Subject of the expert-cancelled pack email, for the client or the expert
 * (en / pt / br / es). Used by the template's <title> and by the
 * `pack-cancelled` workflow so both always agree.
 */
export function packCancelledSubject({
  recipient,
  packName,
  clientName,
  locale,
}: SubjectInput): string {
  const t = COPY[normalizeLocale(locale)];
  const pack = (packName ?? '').trim();
  const parts =
    recipient === 'client'
      ? [t.subjectClient, pack]
      : [t.subjectExpert, cleanEmailName(clientName), pack];
  return parts.filter(Boolean).join(' · ');
}

function sessionLabels(sessions: PackCancelledSession[] | undefined): string[] {
  return (sessions ?? [])
    .map((session) => [session.date, session.time].filter(Boolean).join(', '))
    .filter(Boolean);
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
 * Sent when an expert cancels a session pack: one version for the client
 * (the pack code no longer works, sessions used, refund and when it arrives,
 * which booked sessions were cancelled and which still go ahead) and one for
 * the expert (money rows, and a warning when the refund came out of money
 * already paid out). en / pt / br / es; empty rows hidden.
 *
 * @example
 * ```tsx
 * <PackCancelledEmail
 *   recipient="client"
 *   recipientName="Matilde Henriques"
 *   expertName="Patricia Mota"
 *   clientName="Matilde Henriques"
 *   packName="Pack de 5 sessões"
 *   sessionsTotal={5}
 *   sessionsUsed={2}
 *   reason="expert_unavailable"
 *   paidAmount="300,00 €"
 *   refundAmount="180,00 €"
 *   refundPercentage={60}
 *   refundMethod="card"
 *   cancelledSessions={[{ date: 'terça-feira, 5 de janeiro de 2027', time: '16:00 – 16:45' }]}
 *   locale="pt"
 * />
 * ```
 */
export function PackCancelledEmail({
  recipient,
  recipientName,
  expertName,
  clientName,
  packName,
  sessionsTotal,
  sessionsUsed,
  reason,
  note,
  paidAmount,
  refundAmount,
  refundPercentage,
  refundMethod,
  cancelledSessions,
  keptSessions,
  expertGivesBack,
  expertKeeps,
  fromFutureEarnings,
  locale,
}: PackCancelledEmailProps) {
  const lang = normalizeLocale(locale);
  const t = COPY[lang];
  const isClient = recipient === 'client';

  const expertDisplay = cleanEmailName(expertName);
  const clientDisplay = cleanEmailName(clientName);
  const expert = expertDisplay || t.expertFallback;
  const pack = (packName ?? '').trim();
  const message = note?.trim() ?? '';
  const paid = paidAmount?.trim() ?? '';
  const refund = refundAmount?.trim() ?? '';
  const hasPercentage = typeof refundPercentage === 'number';
  const cancelled = sessionLabels(cancelledSessions);
  const kept = sessionLabels(keptSessions);

  const subject = packCancelledSubject({ recipient, packName, clientName, locale: lang });
  const intro = isClient ? t.clientIntro(pack, expert) : t.expertIntro(clientDisplay, pack);
  const reasonSentence = isClient ? t.reasonClient[reason](expert) : '';
  const used =
    sessionsTotal > 0
      ? t.usedOf(Math.min(Math.max(0, sessionsUsed), sessionsTotal), sessionsTotal)
      : '';

  const details = isClient
    ? [
        { label: t.expert, value: expertDisplay },
        { label: t.sessionsUsed, value: used },
      ]
    : [
        { label: t.client, value: clientDisplay },
        { label: t.sessionsUsed, value: used },
        { label: t.reasonLabel, value: t.reasonExpert[reason] },
      ];

  const clientMoneyLines = refund
    ? [
        [t.refundLine(refund), paid && hasPercentage ? t.refundOf(refundPercentage, paid) : '']
          .filter(Boolean)
          .join(' '),
        t.refundTiming[refundMethod],
      ].filter(Boolean)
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
  const expertMoneyNote = refund ? t.feeNote : paid ? t.noRefundExpert : '';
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
        {reasonSentence && (
          <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '8px 0 0 0' }}>
            {reasonSentence}
          </Text>
        )}
      </Section>

      <EmailDetails title={pack || t.packFallback} items={details} />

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

      <EmailList title={t.cancelledTitle} items={cancelled} />
      <EmailList title={t.keptTitle} items={kept} />

      {isClient ? (
        <>
          {cancelled.length > 0 && (
            <Text style={{ ...ELEVA_TEXT_STYLES.bodyRegular, margin: '24px 0 0 0' }}>
              {t.calendarRemovedClient}
            </Text>
          )}
          <Text style={{ ...ELEVA_TEXT_STYLES.bodySmall, margin: '16px 0 0 0' }}>{t.support}</Text>
        </>
      ) : (
        <EmailList
          title={t.nextTitle}
          items={[
            cancelled.length > 0 ? t.calendarRemovedExpert : '',
            t.clientEmailed(clientDisplay),
          ]}
        />
      )}
    </EmailLayout>
  );
}

export default PackCancelledEmail;

// Sample data for React Email preview only — never used in production rendering.
PackCancelledEmail.PreviewProps = {
  recipient: 'client',
  recipientName: 'Matilde Henriques',
  expertName: 'Patricia Mota',
  clientName: 'Matilde Henriques',
  packName: 'Pack de 5 sessões',
  sessionsTotal: 5,
  sessionsUsed: 2,
  reason: 'expert_unavailable',
  note: 'Peço desculpa, vou estar ausente nos próximos meses.',
  paidAmount: '300,00 €',
  refundAmount: '180,00 €',
  refundPercentage: 60,
  refundMethod: 'card',
  cancelledSessions: [{ date: 'terça-feira, 5 de janeiro de 2027', time: '16:00 – 16:45' }],
  keptSessions: [{ date: 'terça-feira, 22 de dezembro de 2026', time: '16:00 – 16:45' }],
  locale: 'pt',
} satisfies PackCancelledEmailProps;
