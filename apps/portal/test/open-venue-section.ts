import type {Page} from 'playwright';

export async function openVenueSection(page:Page, section:string){
  await page.locator('main wt-card > wt-disclosure').getByRole('button').click();
  await page.locator('main a[href$="/'+section+'"]').click();
}
