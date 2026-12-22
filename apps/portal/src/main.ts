import { applyTokens } from '@waitron-io/ui-core/tokens';
import { PortalApp } from './app.ts';
import { PublicFormPage } from './public-form-page.ts';
applyTokens(document.body);
const root = document.querySelector<HTMLElement>('#portal')!;
if (location.pathname === '/report') new PublicFormPage(root, 'report');
else if (location.pathname === '/contact') new PublicFormPage(root, 'contact');
else new PortalApp(root);
