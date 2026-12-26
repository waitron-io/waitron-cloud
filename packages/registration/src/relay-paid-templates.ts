import {renderEmail} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import {mailDay} from './mail-dates.ts';
import type {RelayCollectionReady, RelayDailyReport, RelayInvoice} from './relay-payload.ts';

const reportCopy = {
 en: {
  title: 'Sales & takings', received: 'Payments received', deferred: 'Deferred payments',
  tips: 'Tips', billsClosed: 'Bills closed', gross: 'Total including VAT', fullReport: 'View full report',
 },
 es: {
  title: 'Ventas y recaudación', received: 'Pagos recibidos', deferred: 'Pagos aplazados',
  tips: 'Propinas', billsClosed: 'Cuentas cerradas', gross: 'Total con IVA', fullReport: 'Ver informe completo',
 },
};

export function relayDailyReport(body: RelayDailyReport, salesUrl: string) {
 const copy = body.locale.startsWith('es') ? reportCopy.es : reportCopy.en;
 const {businessDay, totals} = body.facts;
 const format = new Intl.NumberFormat(body.locale, {style: 'currency', currency: 'EUR'});
 const money = (value: string) => format.format(value as `${number}`).replaceAll('\u00a0', ' ');
 const day = mailDay(businessDay, body.locale, 'UTC');
 const venue = body.displayName.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
 return {
  subject: copy.title + ' · ' + day,
  ...renderEmail(WAITRON_DEFAULTS, {
   sender: venue, language: body.locale, title: copy.title, subtitle: day,
   highlight: {label: copy.gross, value: money(totals.gross)},
   rows: [
    [copy.billsClosed, totals.billsClosed.count + ' · ' + money(totals.billsClosed.total)],
    [copy.received, money(totals.received)],
    [copy.tips, money(totals.tips)],
    [copy.deferred, money(totals.deferredPayments)],
   ],
   action: {label: copy.fullReport, url: salesUrl},
  }),
 };
}

const invoiceCopy = {
 en: {
  full: 'Invoice', simplified: 'Simplified invoice', corrective: 'Corrective invoice', duplicate: 'DUPLICATE',
  privacy: (venue: string) => `Data protection. ${venue} uses your name, tax number and address to issue this invoice and meet its tax duties`,
  taxRecord: ', including sending the Tax Agency a record of it with your name and tax number',
  addressSearch: 'If address suggestions were on, Waitron Cloud may have sent the street address staff typed, and any suggestion they chose, to Google Maps.',
  contact: 'Your rights and more information', order: 'View order',
 },
 es: {
  full: 'Factura', simplified: 'Factura simplificada', corrective: 'Factura rectificativa', duplicate: 'DUPLICADO',
  privacy: (venue: string) => `Protección de datos. ${venue} trata su nombre, NIF y dirección para emitir esta factura y cumplir sus obligaciones fiscales`,
  taxRecord: ', incluida la remisión a la Agencia Tributaria de un registro de la factura con su nombre y su NIF',
  addressSearch: 'Si las sugerencias de dirección estaban activadas, Waitron Cloud pudo enviar a Google Maps la dirección que escribió el personal y la sugerencia que eligió, si eligió alguna.',
  contact: 'Derechos y más información', order: 'Ver pedido',
 },
};

export function relayInvoice(body: RelayInvoice, orderUrl?: string) {
 const copy = body.locale.startsWith('es') ? invoiceCopy.es : invoiceCopy.en;
 const {invoiceNumber, invoiceType, total, duplicate, privacy} = body.facts;
 const title = invoiceType === 'F1' ? copy.full : invoiceType === 'F2' ? copy.simplified : copy.corrective;
 const amount = new Intl.NumberFormat(body.locale, {style: 'currency', currency: 'EUR'}).format(total as `${number}`);
 const caption = title + ' ' + invoiceNumber;
 const notice: (string | {label: string; url: string})[] = [];
 if (privacy && invoiceType !== 'F2' && invoiceType !== 'R5') {
  const {privacyEmail, privacyNoticeUrl} = privacy;
  if (privacyEmail || privacyNoticeUrl) {
   notice.push(copy.privacy(body.displayName) + (privacy.taxRecord ? copy.taxRecord : '') + '.\n',
    copy.addressSearch, '\n' + copy.contact + ': ');
   if (privacyEmail) notice.push({label: privacyEmail, url: 'mailto:' + encodeURIComponent(privacyEmail).replace('%40', '@')});
   if (privacyEmail && privacyNoticeUrl) notice.push(', ');
   if (privacyNoticeUrl) notice.push({label: privacyNoticeUrl, url: privacyNoticeUrl});
  }
 }
 return {
  subject: duplicate ? caption + ' · ' + copy.duplicate : caption,
  ...renderEmail(WAITRON_DEFAULTS, {
   sender: body.displayName, title: caption, language: body.locale,
   highlight: {label: 'Total', value: amount.replaceAll('\u00a0', ' ')},
   ...(duplicate && {badge: copy.duplicate}),
   ...(orderUrl && {action: {label: copy.order, url: orderUrl}}),
   ...(notice.length && {notice}),
  }),
 };
}

const readyCopy = {
 en: ['Your order is ready', 'Your number'],
 es: ['Tu pedido está listo', 'Tu número'],
 ca: ['La teva comanda està a punt', 'El teu número'],
 gl: ['O teu pedido está listo', 'O teu número'],
} as const;

const readySubject: Record<string, (number: number) => string> = {
 en: number => `Your order ${number} is ready`,
 es: number => `Tu pedido ${number} está listo`,
 ca: number => `La teva comanda ${number} està a punt`,
 gl: number => `O teu pedido ${number} está listo`,
};

export function relayCollectionReady(body: RelayCollectionReady) {
 const subject = readySubject[body.locale]!(body.facts.orderNumber);
 const [title, label] = readyCopy[body.locale as keyof typeof readyCopy];
 const {html} = renderEmail(WAITRON_DEFAULTS, {
  sender: body.displayName, title, language: body.locale,
  highlight: {label, value: String(body.facts.orderNumber)},
 });
 return {subject, html, text: subject + '\n' + body.displayName};
}
