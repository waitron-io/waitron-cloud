import {mailDay} from './mail-dates.ts';
import type {RelayCollectionReady, RelayDailyReport, RelayInvoice} from './relay-payload.ts';

const reportCopy = {
 en: {
  title: 'Sales & takings', received: 'Payments received', deferred: 'Deferred payments',
  tips: 'Tips', billsClosed: 'Bills closed', gross: 'Total including VAT', download: 'Download full report',
 },
 es: {
  title: 'Ventas y cobros', received: 'Pagos recibidos', deferred: 'Pagos aplazados',
  tips: 'Propinas', billsClosed: 'Cuentas cerradas', gross: 'Total con IVA', download: 'Descargar informe completo',
 },
};

export function relayDailyReport(body: RelayDailyReport) {
 const copy = body.locale.startsWith('es') ? reportCopy.es : reportCopy.en;
 const {businessDay, totals} = body.facts;
 const format = new Intl.NumberFormat(body.locale, {style: 'currency', currency: 'EUR'});
 const money = (value: string) => format.format(value as `${number}`);
 const subject = `${copy.title} · ${mailDay(businessDay, body.locale, 'UTC')}`;
 // Keep the venue label on one line even when it contains a Unicode line separator.
 const venue = body.displayName.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
 const lines = [
  venue, subject, '',
  `${copy.received}  ${money(totals.received)}`,
  `${copy.deferred}  ${money(totals.deferredPayments)}`,
  `${copy.tips}  ${money(totals.tips)}`,
  `${copy.billsClosed}  ${totals.billsClosed.count} · ${money(totals.billsClosed.total)}`,
  `${copy.gross}  ${money(totals.gross)}`,
 ];
 return {subject, text: lines.join('\n'), linkLabel: copy.download};
}

const invoiceCopy = {
 en: {
  full: 'Invoice', simplified: 'Simplified invoice', corrective: 'Corrective invoice', duplicate: 'Duplicate',
  opening: (title: string, number: string, total: string, venue: string) => `Attached is ${title} ${number} for ${total}. ${venue}`,
  privacy: (venue: string) => `Data protection. ${venue} uses your name, tax number and address to issue this invoice and meet its tax duties`,
  taxRecord: ', including sending the Tax Agency a record of it with your name and tax number',
  addressSearch: 'If address suggestions were on, Waitron Cloud may have sent the street address staff typed, and any suggestion they chose, to Google Maps.',
  contact: 'Your rights and more information', order: 'View order',
 },
 es: {
  full: 'Factura', simplified: 'Factura simplificada', corrective: 'Factura rectificativa', duplicate: 'Duplicado',
  opening: (title: string, number: string, total: string, venue: string) => `Adjuntamos la ${title} ${number}, de ${total}. ${venue}`,
  privacy: (venue: string) => `Protección de datos. ${venue} trata su nombre, NIF y dirección para emitir esta factura y cumplir sus obligaciones fiscales`,
  taxRecord: ', incluida la remisión a la Agencia Tributaria de un registro de la factura con su nombre y su NIF',
  addressSearch: 'Si las sugerencias de dirección estaban activadas, Waitron Cloud pudo enviar a Google Maps la dirección que escribió el personal y la sugerencia que eligió, si eligió alguna.',
  contact: 'Derechos y más información', order: 'Ver pedido',
 },
};

export function relayInvoice(body: RelayInvoice) {
 const copy = body.locale.startsWith('es') ? invoiceCopy.es : invoiceCopy.en;
 const {invoiceNumber, invoiceType, total, duplicate, privacy} = body.facts;
 const title = invoiceType === 'F1' ? copy.full : invoiceType === 'F2' ? copy.simplified : copy.corrective;
 const amount = new Intl.NumberFormat(body.locale, {style: 'currency', currency: 'EUR'}).format(total as `${number}`);
 const lines = [copy.opening(title.toLocaleLowerCase(body.locale), invoiceNumber, amount, body.displayName)];
 if (duplicate) lines.push(copy.duplicate);
 if (privacy && invoiceType !== 'F2' && invoiceType !== 'R5') {
  const contacts = [privacy.privacyEmail, privacy.privacyNoticeUrl].filter(Boolean);
  if (contacts.length) lines.push('', copy.privacy(body.displayName) + (privacy.taxRecord ? copy.taxRecord : '') + '.',
   copy.addressSearch, copy.contact + ': ' + contacts.join(', '));
 }
 return {subject: `${title} ${invoiceNumber}`, text: lines.join('\n'), linkLabel: copy.order};
}

const readySubject: Record<string, (number: number) => string> = {
 en: number => `Your order ${number} is ready`,
 es: number => `Tu pedido ${number} está listo`,
 ca: number => `La teva comanda ${number} està a punt`,
 gl: number => `O teu pedido ${number} está listo`,
};

export function relayCollectionReady(body: RelayCollectionReady) {
 const subject = readySubject[body.locale]!(body.facts.orderNumber);
 return {subject, text: subject + '\n' + body.displayName};
}
