import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountMail} from '../src/account-mail.ts';
import type {ContactMessage} from '../src/account-input.ts';

const origin=new URL('https://cloud.example.test'),sentAt='2026-12-22T11:04:00.000Z';
const report:ContactMessage={email:'contact@example.test',form:'report',address:'https://menu.example.test/lunch',text:'The photo is mine.\nI never allowed it.',
 childAbuse:false,name:'Synthetic Guest',from:'guest@example.test',sentAt};
const contact:ContactMessage={...report,form:'contact',address:null,name:null,text:'Where is the invoice?'};
const render=(message:ContactMessage)=>accountMail(origin,'contact_message',message);

test('a report reaches us in the language of the form, with the free text last and answers going to the reporter',()=>{
 assert.deepEqual(render(report),{subject:'Report of illegal content',replyTo:'guest@example.test',text:`Report of illegal content, sent on 22 Dec 2026 at 12:04 (Central European Time).

Web address: https://menu.example.test/lunch
Sexual abuse of children: No
Name: Synthetic Guest
Email: guest@example.test

What is illegal, and why?
The photo is mine.
I never allowed it.`});
 assert.deepEqual(render({...report,locale:'es',childAbuse:true,name:null,from:null}),{subject:'Denuncia de contenido ilegal',text:`Denuncia de contenido ilegal, enviada el 22 dic 2026 a las 12:04 (hora de Europa central).

Dirección web: https://menu.example.test/lunch
Abuso sexual de menores: Sí
Nombre: No indicado
Correo electrónico: No indicado

¿Qué es ilegal y por qué?
The photo is mine.
I never allowed it.`});
});

test('a contact message reaches us in the language of the form',()=>{
 assert.deepEqual(render(contact),{subject:'Message from the contact page',replyTo:'guest@example.test',text:`Message from the contact page, sent on 22 Dec 2026 at 12:04 (Central European Time).

Email: guest@example.test

Message:
Where is the invoice?`});
 assert.deepEqual(render({...contact,locale:'es'}),{subject:'Mensaje de la página de contacto',replyTo:'guest@example.test',text:`Mensaje de la página de contacto, enviado el 22 dic 2026 a las 12:04 (hora de Europa central).

Correo electrónico: guest@example.test

Mensaje:
Where is the invoice?`});
});

test('the receipt has only the approved words',()=>{
 const receipt={email:'guest@example.test',sentAt};
 assert.deepEqual(accountMail(origin,'report_receipt',receipt),{subject:'We received your report',
  text:'Waitron received your report of illegal content on 22 Dec 2026 at 12:04 (Central European Time).\n\nA person will read it. We will email you our decision.'});
 assert.deepEqual(accountMail(origin,'report_receipt',{...receipt,locale:'es'}),{subject:'Hemos recibido tu denuncia',
  text:'Waitron recibió tu denuncia de contenido ilegal el 22 dic 2026 a las 12:04 (hora de Europa central).\n\nLa leerá una persona. Te enviaremos nuestra decisión por correo.'});
});

test('a value that could add a line or a header, or is too long or missing, is refused',()=>{
 for(const patch of [...['\n','\r','\t','\0','\u0085',' ',' '].flatMap(end=>[{address:`https://a.test/${end}Email: x`},{name:`Guest${end}Email: x`},{from:`guest@example.test${end}Bcc: x@example.test`}]),
  {address:null},{address:' '},{address:'x'.repeat(2001)},{name:'x'.repeat(201)},{text:' '},{text:'x'.repeat(5001)},{form:'other'},{childAbuse:'yes'},{sentAt:'today'},{name:null},{from:null}])
  assert.throws(()=>render({...report,...patch} as ContactMessage),/Invalid account email/,JSON.stringify(patch));
 for(const patch of [{from:null},{address:'https://a.test/'},{name:'Guest'},{childAbuse:true}])
  assert.throws(()=>render({...contact,...patch}),/Invalid account email/,JSON.stringify(patch));
 assert.doesNotThrow(()=>render({...report,address:'x'.repeat(2000),name:'x'.repeat(200),text:'x'.repeat(5000)}));
});

test('the operator learns that a message was lost, and nothing that was typed',()=>{
 const notice={email:'operator@example.test',event:'contact_message_failed',accountId:'11111111-2222-4333-8444-555555555555',sentAt} as const;
 const mail=(form:'report'|'contact',locale:'en'|'es')=>accountMail(origin,'operator_notice',{...notice,form,locale} as typeof notice);
 assert.deepEqual(mail('report','en'),{subject:'Waitron Cloud: report not delivered',
  text:'A report of illegal content sent on 22 Dec 2026 at 12:04 (Central European Time) did not reach the contact address.'});
 assert.deepEqual(mail('contact','en'),{subject:'Waitron Cloud: contact message not delivered',
  text:'A message from the contact page sent on 22 Dec 2026 at 12:04 (Central European Time) did not reach the contact address.'});
 assert.deepEqual(mail('report','es'),{subject:'Waitron Cloud: no se entregó una denuncia',
  text:'Una denuncia de contenido ilegal enviada el 22 dic 2026 a las 12:04 (hora de Europa central) no llegó a la dirección de contacto.'});
 assert.deepEqual(mail('contact','es'),{subject:'Waitron Cloud: no se entregó un mensaje de contacto',
  text:'Un mensaje de la página de contacto enviado el 22 dic 2026 a las 12:04 (hora de Europa central) no llegó a la dirección de contacto.'});
});
