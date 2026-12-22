/** "22 Dec 2026" or «22 dic 2026», the short date Waitron writes. */
export function mailDay(value: string | Date, locale: 'en' | 'es', timeZone: string): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-ES', {day: 'numeric', month: 'short', year: 'numeric', timeZone})
    .formatToParts(new Date(value))
    // Intl shortens September to four letters in both languages, and every other month to three.
    .map(part => part.type === 'month' ? part.value.slice(0, 3) : part.value).join('');
}
