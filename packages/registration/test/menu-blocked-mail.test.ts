import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountMail} from '../src/account-mail.ts';
import type {MenuBlockedNotice} from '../src/account-input.ts';

const id=(n:number)=>`${String(n).repeat(8)}-2222-4333-8444-555555555555`;
const law:MenuBlockedNotice={email:'owner@example.test',accountId:id(1),organisationId:id(2),venueId:id(3),blockId:id(4),venueName:'Synthetic Bar',
 ground:'law',rule:'the Synthetic Property Act, article 17',facts:'The photo of “Synthetic croquettes” is used without permission.',
 explanation:'Only the author can allow its use.',reportLed:true,authority:null,orderReference:null,orderDate:null,scope:null,challenge:null,blockedAt:'2026-12-22T11:04:00.000Z',contactEmail:'contact@example.test'};
const order:MenuBlockedNotice={...law,ground:'order',rule:null,facts:null,authority:'The Synthetic Authority',orderReference:'1/2026',orderDate:'2026-12-21',
 explanation:'The menu offers synthetic goods.',scope:'Spain',challenge:'Appeal to the synthetic court within one month.'};
const render=(message:MenuBlockedNotice)=>accountMail(new URL('https://cloud.example.test'),'menu_blocked',message);

test('an owner reads why the menu was blocked by law, in English and Spanish',()=>{
 assert.deepEqual(render(law),{subject:'Waitron blocked your guest menu',text:`Synthetic Bar

Waitron blocked your guest menu on 22 Dec 2026 at 12:04 (Central European Time).

What is blocked: all your online menus. Nothing else in Waitron is blocked.
Where: in every country.
How long: until Waitron lifts its block.

Facts: The photo of “Synthetic croquettes” is used without permission. Waitron received a report about this content.

A person decided this. No software was used to find the content or to decide.

Reason: illegal content, under the Synthetic Property Act, article 17. Only the author can allow its use.

How to challenge this: write to contact@example.test or go to court.

Open Remote access: https://cloud.example.test/account/remote-access#lang=en`});
 assert.deepEqual(render({...law,locale:'es',rule:'la Ley Sintética, artículo 17',facts:'La foto de «Croquetas sintéticas» se usa sin permiso',explanation:'Solo su autor puede autorizar su uso.'}),
  {subject:'Waitron ha bloqueado tu carta para clientes',text:`Synthetic Bar

Waitron bloqueó tu carta para clientes el 22 dic 2026 a las 12:04 (hora de Europa central).

Qué se ha bloqueado: todas tus cartas en internet. No se ha bloqueado nada más de Waitron.
Dónde: en todos los países.
Cuánto tiempo: hasta que Waitron retire su bloqueo.

Hechos: La foto de «Croquetas sintéticas» se usa sin permiso. Waitron recibió una denuncia sobre este contenido.

Lo ha decidido una persona. No se ha usado ningún programa para encontrar el contenido ni para decidir.

Motivo: contenido ilegal, según la Ley Sintética, artículo 17. Solo su autor puede autorizar su uso.

Cómo impugnarlo: escribe a contact@example.test o acude a los tribunales.

Abrir Acceso remoto: https://cloud.example.test/account/remote-access#lang=es`});
});

test("Waitron's terms name the section, and no report is said so",()=>{
 const terms={...law,ground:'terms' as const,rule:'4',explanation:'It forbids synthetic goods.',reportLed:false};
 const en=render(terms).text,es=render({...terms,locale:'es'}).text;
 assert.ok(en.includes('\nReason: against Waitron’s terms, section 4. It forbids synthetic goods.\n'));
 assert.ok(en.includes(' is used without permission. Waitron received no report about this content.\n'));
 assert.ok(es.includes('\nMotivo: contrario a las condiciones de Waitron, apartado 4. It forbids synthetic goods.\n'));
 assert.ok(es.includes(' is used without permission. Waitron no recibió ninguna denuncia sobre este contenido.\n'));
});

