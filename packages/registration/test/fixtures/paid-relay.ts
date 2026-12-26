import {createHash} from 'node:crypto';

type Common<T>=Omit<T,'token'|'code'>;
function withoutSecret<T extends object>(source:T):Common<T>{
 const {token,code,...common}=source as T&{token?:unknown;code?:unknown};
 return common as Common<T>;
}
function digest(content: string | Buffer) {
 return {length: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex')};
}

export function invoice<T extends object>(source: T, pdf = Buffer.from('%PDF-1.7 synthetic attachment')) {
 const common = withoutSecret(source);
 return {
  body: {...common, version: 2 as const, class: 'invoice' as const,
   facts: {invoiceNumber: 'A/1', invoiceType: 'F1' as const, total: '12.34', duplicate: true,
    privacy: {privacyEmail: 'privacy@example.test', privacyNoticeUrl: 'https://privacy.example.test', taxRecord: true}},
   attachment: {filename: 'A-1.pdf', contentType: 'application/pdf' as const, ...digest(pdf)}},
  detached: {attachment: pdf.toString('base64')},
 };
}

export const reportDetails = {
 counts: {sales: 4, corrections: 1, voids: 2},
 byOrigin: [{deviceName: '<Patio & bar>', byMethod: [{method: 'card', amount: '5.75', tip: '0.25'}]}],
 outsidePayments: [{orderNumber: 42, amount: '1.25', refunded: '0.50'}],
 vat: {byRate: [{rate: '21.00', base: '10.00', tax: '2.10'}], baseTotal: '10.00', taxTotal: '2.10'},
 drawerCloses: [{name: 'Drawer One', counted: '12.00', difference: '-0.10'}],
 drawerReminders: [{name: 'Drawer Two', needsTill: true}],
 openFloats: ['Ana Float'],
 departments: [{departmentName: 'Bar', byMethod: [{method: 'cash', amount: '2.75', tip: '0.00'}],
  billsClosed: {count: 1, total: '2.75'}}],
 topSellers: [{name: 'Tea', quantity: '3.00', total: '6.00', variants: [{name: 'Oat', quantity: '1.250', total: '3.00'}]}],
};

export function dailyReportTotals<T extends object>(source: T) {
 const common = withoutSecret(source);
 return {...common, version: 2 as const, class: 'daily_report' as const,
  facts: {businessDay: '2026-11-29', salesUrl: 'https://manage.example.test/sales/daily-report/2026-11-29',
   totals: {received: '10.00', deferredPayments: '1.00', billsClosed: {count: 3, total: '12.00'},
    tips: '0.25', gross: '12.10'}}};
}

export function dailyReport<T extends object>(source: T, details: unknown = reportDetails) {
 const body = dailyReportTotals(source);
 body.facts.salesUrl = 'https://unverified.example.test/sales';
 const report = JSON.stringify(details);
 return {body: {...body, report: digest(report)}, detached: {report}};
}

export function invoiceLogo(width = 447, height = 71, size = 98304, signature = 137) {
 const png = Buffer.alloc(size);
 png.write('89504e470d0a1a0a0000000d49484452', 'hex');
 png[0] = signature;
 png.writeUInt32BE(width, 16);
 png.writeUInt32BE(height, 20);
 return {proof: digest(png), logo: png.toString('base64')};
}
