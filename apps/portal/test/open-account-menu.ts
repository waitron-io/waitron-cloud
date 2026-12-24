import type {Page} from 'playwright';
import type {Copy} from '../src/locale.ts';

export async function openNavigation(page: Page, c: Copy) {
  if (await page.evaluate(() => matchMedia('(width <= 48rem)').matches)) {
    await page.getByRole('button', {name: c.menu, exact: true}).click();
  }
}

export async function openAccountMenu(page: Page) {
  await page.locator('header button[popovertarget="account-menu"]').click();
}
