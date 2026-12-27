import {collectionReadyEmail, dailyReportEmail, invoiceEmail, invoicePrivacyNotice, renderEmail} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import type {RelayCollectionReady, RelayDailyReport, RelayInvoice} from './relay-payload.ts';

export function relayDailyReport(body: RelayDailyReport, salesUrl: string) {
 const sender = body.displayName.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
 return dailyReportEmail(WAITRON_DEFAULTS, {...body.facts, sender, locale: body.locale, salesUrl});
}

export function relayInvoice(body: RelayInvoice, orderUrl?: string, logo?: {width: number; height: number}) {
 const {invoiceNumber, invoiceType, total, duplicate, privacy, cancellation} = body.facts;
 const locale = body.locale.startsWith('en') ? 'en-GB' : body.locale === 'es' ? 'es-ES' : body.locale;
 const notice = privacy && invoiceType !== 'F2' && invoiceType !== 'R5'
  ? invoicePrivacyNotice(locale, privacy.issuerName ?? body.displayName, privacy) : undefined;
 return invoiceEmail(WAITRON_DEFAULTS, {
  sender: body.displayName, language: body.locale, locale, invoiceNumber, invoiceType, total, duplicate,
  ...(logo && {logo}), ...(orderUrl && {orderUrl}), ...(notice && {notice}), ...(cancellation && {cancellation}),
 });
}

export function relayCollectionReady(body: RelayCollectionReady) {
 const {subject, text, mail} = collectionReadyEmail(body.locale, 'es', body.facts.orderNumber, body.displayName);
 const {html} = renderEmail(WAITRON_DEFAULTS, {...mail, language: body.locale});
 return {subject, html, text};
}
