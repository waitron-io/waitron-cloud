import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {formatDate, formatDateTime, formatCaptureTimes} from '../src/dates.ts';

for (const [locale, expected] of [
 ['en', '10 Nov 2026 09:05'],
 ['es', '10 nov 2026 09:05'],
] as const) test(`${locale}: dates use the short month and keep the local time to the minute`, () => {
 const instant = new Date(2026, 10, 10, 9, 5, 59).toISOString();
 assert.equal(formatDateTime(instant, locale), expected);
 assert.equal(formatDate(instant, locale), expected.slice(0, -6));
});

test('September has three letters in both languages', () => {
 assert.equal(formatDate('2026-09-05', 'en', 'UTC'), '5 Sep 2026');
 assert.equal(formatDate('2026-09-05', 'es', 'UTC'), '5 sep 2026');
});

// Expected text is what Waitron’s formatAbsoluteTime returns; the installed packages do not export it.
for (const [instant, en, es] of [
 ['2026-09-05T12:00:00Z', '5 Sep 2026 14:00', '5 sep 2026 14:00'],
 ['2026-06-01T07:09:00Z', '1 Jun 2026 09:09', '1 jun 2026 09:09'],
 ['2026-09-30T22:00:00Z', '1 Oct 2026 00:00', '1 oct 2026 00:00'],
 ['2026-12-31T23:00:00Z', '1 Jan 2027 00:00', '1 ene 2027 00:00'],
 ['2026-12-22T11:04:59Z', '22 Dec 2026 12:04', '22 dic 2026 12:04'],
] as const) test(`${instant} reads as it does in Waitron`, () => {
 assert.equal(formatDateTime(instant, 'en', 'Europe/Madrid'), en);
 assert.equal(formatDateTime(instant, 'es', 'Europe/Madrid'), es);
});

test('a named time zone sets the day and the hour, and midnight is 00', () => {
 assert.equal(formatDateTime('2026-12-31T23:00:00.000Z', 'en', 'Europe/Madrid'), '1 Jan 2027 00:00');
 assert.equal(formatDateTime('2026-12-31T23:00:00.000Z', 'es', 'UTC'), '31 dic 2026 23:00');
});

test('a redraw reuses the formatters it already built', t => {
 formatDateTime('2026-12-22T11:04:59Z', 'en', 'Europe/Paris');
 const Format = Intl.DateTimeFormat;
 let built = 0;
 t.mock.method(Intl, 'DateTimeFormat', function (...args: ConstructorParameters<typeof Format>) { built++; return new Format(...args); });
 assert.equal(formatDateTime('2026-09-05T12:00:00Z', 'en', 'Europe/Paris'), '5 Sep 2026 14:00');
 assert.equal(built, 0);
 assert.equal(formatDateTime('2026-09-05T12:00:00Z', 'es', 'Europe/London'), '5 sep 2026 13:00');
 assert.ok(built > 0, 'another language or time zone builds its own');
});

test('no other portal file formats a date by hand', async () => {
 const byHand: string[] = [];
 for (const name of await readdir(new URL('../src/', import.meta.url))) {
  if (name === 'dates.ts' || !name.endsWith('.ts')) continue;
  if (/DateTimeFormat|toLocale(?:Date|Time)?String/.test(await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8'))) byHand.push(name);
 }
 assert.deepEqual(byHand, []);
});

test('only backup times sharing a displayed minute include seconds', () => {
 const times = [5, 37, 61].map(seconds => new Date(2026, 10, 10, 9, 5, seconds).toISOString());
 assert.deepEqual(formatCaptureTimes(times, 'en'), ['10 Nov 2026 09:05:05', '10 Nov 2026 09:05:37', '10 Nov 2026 09:06']);
 assert.deepEqual(formatCaptureTimes(times.slice(1), 'es'), ['10 nov 2026 09:05', '10 nov 2026 09:06']);
});
