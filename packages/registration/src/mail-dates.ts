import {mailDay} from './mail-day.ts';

const timeZone = 'Europe/Madrid';

export function mailDateTime(value: string | Date, locale: 'en' | 'es'): string {
  const time = new Intl.DateTimeFormat('en-GB', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone}).format(new Date(value));
  const day = mailDay(value, locale, timeZone);
  return locale === 'es' ? `${day} a las ${time} (hora de Europa central)` : `${day} at ${time} (Central European Time)`;
}
