function format(value: string | Date, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale.startsWith('es') ? 'es-ES' : 'en-GB', options).format(new Date(value))
    // Intl shortens September to four letters in both languages, and every other month to three.
    .replace(/(sep)t/i, '$1');
}

/** "22 Dec 2026" or «22 dic 2026», the short date Waitron writes. */
export function mailDay(value: string | Date, locale: string, timeZone: string): string {
  return format(value, locale, {day: 'numeric', month: 'short', year: 'numeric', timeZone});
}

/** "Dec 2026" for a calendar month such as "2026-12", and otherwise the calendar day. */
export function mailPeriod(period: string, locale: string): string {
  return /^\d{4}-\d{2}$/.test(period) ? format(period, locale, {month: 'short', year: 'numeric', timeZone: 'UTC'}) : mailDay(period, locale, 'UTC');
}

function mailTime(value: string | Date, locale: string, timeZone: string): string {
  return format(value, locale, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone});
}

/** "22 Dec 2026 12:04", for venue emails. The zone can be a name or an offset such as "+02:00". */
export function mailDayTime(value: string | Date, locale: string, timeZone: string): string {
  return `${mailDay(value, locale, timeZone)} ${mailTime(value, locale, timeZone)}`;
}

/** "24 Dec 2026 at 10:45 CET" or «24 dic 2026 10:45 CET», in Madrid. */
export function mailZonedTime(value: string, locale: 'en' | 'es'): string {
  const timeZone = 'Europe/Madrid';
  const zone = new Intl.DateTimeFormat('en-GB', {timeZone, timeZoneName: 'short'}).formatToParts(new Date(value)).find(part => part.type === 'timeZoneName')!.value;
  return `${mailDay(value, locale, timeZone)} ${locale === 'es' ? '' : 'at '}${mailTime(value, locale, timeZone)} ${zone}`;
}

export function mailDateTime(value: string | Date, locale: 'en' | 'es'): string {
  const timeZone = 'Europe/Madrid';
  const day = mailDay(value, locale, timeZone), time = mailTime(value, locale, timeZone);
  return locale === 'es' ? `${day} a las ${time} (hora de Europa central)` : `${day} at ${time} (Central European Time)`;
}
