import type {RelayDailyReport, RelayInvoice, RelayReportDetails} from './relay-payload.ts';

const reportCopy = {
 en: {
  title: 'Sales & takings', received: 'Payments received', deferred: 'Deferred payments',
  tips: 'Tips', billsClosed: 'Bills closed', sales: 'Sales', corrections: 'Correctives', voids: 'Voids',
  vat: 'VAT by rate', rate: 'Rate', otherOrigin: 'Other source', outside: 'Outside payments', refunded: 'Refunded',
  base: 'Taxable base', tax: 'VAT', gross: 'Total including VAT', noDepartment: 'No department',
  topSellers: 'Top sellers', closes: 'Drawer closes', floats: 'Open waiter floats',
  counted: 'Counted', difference: 'Difference', reminders: 'Drawer close reminders',
  overdue: (name: string) => `${name} needs a close.`,
  needsTill: 'Assign it to a till so staff can close it.',
  salesHistory: 'Find earlier closes in Sales.',
  methods: {cash: 'Cash', card: 'Card', voucher: 'Voucher', deferred: 'Deferred', other: 'Other'},
 },
 es: {
  title: 'Ventas y cobros', received: 'Pagos recibidos', deferred: 'Pagos aplazados',
  tips: 'Propinas', billsClosed: 'Cuentas cerradas', sales: 'Ventas', corrections: 'Rectificativos', voids: 'Anulaciones',
  vat: 'IVA por tipo', rate: 'Tipo', otherOrigin: 'Otro origen', outside: 'Pagos externos', refunded: 'Reembolsado',
  base: 'Base imponible', tax: 'IVA', gross: 'Total con IVA', noDepartment: 'Sin departamento',
  topSellers: 'Más vendidos', closes: 'Cierres de caja', floats: 'Fondos de cambio del personal pendientes',
  counted: 'Recuento', difference: 'Diferencia', reminders: 'Avisos de cierre de caja',
  overdue: (name: string) => `Falta cerrar ${name}.`,
  needsTill: 'Asígnalo a un TPV para que el personal pueda cerrarlo.',
  salesHistory: 'Consulta los cierres anteriores en Ventas.',
  methods: {cash: 'Efectivo', card: 'Tarjeta', voucher: 'Vale', deferred: 'Aplazado', other: 'Otro'},
 },
};

// A venue label can fill one report row. Keep it from adding headings or changing text direction.
function reportLabel(value: string): string {
 return value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Bidi_Control}/gu, '');
}

function reportNumber(value: string, decimalMark: string): string {
 const point = value.indexOf('.');
 if (point === -1) return value;
 let end = value.length;
 while (value[end - 1] === '0') end--;
 return end === point + 1 ? value.slice(0, point)
  : value.slice(0, point) + decimalMark + value.slice(point + 1, end);
}

