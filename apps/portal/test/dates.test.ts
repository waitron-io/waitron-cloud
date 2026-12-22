import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {formatDate, formatDateTime} from '../src/dates.ts';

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

test('a named time zone sets the day and the hour, and midnight is 00', () => {
 assert.equal(formatDateTime('2026-12-31T23:00:00.000Z', 'en', 'Europe/Madrid'), '1 Jan 2027 00:00');
 assert.equal(formatDateTime('2026-12-31T23:00:00.000Z', 'es', 'UTC'), '31 dic 2026 23:00');
});

test('no other portal file formats a date by hand', async () => {
 const source = new URL('../src/', import.meta.url), byHand: string[] = [];
 for (const name of await readdir(source)) {
  if (name === 'dates.ts' || !name.endsWith('.ts')) continue;
  if (/DateTimeFormat|toLocale(?:Date|Time)?String/.test(await readFile(new URL(name, source), 'utf8'))) byHand.push(name);
 }
 assert.deepEqual(byHand, []);
});
