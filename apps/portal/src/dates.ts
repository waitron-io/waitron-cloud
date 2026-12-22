import type {Locale} from './locale.ts';

/** "22 Dec 2026" or «22 dic 2026», in the browser's time zone unless one is named. */
export function formatDate(value: string | Date, locale: Locale, timeZone?: string): string {
 return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-ES', {day: 'numeric', month: 'short', year: 'numeric', timeZone})
  .formatToParts(new Date(value))
  // Intl shortens September to four letters in both languages, and every other month to three.
  .map(part => part.type === 'month' ? part.value.slice(0, 3) : part.value).join('');
}

export function formatDateTime(value: string | Date, locale: Locale, timeZone?: string): string {
 const time = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone}).format(new Date(value));
 return `${formatDate(value, locale, timeZone)} ${time}`;
}
