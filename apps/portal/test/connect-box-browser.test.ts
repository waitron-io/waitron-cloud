import {test} from 'node:test';
import assert from 'node:assert/strict';
import {translations} from '../src/locale.ts';
import {heading} from './connect-password-fixture.ts';
import {readRecord} from './setup-record-fixture.ts';
import {setup} from './setup-request-fixture.ts';

test("the box's link pressed again keeps the end, the address and the language picked meanwhile, and another box's link replaces them", async t => {
  const {f, open, start} = await setup(t), {page} = await open(), {en, es} = translations;
  const first = (await start()).authorizationUrl, sent = (box: string, email: string, lang: string) => '#' + new URLSearchParams({box, email, lang});
  await page.goto(first + sent('box-cfac', 'ana@example.test', 'es'));
  await heading(page, es.pairSetupSignIn);
  await page.getByRole('combobox', {name: es.language}).selectOption('en');
  await heading(page, en.pairSetupSignIn);
  const {expiresAt} = (await readRecord(page))!;
  await page.goto(first + sent('box-0000', 'eva@example.test', 'es'));
  await heading(page, en.pairSetupSignIn);
  const kept = (await readRecord(page))!;
  assert.deepEqual([kept.expiresAt, kept.box, kept.email, kept.locale], [expiresAt, 'box-cfac', 'ana@example.test', undefined]);
  assert.equal(page.url(), f.origin + '/login');
  await page.getByRole('link', {name: en.forgot, exact: true}).click();
  await heading(page, en.forgot);
  assert.equal(await page.locator('input[name=email]').inputValue(), 'ana@example.test');
  await page.goto((await start()).authorizationUrl + sent('box-1111', 'eva@example.test', 'es'));
  await heading(page, es.pairSetupSignIn);
  const next = (await readRecord(page))!;
  assert.deepEqual([next.expiresAt > expiresAt, next.box, next.email, next.locale], [true, 'box-1111', 'eva@example.test', 'es']);
});
