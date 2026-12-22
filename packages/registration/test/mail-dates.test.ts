import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mailDateTime} from '../src/mail-dates.ts';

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