test("an official order gives only the authority's reasons and its own way to challenge",()=>{
 assert.deepEqual(render(order),{subject:'Waitron blocked your guest menu',text:`Synthetic Bar

Waitron blocked your guest menu on 22 Dec 2026 at 12:04 (Central European Time).

What is blocked: all your online menus. Nothing else in Waitron is blocked.
Where: in every country.
How long: until Waitron lifts its block.

Reason: an official order. The Synthetic Authority sent Waitron order 1/2026 on 21 Dec 2026. Its reason: “The menu offers synthetic goods”. The order applies in Spain. Waitron cannot limit a block to certain places.

How to challenge the order: Appeal to the synthetic court within one month.

Questions: contact@example.test

Open Remote access: https://cloud.example.test/account/remote-access#lang=en`});
 assert.deepEqual(render({...order,locale:'es',venueName:null,authority:'La Autoridad Sintética',explanation:'La carta ofrece productos sintéticos.',scope:'España',challenge:'Recurso ante el tribunal sintético'}),
  {subject:'Waitron ha bloqueado tu carta para clientes',text:`ID del local: ${law.venueId}

Waitron bloqueó tu carta para clientes el 22 dic 2026 a las 12:04 (hora de Europa central).

Qué se ha bloqueado: todas tus cartas en internet. No se ha bloqueado nada más de Waitron.
Dónde: en todos los países.
Cuánto tiempo: hasta que Waitron retire su bloqueo.

Motivo: una orden oficial. La Autoridad Sintética envió a Waitron la orden 1/2026 el 21 dic 2026. Su motivo: «La carta ofrece productos sintéticos». La orden se aplica en España. Waitron no puede limitar un bloqueo a determinados lugares.

Cómo impugnar la orden: Recurso ante el tribunal sintético.

Preguntas: contact@example.test

Abrir Acceso remoto: https://cloud.example.test/account/remote-access#lang=es`});
});

test('an order with no limit of place says nothing about places',()=>{
 for(const [locale,sentences] of [['en',' The order applies in Spain. Waitron cannot limit a block to certain places.'],
  ['es',' La orden se aplica en Spain. Waitron no puede limitar un bloqueo a determinados lugares.']] as const){
  const limited=render({...order,locale}).text;
  assert.ok(limited.includes(sentences));
  assert.equal(render({...order,locale,scope:null}).text,limited.replace(sentences,''));
 }
});

test('an incomplete or contradictory notice is refused',()=>{
 for(const patch of [{accountId:'x'},{blockId:undefined},{ground:'other'},{rule:' '},{facts:null},{explanation:7},{reportLed:'yes'},{scope:'Spain'},{challenge:'Appeal.'},{authority:'An authority'},{orderReference:'1/2026'},{orderDate:'2026-12-21'},
  {blockedAt:'yesterday'},{contactEmail:'nobody'},{venueName:7}])
  assert.throws(()=>render({...law,...patch} as MenuBlockedNotice),/Invalid account email/,JSON.stringify(patch));
 for(const patch of [{rule:'A law'},{facts:'Our own facts.'},{scope:' '},{scope:undefined},{challenge:' '},{authority:null},{orderReference:''},{orderDate:'2026-02-30'},{orderDate:null}])
  assert.throws(()=>render({...order,...patch} as MenuBlockedNotice),/Invalid account email/,JSON.stringify(patch));
});

test('the operator learns which venue missed its email, in English and Spanish',()=>{
 const notice={email:'operator@example.test',event:'menu_block_mail_failed',accountId:id(5),venueId:law.venueId} as const;
 const mail=(locale:'en'|'es')=>accountMail(new URL('https://cloud.example.test'),'operator_notice',{...notice,locale});
 assert.deepEqual(mail('en'),{subject:'Waitron Cloud: menu block email not delivered',
  text:`An owner of this venue did not get the email saying why Waitron blocked the menu.\nVenue ID: ${law.venueId}`});
 assert.deepEqual(mail('es'),{subject:'Waitron Cloud: no se entregó el correo sobre el bloqueo de una carta',
  text:`Un titular de este local no recibió el correo que explica por qué Waitron bloqueó la carta.\nID del local: ${law.venueId}`});
});
