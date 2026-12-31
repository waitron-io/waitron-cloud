import type {Page} from 'playwright';
import type {Copy} from '../src/locale.ts';

export async function openNavigation(page: Page, c: Copy) {
  if (await page.evaluate(() => matchMedia('(width <= 48rem)').matches)) {
    await page.getByRole('button', {name: c.menu, exact: true}).click();
  }
}

/** Goes to the sign-in settings by the menu, which only somebody signed in has. */
export async function openAccountSettings(page: Page, c: Copy) {
  await openAccountMenu(page);
  await page.getByRole('link', {name: c.accountSettings, exact: true}).click();
  await page.getByRole('heading', {name: c.accountSecurity, exact: true}).waitFor();
}

export async function openAccountMenu(page: Page) {
  await page.locator('header button[popovertarget="account-menu"]').click();
}

export async function openBusiness(page: Page, c: Copy) {
  await openNavigation(page, c);
  await page.locator('#account-nav a[href="/account/business"]').click();
}

export async function closeAccountSettings(page: Page, c: Copy) {
  await page.locator('.account-settings').getByRole('button', {name: c.close, exact: true}).click();
}