export function relayDailyReport(body: RelayDailyReport, details: RelayReportDetails) {
 const spanish = body.locale.startsWith('es');
 const copy = spanish ? reportCopy.es : reportCopy.en;
 const {businessDay, totals} = body.facts;
 const {counts, vat} = details;
 const format = new Intl.NumberFormat(body.locale, {style: 'currency', currency: 'EUR'});
 const money = (value: string) => format.format(value as `${number}`);
 const number = (value: string) => reportNumber(value, spanish ? ',' : '.');
 const closed = ({count, total}: typeof totals.billsClosed) => `${copy.billsClosed}  ${count} · ${money(total)}`;
 const tender = ({method, amount, tip}: RelayReportDetails['byOrigin'][number]['byMethod'][number]) =>
  `${copy.methods[method]}  ${money(amount)}  (${copy.tips} ${money(tip)})`;
 const seller = ({name, quantity, total}: RelayReportDetails['topSellers'][number]['variants'][number]) =>
  `${reportLabel(name)}  ${number(quantity)}  ${money(total)}`;
 const subject = `${copy.title} · ${businessDay}`;
 const lines = [
  reportLabel(body.displayName), subject, '',
  `${copy.received}  ${money(totals.received)}`,
  `${copy.deferred}  ${money(totals.deferredPayments)}`,
  `${copy.tips}  ${money(totals.tips)}`,
  closed(totals.billsClosed),
  `${copy.sales}  ${counts.sales}  |  ${copy.corrections}  ${counts.corrections}  |  ${copy.voids}  ${counts.voids}`,
  ...details.byOrigin.flatMap(({deviceName, byMethod}) => ['', reportLabel(deviceName ?? copy.otherOrigin), ...byMethod.map(tender)]),
  ...(details.outsidePayments.length ? ['', copy.outside, ...details.outsidePayments.map(({orderNumber, amount, refunded}) =>
   `#${orderNumber}  ${money(amount)}  (${copy.refunded} ${money(refunded)})`)] : []),
  '', copy.vat, `${copy.rate}  ${copy.base}  ${copy.tax}`,
  ...vat.byRate.map(({rate, base, tax}) => `${number(rate)}%  ${money(base)}  ${money(tax)}`),
  `${copy.base}  ${money(vat.baseTotal)}  |  ${copy.tax}  ${money(vat.taxTotal)}`,
  `${copy.gross}  ${money(totals.gross)}`,
  ...(details.drawerCloses.length ? ['', copy.closes, ...details.drawerCloses.map(({name, counted, difference}) =>
   `${reportLabel(name)} · ${copy.counted} ${money(counted)} · ${copy.difference} ${money(difference)}`)] : []),
  ...(details.drawerReminders.length ? ['', copy.reminders, ...details.drawerReminders.map(({name, needsTill}) =>
   copy.overdue(reportLabel(name)) + (needsTill ? ' ' + copy.needsTill : ''))] : []),
  ...(details.openFloats.length ? ['', copy.floats, ...details.openFloats.map(reportLabel)] : []),
  ...details.departments.flatMap(({departmentName, byMethod, billsClosed}) =>
   ['', reportLabel(departmentName ?? copy.noDepartment), closed(billsClosed), ...byMethod.map(tender)]),
  '', copy.topSellers,
  ...details.topSellers.flatMap(row => [seller(row), ...row.variants.map(variant => '  ' + seller(variant))]),
 ];
 return {subject, text: lines.join('\n'), linkLabel: copy.salesHistory};
}

const invoiceCopy = {
 en: {
  full: 'Invoice', simplified: 'Simplified invoice', corrective: 'Corrective invoice', duplicate: 'Duplicate',
  opening: (title: string, number: string, total: string, venue: string) => `Attached is ${title} ${number} for ${total}. ${venue}`,
  privacy: (venue: string) => `Data protection. ${venue} uses your name, tax number and address to issue this invoice and meet its tax duties`,
  taxRecord: ', including sending the Tax Agency a record of it with your name and tax number',
  addressSearch: 'If address suggestions were on, Waitron Cloud may have sent the street address staff typed, and any suggestion they chose, to Google Maps.',
  contact: 'Your rights and more information',
 },
 es: {
  full: 'Factura', simplified: 'Factura simplificada', corrective: 'Factura rectificativa', duplicate: 'Duplicado',
  opening: (title: string, number: string, total: string, venue: string) => `Adjuntamos la ${title} ${number}, de ${total}. ${venue}`,
  privacy: (venue: string) => `Protección de datos. ${venue} trata su nombre, NIF y dirección para emitir esta factura y cumplir sus obligaciones fiscales`,
  taxRecord: ', incluida la remisión a la Agencia Tributaria de un registro de la factura con su nombre y su NIF',
  addressSearch: 'Si las sugerencias de dirección estaban activadas, Waitron Cloud pudo enviar a Google Maps la dirección que escribió el personal y la sugerencia que eligió, si eligió alguna.',
  contact: 'Derechos y más información',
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
 return {subject: `${title} ${invoiceNumber}`, text: lines.join('\n')};
}
