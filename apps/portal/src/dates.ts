import type {Locale} from './locale.ts';

const built = new Map<string, {date: Intl.DateTimeFormat; time: Intl.DateTimeFormat}>();
function formatters(locale: Locale, timeZone?: string) {
 const key = `${locale} ${timeZone}`;
 let pair = built.get(key);
 if (!pair) built.set(key, pair = {
  date: new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-ES', {day: 'numeric', month: 'short', year: 'numeric', timeZone}),
  time: new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone}),
 });
 return pair;
}

/** "22 Dec 2026" or «22 dic 2026», in the browser's time zone unless one is named. */
export function formatDate(value: string | Date, locale: Locale, timeZone?: string): string {
 // Intl shortens September to four letters in both languages, and every other month to three.
 return formatters(locale, timeZone).date.format(new Date(value)).replace(/(sep)t/i, '$1');
}

export function formatDateTime(value: string | Date, locale: Locale, timeZone?: string): string {
 return `${formatDate(value, locale, timeZone)} ${formatters(locale, timeZone).time.format(new Date(value))}`;
}

export function formatSentenceDate(value: string | Date, locale: Locale): string {
 const year = formatDate(new Date(), locale).slice(-4);
 return formatDate(value, locale).replace(` ${year}`, '').replaceAll(' ', '\u00a0');
}

export function formatSentenceMinute(value: string | Date, locale: Locale): string {
 return formatSentenceDate(value, locale) + '\u00a0' + formatters(locale).time.format(new Date(value));
}

export function formatCaptureTimes(times: string[], locale: Locale): string[] {
 const minutes = times.map(time => formatDateTime(time, locale));
 const seen = new Set<string>(), repeated = new Set<string>();
 for (const minute of minutes) {
  if (seen.has(minute)) repeated.add(minute);
  seen.add(minute);
 }
 return minutes.map((minute, index) => repeated.has(minute)
  ? minute + ':' + String(new Date(times[index]!).getSeconds()).padStart(2, '0')
  : minute);
}
