import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mailDateTime, mailDay, mailDayTime} from '../src/mail-dates.ts';

// Day and time match Waitron’s formatAbsoluteTime; the installed packages do not export it.
for (const [value, en, es] of [
  ['2026-09-30T22:00:00.000Z', '1 Oct 2026 at 00:00 (Central European Time)', '1 oct 2026 a las 00:00 (hora de Europa central)'],
  ['2026-12-31T23:00:00.000Z', '1 Jan 2027 at 00:00 (Central European Time)', '1 ene 2027 a las 00:00 (hora de Europa central)'],
  ['2026-12-22T11:04:59.000Z', '22 Dec 2026 at 12:04 (Central European Time)', '22 dic 2026 a las 12:04 (hora de Europa central)'],
  ['2026-09-05T12:00:00.000Z', '5 Sep 2026 at 14:00 (Central European Time)', '5 sep 2026 a las 14:00 (hora de Europa central)'],
  ['2026-12-31T23:05:00.000Z', '1 Jan 2027 at 00:05 (Central European Time)', '1 ene 2027 a las 00:05 (hora de Europa central)'],
  ['2026-06-01T07:09:00.000Z', '1 Jun 2026 at 09:09 (Central European Time)', '1 jun 2026 a las 09:09 (hora de Europa central)'],
] as const) test(`emails write ${value} as a Madrid time in both languages`, () => {
  for (const input of [value, new Date(value)]) {
    assert.equal(mailDateTime(input, 'en'), en);
    assert.equal(mailDateTime(input, 'es'), es);
  }
});

const months = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
};
test('emails write every month in three letters', () => {
  for (const locale of ['en', 'es'] as const) months[locale].forEach((month, index) =>
    assert.equal(mailDay(new Date(Date.UTC(2026, index, 5)), locale, 'UTC'), `5 ${month} 2026`));
});

test('venue emails write the time in the zone or offset they are given', () => {
  const value = '2026-12-22T23:04:59.000Z';
  for (const [locale, zone, expected] of [
    ['en-US', 'Europe/Madrid', '23 Dec 2026 00:04'],
    ['es-MX', 'Europe/Madrid', '23 dic 2026 00:04'],
    ['es', '-04:00', '22 dic 2026 19:04'],
    ['ca-ES', '+05:30', '23 Dec 2026 04:34'],
  ] as const) assert.equal(mailDayTime(value, locale, zone), expected);
});
