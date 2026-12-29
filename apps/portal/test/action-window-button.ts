import type {Page} from 'playwright';
/** A button of the window that asks before an action, not the page's button of the same name. */
export const windowButton=(page:Page,name:string)=>page.locator('.action-window').getByRole('button',{name,exact:true});
