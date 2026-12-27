import type {Page} from 'playwright';
import type {SetupRecord} from '../src/links.ts';

const key = 'cloud.setupPairing';
/** Leaves the tab as the pages of a waiting box do, from a file of the same origin, which runs nothing. */
export async function writeRecord(page: Page, origin: string, record: SetupRecord | undefined) {
  await page.goto(origin + '/app.css');
  await page.evaluate(([key, value]) => { if (value) sessionStorage.setItem(key!, value); else sessionStorage.removeItem(key!); }, [key, record && JSON.stringify(record)]);
}
export const readRecord = (page: Page): Promise<SetupRecord | null> => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? 'null'), key);
export const changeRecord = (page: Page, change: Partial<SetupRecord>) =>
  page.evaluate(([key, change]) => sessionStorage.setItem(key, JSON.stringify({...JSON.parse(sessionStorage.getItem(key)!), ...change})), [key, change] as const);
/** Every other place that could hold something: the address, the history, the rest of the tab and the lasting storage. */
export const outsideRecord = (page: Page) => page.evaluate(key => [location.href, JSON.stringify(history.state),
  ...Object.entries(sessionStorage).filter(([name]) => name !== key).flat(), ...Object.entries(localStorage).flat()].join(' '), key);
