import {html, render} from 'lit';
import {applyTokens} from '@waitron-io/ui-core/tokens';
import '@waitron-io/ui-core/components/wt-button';
import '@waitron-io/ui-core/components/wt-input';
import {submitOnEnter} from '@waitron-io/ui-core/submit-on-enter';
import {cloudLogo} from './cloud-logo.ts';
const copy = {
  en:{language:'Language',signin:'Admin sign-in',passkey:'Sign in with passkey',secret:'Enrolment secret',create:'Create passkey',
    help:'For first access or a lost passkey, ask your console administrator for an enrolment secret. It expires after 10 minutes.',
    health:'Country readiness',detail:'This checks the country API and its database schema. The outside availability check is separate.',ready:'Ready',unavailable:'Unavailable',refresh:'Refresh',out:'Sign out',
    deploy:'Start deployment',country:'Country',chooseCountry:'Choose a country',releaseSha:'Release commit SHA',shaHelp:'Enter all 40 characters.',sent:'Request sent.',run:'View GitHub run',
    deployError:'Could not confirm the request. Check GitHub before trying again.',deployRefused:'Deployment request refused.',
    error:'Could not finish. Try again. For a new enrolment secret, contact your console administrator.',cancelled:'Passkey cancelled. Try again.',unsupported:'Passkeys need a current browser in a secure connection. Use another browser or ask your console administrator.',busy:'Working…'},
  es:{language:'Idioma',signin:'Acceso de administración',passkey:'Acceder con llave de acceso',secret:'Secreto de registro',create:'Crear llave de acceso',
    help:'Para el primer acceso o si pierdes tu llave, pide un secreto de registro a quien administre la consola. Caduca a los 10 minutos.',
    health:'Disponibilidad por país',detail:'Comprueba la API del país y el esquema de su base de datos. La comprobación externa es independiente.',ready:'Disponible',unavailable:'No disponible',refresh:'Actualizar',out:'Cerrar sesión',
    deploy:'Iniciar despliegue',country:'País',chooseCountry:'Elige un país',releaseSha:'SHA del commit de la versión',shaHelp:'Introduce los 40 caracteres.',sent:'Solicitud enviada.',run:'Ver ejecución en GitHub',
    deployError:'No se ha podido confirmar la solicitud. Comprueba GitHub antes de volver a intentarlo.',deployRefused:'Solicitud de despliegue rechazada.',
    error:'No se ha podido completar. Inténtalo de nuevo. Para obtener otro secreto de registro, contacta con quien administre la consola.',cancelled:'Llave de acceso cancelada. Inténtalo de nuevo.',unsupported:'Las llaves de acceso necesitan un navegador actualizado y una conexión segura. Usa otro navegador o contacta con quien administre la consola.',busy:'Un momento…'},
};
type Country = {countryCode:string;origin:string;status:'ready'|'unavailable'};
const root = document.querySelector<HTMLElement>('#portal')!;
let locale: 'en'|'es' = navigator.language.startsWith('es') ? 'es' : 'en';
let signedIn=false, busy=false, secret='', error: 'error'|'cancelled'|'unsupported'|'deployError'|'deployRefused'|undefined;
let deployEnabled = false;
let runUrl: string | undefined;
let countries: Country[]=[];
applyTokens(document.body);
const supported = typeof PublicKeyCredential !== 'undefined' && !!PublicKeyCredential.parseCreationOptionsFromJSON && !!PublicKeyCredential.parseRequestOptionsFromJSON && !!PublicKeyCredential.prototype.toJSON;
async function request(path:`/${string}`, body?:object) {
  const response = await fetch('/api/console'+path,{method:body ? 'POST':'GET',credentials:'same-origin',headers:body ? {'content-type':'application/json','x-csrf-token':document.cookie.split('; ').find(value => value.startsWith(location.protocol==='https:'?'__Host-cloud_csrf=':'cloud_csrf='))?.split('=')[1] ?? ''} : {},body:body ? JSON.stringify(body):undefined});
  if (!response.ok) {
    if (response.status===401) {signedIn=false;runUrl=undefined;}
    throw new Error('Request refused', {cause: response.status});
  }
  return response.status===204 ? undefined : response.json();
}
async function action(run:()=>Promise<void>, failure: 'error'|'deployError' = 'error') {
  if (busy) return; busy=true;error=undefined;draw();
  try {await run();} catch (cause) {
    const status = cause instanceof Error ? cause.cause : undefined;
    if (cause instanceof DOMException && cause.name==='NotAllowedError') error='cancelled';
    else if (failure==='deployError' && typeof status==='number' && status>=400 && status<500) error='deployRefused';
    else error=failure;
  }
  finally {
    busy=false;draw();
    if (failure !== 'deployError' || !signedIn) root.querySelector<HTMLElement>('h1')?.focus();
  }
}
async function health() {countries=await request('/countries');}
async function loadSession() {
  deployEnabled = (await request('/session')).deployEnabled === true;
  signedIn = true;
  await health();
}
function startDeployment(event: SubmitEvent) {
  event.preventDefault();
  if (busy) return;
  const data = new FormData(event.currentTarget as HTMLFormElement);
  runUrl = undefined;
  void action(async () => {
    const result = await request('/deploy', {country: data.get('country'), release_sha: data.get('release_sha')});
    runUrl = result.runUrl;
  }, 'deployError');
}
async function passkey(enrol:boolean) {
  if (!supported) {error='unsupported';draw();return;}
  await action(async () => {
    const issued = await request(enrol?'/enrol/options':'/signin/options',enrol ? {secret}:{});
    const credential = (enrol
      ? await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(issued.options)})
      : await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(issued.options)})) as PublicKeyCredential|null;
    if (!credential) throw new Error('No passkey');
    await request(enrol?'/enrol/verify':'/signin/verify',{ceremonyId:issued.ceremonyId,response:credential.toJSON(),...(enrol?{secret}:{})});
    secret='';await loadSession();
  });
}
function draw() {
  const c=copy[locale];document.documentElement.lang=locale;document.title=(signedIn?c.health:c.signin)+' · Waitron Cloud';
  const countryNames = new Intl.DisplayNames([locale], {type:'region'});
  const alert = error ? html`<p role="alert">${c[error]}</p>` : '';
  const deployAlert = signedIn && (error === 'deployError' || error === 'deployRefused');
  render(html`<header><a class="brand" href="/">${cloudLogo}</a><label class="language">${c.language}<select aria-label=${c.language} .value=${locale} @change=${(event:Event)=>{locale=(event.target as HTMLSelectElement).value as 'en'|'es';draw();}}><option value="en">English</option><option value="es">Español</option></select></label></header>
    <main aria-busy=${String(busy)}><h1 tabindex="-1">${signedIn?c.health:c.signin}</h1>
    ${deployAlert ? '' : alert}
    ${signedIn ? html`<p class="help">${c.detail}</p><ul class="console-countries">${countries.map(country=>html`<li><strong>${countryNames.of(country.countryCode)}</strong><p>${country.status==='ready'?c.ready:c.unavailable}</p><a href=${country.origin}>${country.origin}</a></li>`)}</ul>
      <wt-button ?disabled=${busy} @click=${()=>action(health)}>${c.refresh}</wt-button>
      <button class="text-button" ?disabled=${busy} @click=${()=>action(async()=>{await request('/signout',{});signedIn=false;countries=[];runUrl=undefined;})}>${c.out}</button>
      ${deployEnabled ? html`<form id="console-deploy" class="business-choice" aria-label=${c.deploy} method="post" action="/api/console/deploy" @submit=${startDeployment}>
        <label for="deploy-country">${c.country}</label>
        <select id="deploy-country" name="country" required>
          <option value="">${c.chooseCountry}</option>
          ${countries.map(country=>html`<option value=${country.countryCode.toLowerCase()}>${countryNames.of(country.countryCode)}</option>`)}
        </select>
        <label for="release-sha">${c.releaseSha}</label>
        <input id="release-sha" name="release_sha" required pattern="[a-f0-9]{40}" aria-describedby="release-sha-help"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <p class="help" id="release-sha-help">${c.shaHelp}</p>
        <button type="submit" aria-disabled=${String(busy)}>${c.deploy}</button>
        ${deployAlert ? alert : ''}
      </form>` : ''}`
      : html`<wt-button ?disabled=${busy||!supported} @click=${()=>passkey(false)}>${c.passkey}</wt-button>
        ${!supported ? html`<p role="status">${c.unsupported}</p>`:''}
        <p class="help" id="enrol-help">${c.help}</p><wt-input .label=${c.secret} type="password" autocomplete="off" .disabled=${busy} .value=${secret} @wt-change=${(event:CustomEvent<{value:string}>)=>{secret=event.detail.value;}} @keydown=${(event:KeyboardEvent)=>submitOnEnter(event,root.querySelector("#enrol"))}></wt-input>
        <wt-button id="enrol" ?disabled=${busy||!supported} @click=${()=>passkey(true)}>${c.create}</wt-button>`}
    <p role="status">${busy ? c.busy : runUrl ? html`${c.sent} <a href=${runUrl}>${c.run}</a>` : ''}</p></main>`,root);
}
draw();
void loadSession().then(draw).catch(()=>undefined);
