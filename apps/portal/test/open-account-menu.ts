import type {Page} from 'playwright';
import type {Copy} from '../src/locale.ts';

export async function openNavigation(page: Page, c: Copy) {
  if (await page.evaluate(() => matchMedia('(width <= 48rem)').matches)) {
    await page.getByRole('button', {name: c.menu, exact: true}).click();
  }
}

/** Goes to the sign-in settings by the menu, which only somebody signed in has. */
export async function openAccountSettings(page: Page, c: Copy) {
  await openNavigation(page, c);
  await page.getByRole('navigation', {name: c.accountNav, exact: true}).getByRole('link', {name: c.accountLink, exact: true}).click();
  await page.getByRole('heading', {name: c.accountSecurity, exact: true}).waitFor();
}

export async function openAccountMenu(page: Page) {
  await page.locator('header button[popovertarget="account-menu"]').click();
}
