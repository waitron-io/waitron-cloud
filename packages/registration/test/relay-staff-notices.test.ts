import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {paidRelayMessage, relayBody, RelayMessageError, type RelayBody} from '../src/relay-payload.ts';
import {securityChanges} from '../src/relay-staff-notices.ts';
import {relayTemplate} from '../src/relay-smtp.ts';
import {dailyReportTotals, invoice, invoiceLogo} from './fixtures/paid-relay.ts';

const at = '2026-01-02T00:15:00.000Z';
const common = {
  version: 2,
  messageId: randomUUID(),
  grantId: randomUUID(),
  grantRevision: 1,
  recipient: 'old@example.test',
  displayName: 'Cafe Norte',
  timeZone: 'America/New_York',
  expiresAt: '2026-01-02T01:15:00.000Z',
};
const warning = {class: 'email_changed', facts: {editorName: 'Ana', at}};
const security = {class: 'security_change', facts: {change: 'passkey_removed', at}};
const role = {class: 'role_membership_changed', facts: {change: 'added', editorName: 'Ana', at}};
const managerPin = {class: 'security_change', facts: {change: 'pin_changed_by_manager', editorName: 'Ana <admin>', at}};
const inviteCode = {version: 1, class: 'invitation', code: '014529'};
const resetCode = {version: 1, class: 'password_reset', code: '014529'};
const signIn = {...resetCode, purpose: 'sign_in', dashboardOrigin: 'https://staff.example.test'};
for (const [locale, subject, warningText] of [
  ['en-GB', 'Your Waitron login code', 'somebody else used your password'],
  ['es-ES', 'Tu código para iniciar sesión en Waitron', 'otra persona ha usado tu contraseña'],
  ['ca-ES', 'El teu codi per iniciar sessió a Waitron', 'algú altre ha fet servir la teva contrasenya'],
  ['ca-ES-valencia', 'El teu codi per a iniciar sessió a Waitron', 'algú altre ha usat la teua contrasenya'],
  ['gl-ES', 'O teu código para iniciar sesión en Waitron', 'outra persoa usou o teu contrasinal'],
] as const) {
  test(`a free login code names only the assigned outside Dashboard in ${locale}`, () => {
    const body = relayBody(JSON.stringify({...common, locale, ...signIn, greetingName: 'Ana'}), true);
    assert.equal(paidRelayMessage(body), false);
    const managementOrigin = 'https://manage.example.test';
    const mail = relayTemplate({...body, managementOrigin, linkOrigin: signIn.dashboardOrigin});
    assert.equal(mail.subject, subject);
    assert.ok(mail.html && mail.html.includes('href="https://staff.example.test"'));
    for (const part of [mail.text, mail.html]) {
      assert.ok(part.includes('Ana') && part.includes('014529'));
      assert.ok(part.includes(signIn.dashboardOrigin) && !part.includes(managementOrigin));
      assert.ok(part.includes(warningText));
      assert.match(part, /2026 20:15 GMT-5/);
    }
    for (const linkOrigin of [undefined, 'https://other.example.test']) {
      assert.throws(() => relayTemplate({...body, managementOrigin, linkOrigin}), /relay_unavailable/);
    }
  });
}

const pinCode = {...resetCode, purpose: 'pin_recovery'};
const groupedPassword = 'K7MQ-4XPD-9RTW';

test('a grouped temporary password survives both reset emails without six-digit instructions', () => {
  const managementOrigin = 'https://manage.example.test';
  for (const locale of ['en-GB', 'es-ES']) {
    for (const dashboardOrigin of [undefined, managementOrigin]) {
      const body = relayBody(JSON.stringify({...common, locale, ...resetCode, code: groupedPassword, dashboardOrigin}), true);
      const mail = relayTemplate({...body, managementOrigin});
      assert.ok(mail.text.includes(groupedPassword));
      assert.doesNotMatch(mail.text, /six digits|seis dígitos/);
      if (dashboardOrigin) {
        assert.ok(mail.html?.includes(groupedPassword) && mail.html.includes(managementOrigin));
      } else {
        assert.doesNotMatch(mail.text, /https:/);
        assert.match(mail.text, /2026 20:15 \(GMT-5\)\n$/);
      }
    }
  }
});


for (const [locale, subject, label, expiry] of [
  ['en-GB', 'Reset your Waitron password', 'Temporary password', 'Expires: 1 Jan 2026 20:15 (GMT-5)'],
  ['es-ES', 'Restablece tu contraseña de Waitron', 'Contraseña temporal', 'Caduca: 1 ene 2026 20:15 (GMT-5)'],
] as const) {
  test(`Cloud renders the free password reset without a link in ${locale}`, () => {
    const body = relayBody(JSON.stringify({...common, locale, displayName: 'Bea', ...resetCode}), true);
    assert.equal(paidRelayMessage(body), false);
    assert.deepEqual(relayTemplate({...body, managementOrigin: 'https://manage.example.test'}),
      {subject, text: `Bea\n\n${subject}\n${label}: 014529\n${expiry}\n`});
  });
}

for (const [locale, subject, greeting, label, expiry, instruction] of [
  ['en-GB', 'Reset your Waitron PIN', 'Hello Bea', 'PIN recovery code', 'Expires: 1 Jan',
    "Use these six digits in 'Forgot PIN?' on your till."],
  ['es-ES', 'Restablece tu PIN de Waitron', 'Hola, Bea', 'Código de recuperación del PIN', 'Caduca: 1 ene',
    'Usa estos seis dígitos en «¿Has olvidado el PIN?» en tu caja.'],
  ['ca-ES', 'Restableix el teu PIN de Waitron', 'Hola, Bea', 'Codi de recuperació del PIN', 'Caduca: 1 de gen.',
    'Fes servir aquests sis dígits a «Has oblidat el PIN?» a la caixa.'],
  ['ca-ES-valencia', 'Restablix el teu PIN de Waitron', 'Hola, Bea', 'Codi de recuperació del PIN', 'Caduca: 1 de gen.',
    'Fes servir estos sis dígits a «Has oblidat el PIN?» a la caixa.'],
  ['gl-ES', 'Restablece o teu PIN de Waitron', 'Ola, Bea', 'Código de recuperación do PIN', 'Caduca: 1 xan.',
    'Usa estes seis díxitos en «Esqueciches o PIN?» no punto de venda.'],
] as const) {
  test(`free PIN recovery gives till instructions without a Dashboard link in ${locale}`, () => {
    const body = relayBody(JSON.stringify({...common, locale, displayName: 'Bea', ...pinCode}), true);
    assert.equal(paidRelayMessage(body), false);
    const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(mail.subject, subject);
    assert.equal(mail.text, `${greeting}\n${label}: 014529\n${expiry} 2026 20:15 GMT-5\n\n${instruction}`);
    assert.ok(mail.html && mail.html.includes(`lang="${locale}"`));
    assert.ok(mail.html.includes('014529') && mail.html.includes('20:15 GMT-5'));
    assert.doesNotMatch(mail.html, /href=|manage\.example\.test/);
  });
}

for (const [locale, subject, sentence] of [
  ['en-GB', 'Your Waitron PIN was changed', 'Ana <admin> has changed your PIN at Cafe Norte on 1 Jan 2026 19:15 GMT-5.'],
  ['es-ES', 'Se cambió tu PIN de Waitron', 'Ana <admin> ha cambiado tu PIN en Cafe Norte el 1 ene 2026 19:15 GMT-5.'],
] as const) {
  test(`Cloud names the manager in the free PIN change notice in ${locale}`, () => {
    const body = relayBody(JSON.stringify({...common, locale, ...managerPin}), true);
    assert.equal(paidRelayMessage(body), false);
    const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(rendered.subject, subject);
    assert.equal(rendered.text.trimEnd(), sentence);
    assert.ok(rendered.html?.includes(sentence.replace('<admin>', '&lt;admin&gt;')));
    assert.doesNotMatch(rendered.html!, /<admin>/);
  });
}

test('account codes and the manager notice refuse additional content and misshapen fields', () => {
  const extraFields = {
    actionUrl: 'https://extra.example.test',
    subject: 'Custom subject',
    body: 'Custom body',
    attachment: {filename: 'extra.pdf'},
    typedRetry: true,
  };
  const invalid = [
    ...[inviteCode, resetCode, signIn, pinCode, managerPin].flatMap(payload =>
      Object.entries(extraFields).map(([field, value]) => ({...payload, [field]: value}))),
    ...[inviteCode, resetCode, signIn, pinCode].flatMap(payload =>
      [undefined, 14529, '14529', '0145290', '０１４５２９', '014529\n'].map(code => ({...payload, code}))),
    ...[['owner'], ['toString'], ['staff', 'My role'], ['manager', 'manager'], 'admin'].map(roles => ({...inviteCode, roles})),
    {...signIn, dashboardOrigin: undefined},
    {...signIn, token: 'A'.repeat(43)},
    {...signIn, class: 'invitation'},
    {...signIn, purpose: 'other'},
    ...[inviteCode, signIn, pinCode].map(payload => ({...payload, code: groupedPassword})),
    ...['12345678', 'K7MQ4XPD9RTW', 'K7MQ-4XPD-9RT', 'K7MQ-4XPD-9RTw',
      ...[...'01OIL'].map(symbol => 'K7MQ-4XPD-9RT' + symbol)].map(code => ({...resetCode, code})),
    {...resetCode, roles: ['staff']},
    ...['', 'a'.repeat(81), 'Mar\nBcc: extra', '<b>Mar</b>'].map(greetingName => ({...inviteCode, greetingName})),
    {...inviteCode, purpose: 'pin_recovery'},
    {...resetCode, purpose: 'other'},
    {...resetCode, purpose: null},
    {...resetCode, code: undefined, token: 'A'.repeat(43), purpose: 'pin_recovery'},
    {...pinCode, token: 'A'.repeat(43)},
    {...pinCode, codeExpiresAt: at},
    ...[undefined, '', 'a'.repeat(81), 'Ana\u2028Admin'].map(editorName =>
      ({...managerPin, facts: {...managerPin.facts, editorName}})),
    {...managerPin, facts: {...managerPin.facts, at: '2026-01-02T00:15:00Z'}},
    {...managerPin, facts: {...managerPin.facts, pin: '123456'}},
    {...managerPin, code: '123456'},
    {...security, facts: {...security.facts, editorName: 'Ana'}},
  ];
  for (const payload of invalid) {
    assert.throws(() => relayBody(JSON.stringify({...common, locale: 'en-GB', ...payload}), true),
      {code: 'invalid_message'}, JSON.stringify(payload));
  }
});

for (const [locale, emailSubject, securityText, roleText, date] of [
  ['en-GB', 'Your sign-in email was changed', /passkey was removed/, /Ana added you to Manager/, /1 Jan 2026 19:15/],
  ['es-ES', 'Se cambió tu correo de acceso', /Se eliminó una llave de acceso/, /Ana te añadió al rol Encargado/, /1 ene 2026 19:15/],
] as const) {
  test(`Cloud renders the three account notices in ${locale} with venue-local time`, () => {
    const cases = [
      [warning, /Ana.*Cafe Norte/],
      [security, securityText],
      [{...role, facts: {...role.facts, builtInKey: 'manager'}}, roleText],
    ] as const;
    for (const [notice, expected] of cases) {
      const submitted = {...common, locale, ...notice};
      const body = relayBody(JSON.stringify(submitted), true) as RelayBody;
      assert.deepEqual(body, submitted);
      const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
      assert.match(rendered.text, expected);
      assert.match(rendered.text, date);
      assert.doesNotMatch(rendered.text, /https?:\/\//);
      if (notice.class === 'role_membership_changed') {
        assert.equal(rendered.subject, locale === 'es-ES' ? 'Rol añadido: Encargado' : 'Role added: Manager');
      }
      if (notice.class === 'email_changed') assert.equal(rendered.subject, emailSubject);
    }
  });
}

for (const [locale, address, removed, pin] of [
  ['ca-ES', 'amb què accedeixes', 'S’ha eliminat una clau', 'ha canviat el teu PIN'],
  ['ca-ES-valencia', 'amb què accedixes', 'S’ha eliminat una clau', 'ha canviat el teu PIN'],
  ['gl-ES', 'correo co que accedes', 'Eliminouse unha clave', 'cambiou o teu PIN'],
] as const) {
  test(`account changes retain the selected language and venue time in ${locale}`, () => {
    for (const [notice, phrase] of [[warning, address], [security, removed], [managerPin, pin]] as const) {
      const body = relayBody(JSON.stringify({...common, locale, ...notice}), true);
      const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
      assert.ok(mail.html?.includes(`lang="${locale}"`));
      for (const part of [mail.text, mail.html]) {
        assert.ok(part?.includes(phrase));
        assert.ok(part?.includes('19:15 GMT-5'));
      }
    }
  });
}

const dashboardOrigin = 'https://manage.example.test';
for (const message of [{...resetCode, dashboardOrigin}, pinCode,
  {version: 1, class: 'email_change', code: '014529', codeExpiresAt: at}]) {
  test(`venue and greeting stay separate for ${'purpose' in message ? message.purpose : message.class}`, () => {
    const body = relayBody(JSON.stringify({...common, locale: 'es', ...message, greetingName: 'Mar & Bo'}), true);
    const mail = relayTemplate({...body, managementOrigin: dashboardOrigin});
    assert.match(mail.text, /^Cafe Norte\n\nHola, Mar & Bo\n/);
    assert.match(mail.html!, /Cafe Norte.*Hola, Mar &amp; Bo/s);
  });
}

for (const [locale, invitation, reset] of [
  ['en-GB', 'Set up your Waitron account', 'Reset your Waitron password'],
  ['es-ES', 'Configura tu cuenta de Waitron', 'Restablece tu contraseña de Waitron'],
  ['ca-ES', 'Configura el teu compte de Waitron', 'Restableix la teva contrasenya de Waitron'],
  ['ca-ES-valencia', 'Configura el teu compte de Waitron', 'Restablix la teua contrasenya de Waitron'],
  ['gl-ES', 'Configura a túa conta de Waitron', 'Restablece o teu contrasinal de Waitron'],
] as const) {
  test(`a free invitation greets the person and translates the assigned roles in ${locale}`, () => {
    const managementOrigin = 'https://manage.example.test';
    const body = relayBody(JSON.stringify({...common, locale, ...inviteCode, greetingName: 'Mar & Bo', roles: ['manager']}), true);
    assert.equal(paidRelayMessage(body), false);
    const mail = relayTemplate({...body, managementOrigin});
    const manager = locale === 'en-GB' ? 'Manager' : locale === 'es-ES' ? 'Encargado' : 'Responsable';
    assert.equal(mail.subject, invitation);
    assert.ok(mail.text.startsWith('Cafe Norte\n\n'));
    assert.ok(mail.text.includes(`Mar & Bo\n`) && mail.text.includes(`${manager}.\n`));
    assert.match(mail.text, /: 014529\n.*2026 20:15 GMT-5/);
    assert.ok(mail.text.includes(managementOrigin));
    if (locale === 'en-GB') assert.equal(mail.text, 'Cafe Norte\n\nHello Mar & Bo\nYour roles: Manager.\n' +
      'Temporary password: 014529\nExpires: 1 Jan 2026 20:15 GMT-5\n\n' +
      `Enter it in Password at ${managementOrigin} or enter these six digits on your till.\n\n` +
      'If you did not expect this email, you can ignore it.');
    if (locale === 'es-ES') assert.equal(mail.text, 'Cafe Norte\n\nHola, Mar & Bo\nTus roles: Encargado.\n' +
      'Contraseña temporal: 014529\nCaduca: 1 ene 2026 20:15 GMT-5\n\n' +
      `Introdúcela en el campo Contraseña en ${managementOrigin} o introduce estos seis dígitos en tu caja.\n\n` +
      'Si no esperabas este correo, puedes ignorarlo.');
    for (const part of [`lang="${locale}"`, 'Mar &amp; Bo', manager, '014529', `href="${managementOrigin}"`]) {
      assert.ok(mail.html?.includes(part), part);
    }
  });
  test(`a reset code names the verified Dashboard in ${locale}`, () => {
    const managementOrigin = 'https://manage.example.test';
    const body = relayBody(JSON.stringify({...common, locale, ...resetCode, dashboardOrigin: managementOrigin}), true);
    const mail = relayTemplate({...body, managementOrigin});
    assert.equal(mail.subject, reset);
    assert.ok(mail.html && mail.html.includes(`lang="${locale}"`));
    assert.ok(mail.html.includes(`href="${managementOrigin}"`));
    for (const part of [mail.text, mail.html]) {
      assert.ok(part.includes(managementOrigin) && part.includes('014529'));
      assert.match(part, /2026 20:15 GMT-5/);
      assert.doesNotMatch(part, /in Password at|campo Contraseña|camp Contrasenya|campo Contrasinal/);
    }
    assert.throws(() => relayTemplate({...body, managementOrigin: 'https://other.example.test'}));
  });
}

test('the renderer refuses queued invitation and reset links', () => {
  for (const kind of ['invitation', 'password_reset']) {
    const body = relayBody(JSON.stringify({...common, locale: 'es', version: 1, class: kind, token: 'A'.repeat(43)}), true);
    assert.throws(() => relayTemplate({...body, managementOrigin: 'https://manage.example.test'}), /relay_unavailable/);
  }
});

for (const [locale, title] of [
  ['en-GB', 'Confirm your new Waitron email'],
  ['es-ES', 'Confirma tu nuevo correo de Waitron'],
  ['ca-ES', 'Confirma el teu nou correu de Waitron'],
  ['ca-ES-valencia', 'Confirma el teu nou correu de Waitron'],
  ['gl-ES', 'Confirma o teu novo correo de Waitron'],
] as const) {
  test(`email change shows the code deadline and Account settings link in ${locale}`, () => {
    const body = relayBody(JSON.stringify({...common, locale, version: 1,
      class: 'email_change', code: '014529', codeExpiresAt: at}), true);
    const {subject, text, html} = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(subject, title);
    assert.ok(html?.includes(`lang="${locale}"`));
    assert.deepEqual(html?.match(/href="[^"]*"/g), ['href="https://manage.example.test/profile"']);
    for (const part of [text, html!]) {
      assert.ok(part.includes('014529') && part.includes('19:15'));
      if (locale === 'en-GB') assert.ok(part.includes('1 Jan 2026 19:15 GMT-5'));
    }
    assert.ok(text.includes('\nhttps://manage.example.test/profile\n'));
  });
}

for (const [locale, added, removed, manager] of [
  ['en-GB', 'Role added', 'Role removed', 'Manager'],
  ['es-ES', 'Rol añadido', 'Rol quitado', 'Encargado'],
  ['ca-ES', 'Rol afegit', 'Rol retirat', 'Responsable'],
  ['ca-ES-valencia', 'Rol afegit', 'Rol retirat', 'Responsable'],
  ['gl-ES', 'Rol engadido', 'Rol retirado', 'Responsable'],
] as const) {
  test(`only built-in role names appear in subjects in ${locale}`, () => {
    for (const [change, title] of [['added', added], ['removed', removed]] as const) {
      for (const label of [{builtInKey: 'manager'}, {roleName: 'Night <service>'}]) {
        const facts = {...role.facts, change, ...label};
        const body = relayBody(JSON.stringify({...common, locale, ...role, facts}), true);
        const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
        assert.equal(mail.subject, label.roleName ? title : title + ': ' + manager);
        assert.ok(mail.html?.includes(`lang="${locale}"`));
        assert.ok(mail.html?.includes(label.roleName ? 'Night &lt;service&gt;' : manager));
        assert.ok(mail.text.startsWith('Cafe Norte\n\n'));
        assert.ok(mail.text.includes(label.roleName ?? manager));
        assert.ok(mail.text.includes('19:15 GMT-5'));
      }
    }
  });
}

test('a custom role is named in the body of a removal, with a fixed subject', () => {
  const submitted = {...common, locale: 'en-GB', ...role, facts: {...role.facts, change: 'removed', roleName: 'Stock Lead'}};
  const body = relayBody(JSON.stringify(submitted), true) as RelayBody;
  const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
  assert.match(rendered.text, /Ana removed you from Stock Lead/);
  assert.doesNotMatch(rendered.subject, /Stock Lead/);
});

test('version 2 accepts only the declared classes and their exact bounded facts', () => {
  const builtInRole = {...role.facts, builtInKey: 'staff'};
  const invalid = [
    {...warning, version: 1},
    {...warning, class: 'email_change'},
    {...warning, class: 'box_alert'},
    {...warning, class: ['email_changed']},
    {...warning, subject: 'Choose my subject'},
    {...warning, facts: {...warning.facts, newEmail: 'new@example.test'}},
    {...warning, facts: {...warning.facts, actionUrl: 'https://extra.example.test'}},
    {...warning, facts: {...warning.facts, editorName: 'a'.repeat(81)}},
    {...warning, facts: {...warning.facts, editorName: 'Ana\nBcc: another@example.test'}},
    {...warning, facts: {...warning.facts, at: '2026-02-30T00:00:00.000Z'}},
    {...security, facts: {...security.facts, change: 'toString'}},
    {...security, facts: {...security.facts, subject: 'A custom subject'}},
    {...role, facts: role.facts},
    {...role, facts: {...builtInRole, roleName: 'Stock Lead'}},
    {...role, facts: {...builtInRole, builtInKey: 'owner'}},
    {...role, facts: {...builtInRole, change: 'edited'}},
    {...role, facts: {...role.facts, roleName: 'a'.repeat(81)}},
  ];
  for (const notice of invalid) {
    const body = {...common, locale: 'en-GB', ...notice};
    assert.throws(() => relayBody(JSON.stringify(body), true), RelayMessageError, JSON.stringify(notice));
  }
});

test('the worker renderer revalidates decrypted notice facts', () => {
  const malformed = {...common, locale: 'en-GB', ...warning,
    facts: {...warning.facts, actionUrl: 'https://extra.example.test'}};
  assert.throws(() => relayTemplate({
    ...malformed as RelayBody, managementOrigin: 'https://manage.example.test',
  }), RelayMessageError);
});

test('notice labels must contain a name on a single line', () => {
  const invalid = [
    {...warning, facts: {...warning.facts, editorName: '  '}},
    {...warning, facts: {...warning.facts, editorName: 'Ana\u2028Manager'}},
    {...role, facts: {...role.facts, roleName: ''}},
    {...role, facts: {...role.facts, editorName: '  ', builtInKey: 'staff'}},
  ];
  for (const notice of invalid) {
    assert.throws(() => relayBody(JSON.stringify({...common, locale: 'en-GB', ...notice}), true),
      RelayMessageError, JSON.stringify(notice));
  }
});

test('saved role labels stay literal in text and are escaped in HTML', () => {
  for (const [roleName, htmlLabel] of [
    ['Night <service>', 'Night &lt;service&gt;'],
    ['Service 👩‍💻', 'Service 👩‍💻'],
  ] as const) {
    const submitted = {...common, locale: 'en-GB', ...role,
      facts: {...role.facts, editorName: 'Ana & Bea', roleName}};
    const body = relayBody(JSON.stringify(submitted), true) as RelayBody;
    const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(rendered.subject, 'Role added');
    assert.ok(rendered.text.includes('Ana & Bea added you to ' + roleName));
    assert.ok(rendered.html?.includes('Ana &amp; Bea added you to ' + htmlLabel));
    assert.doesNotMatch(rendered.html!, /<service>/);
  }
});

const clock = {
  code: 'clock.corrected', before: '2026-01-02T03:00:00.000Z', after: '2026-01-02T03:05:00.000Z',
  beforeOffsetMinutes: -240, afterOffsetMinutes: 60, stepMs: -120_000,
  source: 'staff', unverified: false, person: 'Ana & Bea', device: 'Till <2>',
};

for (const [locale, subject] of [
  ['en-GB', 'AEAT certificate expires today (2 Jan 2026)'],
  ['es-ES', 'El certificado de la AEAT caduca hoy (2 ene 2026)'],
  ['ca-ES', 'El certificat de l’AEAT caduca avui (2 de gen. 2026)'],
  ['ca-ES-valencia', 'El certificat de l’AEAT caduca hui (2 de gen. 2026)'],
  ['gl-ES', 'O certificado da AEAT caduca hoxe (2 xan. 2026)'],
] as const) {
  test(`Cloud names the certificate deadline in ${locale}`, () => {
    const mail = renderPaid({class: 'certificate_reminder', facts: {stage: 'due', date: '2026-01-02', daysLeft: 0}}, locale);
    assert.equal(mail.subject, subject);
    assert.ok(mail.text.includes(subject));
    assert.ok(mail.text.startsWith('Cafe Norte\n\n'));
    assert.ok(mail.html?.includes(`lang="${locale}"`));
    assert.ok(mail.html?.includes('>Cafe Norte</h2>'));
    assert.ok(mail.html?.includes('>' + subject + '</h3>'));
    assert.doesNotMatch(mail.text, /https?:\/\//);
  });
}

function alertBody(text: string) {
  const name = 'Cafe Norte\n\n';
  assert.ok(text.startsWith(name), text);
  return text.slice(name.length);
}

for (const [locale, english] of [['en-GB', true], ['es-ES', false]] as const) {
  test(`Cloud renders box alerts and certificate reminders in ${locale}`, () => {
    const cases = [
      ['box_alert', {code: 'storage.space_low'}, /Box status/, /Estado del servidor/],
      ['box_alert', {code: 'storage.disk_full'}, /deletes only files/, /borra solo archivos/],
      ['box_alert', {code: 'backup.archives_deleted', count: 1, date: '2026-01-02', lastDate: '2026-01-02'},
        /oldest backup \(2 Jan 2026\)/, /más antigua \(2 ene 2026\)/],
      ['box_alert', {code: 'backup.archives_deleted', count: 2, date: '2026-01-02', lastDate: '2026-01-02'},
        /2 oldest backups \(2 Jan 2026\)/, /2 copias más antiguas \(2 ene 2026\)/],
      ['box_alert', {code: 'backup.archives_deleted', count: 3, date: '2026-01-02', lastDate: '2026-01-04'},
        /3 oldest backups \(2 Jan 2026 to 4 Jan 2026\)/, /3 copias más antiguas \(del 2 ene 2026 al 4 ene 2026\)/],
      ['box_alert', {code: 'backup.run_stopped', neededBytes: 2_000_000_000, availableBytes: 0},
        /needs 2 GB.*has 0 MB/, /necesita 2 GB.*tiene 0 MB/],
      ['box_alert', {code: 'backup.run_stopped', neededBytes: 2_000_000_000, availableBytes: 1_960_000_000},
        /less free space than the backup needs \(about 2 GB\)/, /menos espacio libre del que necesita la copia \(alrededor de 2 GB\)/],
      ['box_alert', {code: 'upgrade.rolled_back', fromVersion: '1.2.3', toVersion: '1.3.0-rc.1'},
        /upgrade to 1\.3\.0-rc\.1.*back on 1\.2\.3/, /actualización a 1\.3\.0-rc\.1.*versión 1\.2\.3/],
      ['certificate_reminder', {stage: 'expired', date: '2026-01-02'},
        /AEAT.*2 Jan 2026.*Sales continue.*fiscal records wait/, /AEAT.*2 ene 2026.*Las ventas continúan.*registros fiscales esperan/],
    ] as const;
    for (const [kind, facts, en, es] of cases) {
      const submitted = {...common, locale, class: kind, facts};
      const parsed = relayBody(JSON.stringify(submitted), true) as RelayBody;
      assert.deepEqual(parsed, submitted);
      const {subject, text, html} = relayTemplate({...parsed, managementOrigin: 'https://manage.example.test'});
      assert.match(text, english ? en : es);
      if (kind === 'certificate_reminder') {
        assert.ok(html?.includes('>' + subject + '</h3>'));
        const later = renderPaid({class: kind, facts: {stage: 'due', date: facts.date, daysLeft: 7}}, locale);
        assert.equal(later.subject, english ? 'AEAT certificate expires on 2 Jan 2026' : 'El certificado de la AEAT caduca el 2 ene 2026');
        assert.match(later.text, english ? /in 7 days/ : /dentro de 7 días/);
      } else if (facts.code === 'backup.run_stopped') {
        const heading = english ? 'Backup not made: low disk space' : 'Copia no hecha: poco espacio en disco';
        assert.equal(subject, heading);
        assert.ok(html?.includes('>' + heading + '</h3>'));
        assert.ok(html?.includes(alertBody(text)));
      } else {
        assert.ok(html?.includes('>Cafe Norte</h2>'));
        assert.ok(html?.includes('>' + subject + '</h3>'));
        assert.ok(html?.includes(alertBody(text)));
      }
      assert.ok(subject.length > 0);
      assert.doesNotMatch(text, /https?:\/\//);
    }
  });

  test(`Cloud renders the measured clock step, observed times and staff labels in ${locale}`, () => {
    const render = (facts: unknown) => {
      const body = relayBody(JSON.stringify({...common, locale, class: 'box_alert', facts}), true) as RelayBody;
      return relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    };
    const {text, html} = render(clock);
    assert.match(alertBody(text), /Ana & Bea/);
    assert.match(text, /Till <2>/);
    assert.ok(html?.includes('Ana &amp; Bea'));
    assert.ok(html?.includes('Till &lt;2&gt;'));
    assert.match(text, english ? /moved back 2 minutes/ : /atrasado 2 minutos/);
    assert.match(text, english ? /from 01\/01\/2026 23:00 to 02\/01\/2026 04:05\./ : /de 01\/01\/2026 23:00 a 02\/01\/2026 04:05\./);
    assert.match(render({...clock, stepMs: 0}).text, english ? /moved forward 0 seconds/ : /adelantado 0 segundos/);
    const {person, device, ...anonymous} = clock;
    const unnamed = render({...anonymous, device});
    const confirmation = english ? 'confirmed by a staff member' : 'confirmada por un miembro del personal';
    assert.ok(unnamed.text.includes(`Till <2>, ${confirmation}`), unnamed.text);
    assert.ok(unnamed.html?.includes(`Till &lt;2&gt;, ${confirmation}`));
    assert.match(render({...anonymous, unverified: true}).text,
      english ? /could not confirm the change/ : /no ha podido confirmar que el cambio/);
    assert.match(render({...anonymous, source: 'setup'}).text, english ? /setup or restore/ : /configuración o restauración/);
    assert.match(render({...anonymous, source: 'admin', person, stepMs: 60_000}).text,
      english ? /Ana & Bea.*moved forward 1 minute/ : /Ana & Bea.*adelantado 1 minuto/);
  });
}

for (const [locale, low, full, deleted, rollback] of [
  ['ca-ES', 'no es podrà desar res', 'No es poden desar comandes', '3 còpies més antigues', 'ha tornat a la versió'],
  ['ca-ES-valencia', 'no es podrà guardar res', 'No es poden guardar comandes', '3 còpies més antigues', 'ha tornat a la versió'],
  ['gl-ES', 'non se poderá gardar nada', 'Non se poden gardar pedidos', '3 copias de seguridade máis antigas', 'volveu á versión'],
] as const) {
  test(`Cloud reports disk space, deleted backups and a rolled-back upgrade in ${locale}`, () => {
    for (const [facts, phrase] of [
      [{code: 'storage.space_low'}, low],
      [{code: 'storage.disk_full'}, full],
      [{code: 'backup.archives_deleted', count: 3, date: '2026-01-02', lastDate: '2026-01-04'}, deleted],
      [{code: 'upgrade.rolled_back', fromVersion: '1.2.3', toVersion: '1.3.0'}, rollback + ' 1.2.3'],
    ] as const) {
      const mail = renderPaid({class: 'box_alert', facts}, locale);
      assert.ok(mail.text.includes(phrase), mail.text);
      assert.ok(mail.html?.includes('lang="' + locale + '"'));
      assert.ok(mail.html?.includes(alertBody(mail.text)));
    }
  });
}

for (const [locale, phrase] of [
  ['ca-ES', 'al voltant de 2 GB'],
  ['ca-ES-valencia', 'al voltant de 2 GB'],
  ['gl-ES', 'arredor de 2 GB'],
] as const) {
  test(`Cloud explains a skipped backup when both sizes read 2 GB in ${locale}`, () => {
    const facts = {code: 'backup.run_stopped', neededBytes: 2_000_000_000, availableBytes: 1_960_000_000};
    const mail = renderPaid({class: 'box_alert', facts}, locale);
    assert.ok(mail.text.includes(phrase));
    assert.ok(mail.html?.includes('lang="' + locale + '"'));
    assert.ok(mail.html?.includes(alertBody(mail.text)));
  });
}

const downloaded = {
  code: 'backup.downloaded', editorName: 'Ana & Bea <admin>', downloadedAt: at, downloadedAtOffset: 60,
};

for (const [locale, subject, sentence] of [
  ['en-GB', 'A backup was downloaded',
    'Ana & Bea <admin> downloaded a backup on 02/01/2026 01:15. It holds your sales and staff data.'],
  ['es-ES', 'Se ha descargado una copia de seguridad',
    'Ana & Bea <admin> ha descargado una copia de seguridad el 02/01/2026 01:15. Contiene los datos de ventas y personal.'],
  ...['ca-ES', 'ca-ES-valencia'].map(locale => [locale, 'S’ha descarregat una còpia de seguretat',
    'Ana & Bea <admin> ha descarregat una còpia de seguretat el 02/01/2026 01:15. Conté les dades de vendes i personal.'] as const),
  ['gl-ES', 'Descargouse unha copia de seguridade',
    'Ana & Bea <admin> descargou unha copia de seguridade o 02/01/2026 01:15. Contén datos das vendas e do persoal.'],
] as const) {
  test(`Cloud names who downloaded a backup in ${locale}`, () => {
    const submitted = {...common, locale, class: 'box_alert', facts: downloaded};
    const body = relayBody(JSON.stringify(submitted), true) as RelayBody;
    assert.deepEqual(body, submitted);
    const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(rendered.subject, subject);
    assert.equal(alertBody(rendered.text), sentence);
    assert.ok(rendered.html?.includes('lang="' + locale + '"'));
    assert.ok(rendered.html?.includes('>Cafe Norte</h2>'));
    assert.ok(rendered.html?.includes(sentence.replace('Ana & Bea <admin>', 'Ana &amp; Bea &lt;admin&gt;')));
    const correction = renderPaid({class: 'box_alert', facts: clock}, locale);
    assert.ok(correction.html?.includes('lang="' + locale + '"'));
    assert.ok(correction.text.includes('01/01/2026 23:00'));
    assert.ok(correction.text.includes('02/01/2026 04:05'));
  });
}

test('a downloaded backup notice refuses missing, extra and misshapen facts', () => {
  const parse = (facts: object) =>
    relayBody(JSON.stringify({...common, locale: 'en-GB', class: 'box_alert', facts}), true);
  for (const facts of [
    {editorName: '👩'.repeat(80)}, {downloadedAtOffset: -840}, {downloadedAtOffset: 0}, {downloadedAtOffset: 840},
  ]) assert.doesNotThrow(() => parse({...downloaded, ...facts}), JSON.stringify(facts));
  for (const facts of [
    {editorName: undefined}, {editorName: null}, {editorName: ''}, {editorName: '   '}, {editorName: 7},
    {editorName: 'a'.repeat(81)}, {editorName: 'Ana\nBea'},
    {downloadedAt: undefined}, {downloadedAt: null}, {downloadedAt: 'tomorrow'}, {downloadedAt: '2026-02-30T00:15:00.000Z'},
    {downloadedAt: '2026-01-02T00:15:00Z'},
    {downloadedAtOffset: undefined}, {downloadedAtOffset: null}, {downloadedAtOffset: '60'}, {downloadedAtOffset: 0.5},
    {downloadedAtOffset: -841}, {downloadedAtOffset: 841},
    {text: 'extra'}, {backupsUrl: 'https://manage.example.test/backup'},
  ]) assert.throws(() => parse({...downloaded, ...facts}), RelayMessageError, JSON.stringify(facts));
});

test('new notice classes refuse invalid facts and fields', () => {
  const backup = {code: 'backup.archives_deleted', count: 1, date: '2026-01-02', lastDate: '2026-01-02'};
  const due = {stage: 'due', date: '2026-01-02', daysLeft: 0};
  const invalid = [
    ['box_alert', {code: 'clock.unusable'}],
    ['box_alert', {code: 'storage.disk_full', text: 'extra'}],
    ['box_alert', {...backup, lastDate: '2026-02-30'}],
    ['box_alert', {...backup, date: '2026-02-30', lastDate: '2026-03-01'}],
    ['box_alert', {...backup, text: 'extra'}],
    ['box_alert', {...backup, lastDate: '2026-01-01'}],
    ['box_alert', {...backup, count: Number.MAX_SAFE_INTEGER + 1}],
    ['box_alert', {...backup, count: 0}],
    ['box_alert', {code: 'backup.run_stopped', neededBytes: 1, availableBytes: -1}],
    ['box_alert', {code: 'backup.run_stopped', neededBytes: -1, availableBytes: 0}],
    ['box_alert', {code: 'backup.run_stopped', neededBytes: 1, availableBytes: 0, text: 'extra'}],
    ['box_alert', {code: 'upgrade.rolled_back', fromVersion: 'free text', toVersion: '1.2.3'}],
    ['box_alert', {code: 'upgrade.rolled_back', fromVersion: '1.2.2', toVersion: '1.2.3', text: 'extra'}],
    ['box_alert', {code: 'upgrade.rolled_back', fromVersion: '1.2.3', toVersion: `${'1'.repeat(47)}.0.0`}],
    ['box_alert', {...clock, before: undefined}],
    ['box_alert', {...clock, before: 'tomorrow'}],
    ['box_alert', {...clock, after: 'tomorrow'}],
    ['box_alert', {...clock, unverified: true, device: undefined}],
    ['box_alert', {...clock, unverified: true, person: undefined}],
    ['box_alert', {...clock, unverified: 'false', person: undefined, device: undefined}],
    ['box_alert', {...clock, source: 'unknown', person: undefined, device: undefined}],
    ['box_alert', {...clock, source: 'admin'}],
    ['box_alert', {...clock, device: 'a'.repeat(81)}],
    ['box_alert', {...clock, person: 'a'.repeat(81)}],
    ['box_alert', {...clock, stepMs: 1.5}],
    ['box_alert', {...clock, beforeOffsetMinutes: -841}],
    ['box_alert', {...clock, beforeOffsetMinutes: 841}],
    ['box_alert', {...clock, afterOffsetMinutes: 841}],
    ['box_alert', {...clock, afterOffsetMinutes: -841}],
    ['box_alert', {...clock, stepMs: undefined, direction: 'back'}],
    ['certificate_reminder', {...due, date: '2026-02-29'}],
    ['certificate_reminder', {...due, daysLeft: undefined}],
    ['certificate_reminder', {...due, daysLeft: -1}],
    ['certificate_reminder', {...due, stage: 'expired'}],
    ['certificate_reminder', {stage: 'other', date: '2026-01-02'}],
  ] as const;
  for (const [kind, facts] of invalid) {
    assert.throws(() => relayBody(JSON.stringify({...common, locale: 'en-GB', class: kind, facts}), true),
      RelayMessageError, JSON.stringify(facts));
  }
});

const backupsUrl = 'https://manage.example.test/backup';
const overdue = {code: 'backup.overdue', backupsUrl, failing: [{place: 'off_box', lastGood: '2026-12-21'}], others: []};
const resumed = {code: 'backup.resumed', backupsUrl, working: [{place: 'off_box', day: '2026-12-25'}], failing: []};

for (const [name, facts, english, spanish] of [
  ['one failing place and no other', overdue,
    ['Not working:', 'Off-box storage: last good backup 21 Dec 2026.'],
    ['No funciona:', 'Almacenamiento fuera del servidor: última copia correcta el 21 dic 2026.']],
  ['two failing places, one refused and one never made, with others present', {...overdue,
    failing: [{place: 'off_box', lastGood: '2026-12-21', refused: true}, {place: 'folder', failingSince: '2026-12-22'}],
    others: [{place: 'cloud', lastGood: '2026-12-23'}, {place: 'stream', upToDate: true}]},
    ['Not working:', 'Off-box storage: last good backup 21 Dec 2026. Access was refused.',
      'Backup folder: failing since at least 22 Dec 2026.',
      'Other backups: Waitron Cloud, last good backup 23 Dec 2026; Live backup, up to date.'],
    ['No funcionan:',
      'Almacenamiento fuera del servidor: última copia correcta el 21 dic 2026. Se rechazó el acceso.',
      'Carpeta de copias: falla al menos desde el 22 dic 2026.',
      'Otras copias: Waitron Cloud, última copia correcta el 23 dic 2026; Copia en directo, al día.']],
  ['one failing place with the spare box up to date', {...overdue, others: [{place: 'spare', upToDate: true}]},
    ['Not working:', 'Off-box storage: last good backup 21 Dec 2026.', 'Other backups: Copy on the spare box, up to date.'],
    ['No funciona:', 'Almacenamiento fuera del servidor: última copia correcta el 21 dic 2026.',
      'Otras copias: Copia en el servidor de reserva, al día.']],
  ['a refused first backup', {...overdue, failing: [{place: 'spare', failingSince: '2026-12-22', refused: true}]},
    ['Not working:', 'Copy on the spare box: failing since at least 22 Dec 2026. Access was refused.'],
    ['No funciona:',
      'Copia en el servidor de reserva: falla al menos desde el 22 dic 2026. Se rechazó el acceso.']],
  ['a failing live backup', {...overdue, failing: [{place: 'stream', lastGood: '2026-12-21'}]},
    ['Not working:', 'Live backup: last good backup 21 Dec 2026.'],
    ['No funciona:', 'Copia en directo: última copia correcta el 21 dic 2026.']],
  ['a refused live backup never made', {...overdue, failing: [{place: 'stream', failingSince: '2026-12-22', refused: true}]},
    ['Not working:', 'Live backup: failing since at least 22 Dec 2026. Access was refused.'],
    ['No funciona:',
      'Copia en directo: falla al menos desde el 22 dic 2026. Se rechazó el acceso.']],
  ['a live backup working again', {...resumed, working: [{place: 'stream', day: '2026-12-25'}]},
    ['Working again: Live backup, last good backup 25 Dec 2026.'], ['Vuelve a funcionar: Copia en directo, última copia correcta el 25 dic 2026.']],
  ['a live backup still failing', {...resumed, failing: [{place: 'stream'}]},
    ['Working again: Off-box storage, last good backup 25 Dec 2026. Still failing: Live backup.'],
    ['Vuelve a funcionar: Almacenamiento fuera del servidor, última copia correcta el 25 dic 2026. Sigue fallando: Copia en directo.']],
  ['one place working again', resumed,
    ['Working again: Off-box storage, last good backup 25 Dec 2026.'],
    ['Vuelve a funcionar: Almacenamiento fuera del servidor, última copia correcta el 25 dic 2026.']],
  ['one place working again and one still failing', {...resumed, failing: [{place: 'folder'}]},
    ['Working again: Off-box storage, last good backup 25 Dec 2026. Still failing: Backup folder.'],
    ['Vuelve a funcionar: Almacenamiento fuera del servidor, última copia correcta el 25 dic 2026. Sigue fallando: Carpeta de copias.']],
  ['two places working again and two still failing', {...resumed,
    working: [...resumed.working, {place: 'cloud', day: '2026-12-24'}], failing: [{place: 'folder'}, {place: 'spare'}]},
    ['Working again: Off-box storage, last good backup 25 Dec 2026; Waitron Cloud, last good backup 24 Dec 2026. Still failing: Backup folder, Copy on the spare box.'],
    ['Vuelven a funcionar: Almacenamiento fuera del servidor, última copia correcta el 25 dic 2026; Waitron Cloud, última copia correcta el 24 dic 2026. Siguen fallando: Carpeta de copias, Copia en el servidor de reserva.']],
] as const) {
  test(`Cloud words the free backup email for ${name}`, () => {
    const stopped = facts.code === 'backup.overdue';
    for (const [locale, subject, lines, label] of [
      ['en-GB', stopped ? 'A backup has stopped working' : 'A backup is working again', english, 'Open Backups'],
      ['es-ES', stopped ? 'Una copia de seguridad ha dejado de funcionar' : 'Una copia de seguridad vuelve a funcionar', spanish, 'Abre Copias de seguridad'],
    ] as const) {
      const submitted = {...common, locale, class: 'box_alert', facts};
      const body = relayBody(JSON.stringify(submitted), true);
      assert.deepEqual(body, submitted);
      assert.equal(paidRelayMessage(body), false);
      const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
      assert.equal(mail.subject, subject);
      assert.equal(alertBody(mail.text), [...lines, `${label}: ${backupsUrl}`].join('\n\n'));
      assert.ok(mail.html);
      assert.ok(mail.html.includes('>Cafe Norte</h2>'));
      assert.ok(mail.html.includes('>' + subject + '</h3>'));
      assert.ok(mail.html.includes('>' + lines.join('<br><br>') + '</div>'));
      checkBackupLink(mail.html, backupsUrl, label);
    }
  });
}

function checkBackupLink(html: string | undefined, url: string, label: string) {
  assert.ok(html);
  assert.deepEqual(Array.from(html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g), m => [m[1], m[2]]), [[url, label]]);
}

for (const [locale, stopped, working, label] of [
  ['ca-ES', 'No funciona:', 'Torna a funcionar:', 'Obre Còpies de seguretat'],
  ['ca-ES-valencia', 'No funciona:', 'Torna a funcionar:', 'Obri Còpies de seguretat'],
  ['gl-ES', 'Non funciona:', 'Volve funcionar:', 'Abre Copias de seguridade'],
] as const) {
  test('backup status and the verified link use ' + locale, () => {
    for (const facts of [overdue, resumed]) {
      const mail = renderPaid({class: 'box_alert', facts}, locale);
      const heading = facts === overdue ? stopped : working;
      assert.ok(alertBody(mail.text).startsWith(heading));
      assert.ok(mail.text.endsWith(label + ': ' + backupsUrl));
      assert.ok(mail.html?.includes(heading));
      checkBackupLink(mail.html, backupsUrl, label);
    }
  });
}

test('backup emails refuse unknown or repeated places, extra fields, bad days, missing entries and a missing link', () => {
  const [failing] = overdue.failing;
  const [working] = resumed.working;
  const stream = {place: 'stream', upToDate: true};
  const invalid = [
    ...[[], {}, [null], ['off_box'], [{...failing, place: 'toString'}], [{...failing, place: 'other'}], [{...failing, place: ['off_box']}],
      [stream], [failing, failing], [{place: 'off_box'}],
      [{...failing, failingSince: '2026-12-22'}], [{...failing, lastGood: '2026-02-30'}],
      [{place: 'off_box', failingSince: '22 Dec 2026'}], [{...failing, refused: false}], [{...failing, text: 'extra'}],
    ].map(value => ({...overdue, failing: value})),
    ...[undefined, [failing], [stream, stream], [{...stream, upToDate: false}], [{...stream, lastGood: '2026-12-23'}],
      [{place: 'stream', lastGood: '2026-12-23'}], [{place: 'spare', lastGood: '2026-12-23'}], [{place: 'cloud', upToDate: true}], [{place: 'cloud', lastGood: '2026-02-30'}],
      [{place: 'cloud', failingSince: '2026-12-22'}], [{place: 'cloud', lastGood: '2026-12-23', refused: true}],
    ].map(others => ({...overdue, others})),
    {...overdue, failing: [{place: 'stream', lastGood: '2026-12-21'}], others: [stream]},
    {...overdue, text: 'extra'},
    ...[[], [working, working], [{place: 'off_box'}], [{...working, day: '2026-02-30'}],
      [{...working, text: 'extra'}]].map(value => ({...resumed, working: value})),
    ...[undefined, [{place: 'off_box'}], [{place: 'unknown'}], [stream], [{place: 'folder', day: '2026-12-25'}],
      [{place: 'folder'}, {place: 'folder'}]].map(value => ({...resumed, failing: value})),
    {...resumed, text: 'extra'},
    {...overdue, backupsUrl: undefined},
    {...resumed, backupsUrl: undefined},
  ];
  for (const facts of invalid) {
    assert.throws(() => relayBody(JSON.stringify({...common, locale: 'en-GB', class: 'box_alert', facts}), true),
      {code: 'invalid_message'}, JSON.stringify(facts));
  }
});

test('backup emails link to Backups at a verified .local address', () => {
  const managementOrigin = 'https://waitron.local';
  for (const facts of [overdue, resumed]) {
    const submitted = {...common, locale: 'en-GB', class: 'box_alert', facts: {...facts, backupsUrl: 'https://waitron.local/backup'}};
    const {text, html} = relayTemplate({...relayBody(JSON.stringify(submitted), true), managementOrigin});
    assert.ok(text.endsWith('\n\nOpen Backups: https://waitron.local/backup'), text);
    checkBackupLink(html, 'https://waitron.local/backup', 'Open Backups');
  }
});

const longestOrigin = `https://${`${'a'.repeat(63)}.`.repeat(3)}${'b'.repeat(48)}.test`;

test('backup emails link to Backups at the longest verified address', () => {
  const managementOrigin = longestOrigin;
  assert.equal(managementOrigin.length, 253);
  assert.equal(new URL(managementOrigin).origin, managementOrigin);
  const link = managementOrigin + '/backup';
  for (const facts of [overdue, resumed]) {
    const submitted = {...common, locale: 'en-GB', class: 'box_alert', facts: {...facts, backupsUrl: link}};
    const {text, html} = relayTemplate({...relayBody(JSON.stringify(submitted), true), managementOrigin});
    assert.ok(text.endsWith(`\n\nOpen Backups: ${link}`), text);
    checkBackupLink(html, link, 'Open Backups');
  }
});

test('the daily report links to its page at the longest verified address', () => {
  const report = dailyReportTotals({...common, locale: 'en-GB', token: ''});
  const salesUrl = longestOrigin + '/sales/daily-report/2026-11-29';
  const body = relayBody(JSON.stringify({...report, facts: {...report.facts, salesUrl}}), true);
  assert.ok(relayTemplate({...body, managementOrigin: longestOrigin}).text.includes(salesUrl));
});

test('backup emails refuse a link that is not the Backups page at the verified address', () => {
  const render = (facts: object) => relayTemplate({
    ...relayBody(JSON.stringify({...common, locale: 'en-GB', class: 'box_alert', facts}), true),
    managementOrigin: 'https://manage.example.test',
  });
  for (const facts of [overdue, resumed]) {
    for (const link of ['https://unverified.example.test/backup', 'https://manage.example.test/', backupsUrl + '/',
      backupsUrl + '?extra=1', backupsUrl + '#extra', 'http://manage.example.test/backup', 'https://user@manage.example.test/backup',
      'javascript:alert(1)', '/backup', '', null, `https://${'a'.repeat(260)}/backup`]) {
      assert.throws(() => render({...facts, backupsUrl: link}), {code: 'invalid_message'}, String(link));
    }
  }
  assert.throws(() => render({code: 'storage.space_low', backupsUrl}), {code: 'invalid_message'});
});

const hoursOrigin = 'https://manage.example.test';
const attendance = {class: 'attendance_question', facts: {businessDay: '2026-01-02', missing: 'both'}};
const hours = {class: 'monthly_hours_reminder', facts: {
  periodStart: '2026-01-01', scheduledCloseAt: '2026-01-02T00:15:00Z', count: 2, hoursUrl: hoursOrigin + '/hours',
}};
const paidAlerts = [
  [{code: 'start.unplanned_stop', lastRunningAt: '2026-01-02T00:15:00Z', lastRunningOffsetMinutes: 60},
    /last running at 02\/01\/2026 01:15.*power cut/s, /en marcha fue el 02\/01\/2026 01:15.*corte de luz/s],
  [{code: 'start.shutdown_paused', errorCode: 'backup.destination_timed_out'}, /could not finish checking the final backup.*Box status/s, /comprobación de la última copia de seguridad.*no terminó.*Estado del servidor/s],
  [{code: 'start.shutdown_upload_stalled'}, /final backup upload.*paused shutdown/i, /enviar la última copia.*pausó el apagado/i],
  [{code: 'start.selling_unconfirmed'}, /could not confirm.*main box/s, /no pudo confirmar.*seguía siendo el principal/s],
  [{code: 'venue.bank_account_changed', editorName: 'Ana <admin>', previousAccount: null,
    newAccount: 'ES91 •••• •••• •••• •••• 1234 (A & B)', changedAt: '2026-01-02T00:15:00Z', changedAtOffset: -240},
    /Ana <admin>.*01\/01\/2026 20:15.*ES91/s, /Ana <admin>.*01\/01\/2026 20:15.*ES91/s],
] as const;

function renderPaid(notice: {class: string; facts: unknown}, locale = 'en-GB') {
  const submitted = {...common, locale, ...notice};
  const body = relayBody(JSON.stringify(submitted), true) as RelayBody;
  assert.deepEqual(body, submitted);
  return relayTemplate({...body, managementOrigin: hoursOrigin});
}

for (const [locale, missing, action] of [
  ['ca-ES', 'ni l’entrada ni la sortida', 'Obre Hores'],
  ['ca-ES-valencia', 'ni l’entrada ni l’eixida', 'Obri Hores'],
  ['gl-ES', 'a entrada e a saída', 'Abre Horas'],
  ['es-ES', 'la entrada y la salida', 'Abre Horas'],
  ['en-GB', 'clock in or out', 'Open Hours'],
] as const) {
  test(`attendance and hours use the venue templates in ${locale}`, () => {
    const question = renderPaid(attendance, locale);
    const reminder = renderPaid(hours, locale);
    for (const [mail, words] of [[question, missing], [reminder, action]] as const) {
      assert.ok(mail.html?.includes(`lang="${locale}"`));
      assert.ok(mail.html?.includes(words));
      assert.ok(mail.text.includes(words));
    }
    assert.ok(reminder.text.startsWith('Cafe Norte\n\n'));
    assert.ok(reminder.text.endsWith(`\n\n${action}\n${hoursOrigin}/hours`));
  });
}

for (const [locale, stop, upload, start, bank, paused] of [
  ['ca-ES', 'aturat sense avisar', 'interromput l’enviament', 'ha arrencat', 'canviat el compte bancari', 'Apagada en pausa'],
  ['ca-ES-valencia', 'aturat sense avisar', 'interromput l’enviament', 'ha arrancat', 'canviat el compte bancari', 'Apagada en pausa'],
  ['gl-ES', 'detívose sen aviso', 'Detívose o envío', 'arrancou sen confirmar se seguía a ser o principal', 'Cambiouse a conta bancaria', 'Apagado en pausa'],
] as const) {
  test('startup, shutdown and bank alerts use the venue language in ' + locale, () => {
    for (const [facts] of paidAlerts) {
      const phrase = {
        'start.shutdown_paused': paused,
        'start.unplanned_stop': stop, 'start.shutdown_upload_stalled': upload,
        'start.selling_unconfirmed': start, 'venue.bank_account_changed': bank,
      }[facts.code];
      const mail = renderPaid({class: 'box_alert', facts}, locale);
      assert.ok(mail.subject.includes(phrase), mail.subject);
      assert.ok(mail.text.startsWith('Cafe Norte\n\n'));
      assert.ok(mail.html?.includes('lang="' + locale + '"'));
    }
  });
}

test('paid notices render their declared facts in both languages', () => {
  for (const [locale, en] of [['en-GB', true], ['es-ES', false]] as const) {
    assert.match(renderPaid(attendance, locale).text,
      en ? /2 Jan 2026 at Cafe Norte, you did not clock in or out/s : /2 ene 2026, en Cafe Norte, faltó fichar la entrada y la salida/s);
    const renderedHours = renderPaid(hours, locale);
    assert.match(renderedHours.text, en ? /2 issues are open. Hours for January 2026/s : /2 asuntos pendientes. Las horas de enero de 2026/s);
    assert.match(renderedHours.text, en ? /close on 1 Jan 2026 19:15 GMT-5\./ : /se cierran el 1 ene 2026 19:15 GMT-5\./);
    assert.ok(renderedHours.html?.includes('href="https://manage.example.test/hours"'));
    for (const [facts, english, spanish] of paidAlerts) {
      const rendered = renderPaid({class: 'box_alert', facts}, locale);
      assert.match(rendered.text, en ? english : spanish);
      if (facts.code === 'start.shutdown_paused') {
        assert.match(rendered.html!, en ? english : spanish);
        for (const part of [rendered.text, rendered.html!]) assert.ok(!part.includes(facts.errorCode));
      }
      if (facts.code === 'venue.bank_account_changed') {
        assert.match(rendered.text, en ? /\n\nBefore: none\nNow: ES91/ : /\n\nAntes: ninguna\nAhora: ES91/);
        assert.match(rendered.html!, en ? />Now<\/th><td [^>]+>ES91/ : />Ahora<\/th><td [^>]+>ES91/);
        assert.match(rendered.html!, /Ana &lt;admin&gt;.*A &amp; B/s);
      }
    }
  }
});

test('only the new templates and alert codes require paid relay', () => {
  const isPaid = (notice: {class: string; facts: unknown}) =>
    paidRelayMessage(relayBody(JSON.stringify({...common, locale: 'en-GB', ...notice}), true) as RelayBody);
  const paid = [attendance, hours, {class: 'collection_ready', locale: 'en', facts: {orderNumber: 42}},
    ...paidAlerts.map(([facts]) => ({class: 'box_alert', facts}))];
  for (const notice of paid) {
    assert.equal(isPaid(notice), true, JSON.stringify(notice));
  }
  const free = [
    warning, security, {...role, facts: {...role.facts, builtInKey: 'manager'}},
    {class: 'certificate_reminder', facts: {stage: 'expired', date: '2026-01-02'}},
    ...[
      {code: 'storage.space_low'}, {code: 'storage.disk_full'},
      {code: 'backup.archives_deleted', count: 1, date: '2026-01-02', lastDate: '2026-01-02'},
      {code: 'backup.run_stopped', neededBytes: 2, availableBytes: 1},
      {code: 'upgrade.rolled_back', fromVersion: '1.2.3', toVersion: '1.3.0'}, clock, overdue, resumed, downloaded,
    ].map(facts => ({class: 'box_alert', facts})),
  ];
  for (const notice of free) assert.equal(isPaid(notice), false, JSON.stringify(notice));
});

test('a masked account can still name a bank with a year in its label', () => {
  const facts = {...paidAlerts[4][0], newAccount: 'ES91 •••• •••• •••• •••• 1234 (Caja Rural 2024 Oficina principal)'};
  assert.match(renderPaid({class: 'box_alert', facts}).text, /Caja Rural 2024 Oficina principal/);
});

test('monthly reminders reach the closing month at the longest verified address', () => {
  const hoursUrl = longestOrigin + '/hours/month/2026-01';
  const submitted = {...common, locale: 'en-GB', ...hours, facts: {...hours.facts, hoursUrl}};
  const body = relayBody(JSON.stringify(submitted), true);
  assert.ok(relayTemplate({...body, managementOrigin: longestOrigin}).text.endsWith(hoursUrl));
});

test('monthly reminders link to the month being closed on the accepted Dashboard', () => {
  const render = (hoursUrl: string) => renderPaid({...hours, facts: {...hours.facts, periodStart: '2025-12-01', hoursUrl}});
  const link = hoursOrigin + '/hours/month/2025-12';
  const reminder = render(link);
  assert.ok(reminder.text.endsWith(link));
  assert.ok(reminder.html?.includes(`href="${link}"`));
  for (const other of [hoursOrigin + '/hours/month/2026-01', 'https://elsewhere.example.test/hours/month/2025-12', link + '?extra=1']) {
    assert.throws(() => render(other), {code: 'invalid_message'});
  }
});

test('paid notices reject misplaced links and malformed facts', () => {
  assert.throws(() => renderPaid({...hours, facts: {...hours.facts, hoursUrl: 'https://elsewhere.example.test/hours'}}),
    {code: 'invalid_message'});
  assert.throws(() => renderPaid({...hours, facts: {...hours.facts, hoursUrl: hoursOrigin + '/hours?extra=1'}}),
    {code: 'invalid_message'});
  const invalid = [
    {...attendance, facts: {...attendance.facts, missing: 'unknown'}},
    {...hours, facts: {...hours.facts, scheduledCloseAt: '2026-02-30T00:15:00Z'}},
    {...hours, facts: {...hours.facts, count: 0}},
    {class: 'box_alert', facts: {...paidAlerts[0][0], lastRunningOffsetMinutes: 841}},
    {class: 'box_alert', facts: {...paidAlerts[1][0], errorCode: 'line\nbreak'}},
    {class: 'box_alert', facts: {...paidAlerts[2][0], text: 'extra'}},
    {class: 'box_alert', facts: {...paidAlerts[4][0], changedAtOffset: 0.5}},
    {class: 'box_alert', facts: {...paidAlerts[4][0], newAccount: 'ES91 0000 0000 0000 0000 1234'}},
    ...['ES91 •••• •••• •••• •••• 1234 (ES9100000000000000001234)',
      'ES91 •••• •••• •••• •••• 1234 (ES91 0000 0000 0000 0000 1234)',
      'ES91 •••• •••• •••• •••• 1234 (ES91.0000.0000.0000.0000.1234)',
      'ES91 •••• •••• •••• •••• 1234 (ES91/0000/0000/0000/0000/1234)',
      'ES91 •••• •••• •••• •••• 1234 (ES９１/００００/００００/００００/００００/１２３４)',
      'ES91 •••••••••••••••• 1234', 'ES91 •123 4',
    ].map(newAccount => ({class: 'box_alert', facts: {...paidAlerts[4][0], newAccount}})),
  ];
  for (const notice of invalid) {
    assert.throws(() => relayBody(JSON.stringify({...common, locale: 'en-GB', ...notice}), true), RelayMessageError);
  }
});

test('paid report renders only the five signed totals and the verified dated link', () => {
 const body = dailyReportTotals({...common, locale: 'en-GB', token: ''});
 const managementOrigin = 'https://manage.example.test';
 const link = managementOrigin + '/sales/daily-report/2026-11-29';
 const rendered = relayTemplate({...body, facts: {...body.facts, salesUrl: link}, managementOrigin});
 assert.equal(rendered.subject, 'Sales & takings · 29 Nov 2026');
 assert.equal(rendered.text.trim(), [
  'Cafe Norte', 'Sales & takings', '29 Nov 2026', 'Total including VAT', '€12.10', '',
  'Bills closed  3 · €12.00', 'Payments received  €10.00', 'Tips  €0.25',
  'Deferred payments  €1.00', '', 'View full report:', link,
 ].join('\n'));
 assert.match(rendered.html!, /href="https:\/\/manage\.example\.test\/sales\/daily-report\/2026-11-29"/);
});

test('daily report names missing orders between gross and closed bills in both formats', () => {
 const managementOrigin = 'https://manage.example.test';
 for (const [locale, gross, closed, single, multiple, seven] of [
  ['en-GB', '€12.10', 'Bills closed', 'order 42', 'orders 2 and 4', 'orders 2, 4, 6, 8 and 3 more'],
  ['es', '12,10 €', 'Cuentas cerradas', 'el pedido 42', 'los pedidos 2 y 4', 'los pedidos 2, 4, 6, 8 y 3 más'],
  ['es-ES', '12,10 €', 'Cuentas cerradas', 'el pedido 42', 'los pedidos 2 y 4', 'los pedidos 2, 4, 6, 8 y 3 más'],
 ] as const) {
  const body = dailyReportTotals({...common, locale, token: ''});
  for (const [numbers, more, orders] of [[[42], 0, single], [[2, 4], 0, multiple], [[2, 4, 6, 8], 3, seven]] as const) {
   const facts = {...body.facts, stuckOrders: {numbers: [...numbers], more}};
   const rendered = relayTemplate({...body, facts, managementOrigin});
   const line = locale === 'en-GB'
    ? `The box could not close ${orders} at the end of the day. These totals may leave out some or all of ${more || numbers.length > 1 ? 'them' : 'it'}.`
    : `El servidor no pudo cerrar ${orders} al final del día. Puede que estos totales no incluyan una parte ${numbers.length === 1 ? 'del pedido o el pedido entero' : 'de los pedidos o los pedidos enteros'}.`;
   for (const output of [rendered.text, rendered.html!]) {
    assert.ok(output.includes(gross) && output.indexOf(gross) < output.indexOf(line), line);
    assert.ok(output.indexOf(line) < output.indexOf(closed));
   }
  }
 }
});

test('daily report warns about missing orders in the selected staff language', () => {
 for (const [locale, title, warning] of [
  ['ca-ES', 'Vendes i cobraments', 'Pot ser que aquests totals no incloguin una part de la comanda o la comanda sencera.'],
  ['ca-ES-valencia', 'Vendes i cobraments', 'Pot ser que estos totals no incloguen una part de la comanda o la comanda sencera.'],
  ['gl-ES', 'Vendas e cobramentos', 'Pode que estes totais non inclúan unha parte do pedido ou o pedido enteiro.'],
 ] as const) {
  const body = dailyReportTotals({...common, locale, token: ''});
  const facts = {...body.facts, stuckOrders: {numbers: [42], more: 0}};
  const rendered = relayTemplate({...body, facts, managementOrigin: 'https://manage.example.test'});
  assert.ok(rendered.subject.startsWith(title + ' · '));
  assert.ok(rendered.html!.includes('lang="' + locale + '"'));
  for (const output of [rendered.text, rendered.html!]) {
   assert.ok(output.includes('42') && output.includes(warning));
   assert.ok(output.includes(facts.salesUrl));
  }
 }
});

test('Spanish report requires the verified origin and business day', () => {
 const body = dailyReportTotals({...common, locale: 'es-ES', token: ''});
 const managementOrigin = 'https://manage.example.test';
 const path = '/sales/daily-report/2026-11-29';
 const render = (salesUrl: string) => relayTemplate({...body, facts: {...body.facts, salesUrl}, managementOrigin});
 const rendered = render(managementOrigin + path);
 assert.equal(rendered.subject, 'Ventas y recaudación · 29 nov 2026');
 assert.match(rendered.text, /Pagos recibidos  10,00/);
 assert.match(rendered.text, /Cuentas cerradas  3 · 12,00/);
 assert.match(rendered.text, /Ver informe completo:\nhttps:/);
 assert.match(rendered.html!, /<strong[^>]*>12,10 €<\/strong>/);
 assert.match(rendered.html!, /<tr><th[^>]*>Propinas<\/th><td[^>]*>0,25 €<\/td><\/tr>/);
 for (const url of [managementOrigin + '/sales', 'https://unverified.example.test' + path,
  managementOrigin + '/sales/daily-report/2026-11-30', managementOrigin + path + '?extra=1',
  managementOrigin + path + '#extra']) {
  assert.throws(() => render(url), {message: 'relay_unavailable'}, url);
 }
});

for (const [locale, verb] of [['en-GB', 'uses your name'], ['es-ES', 'trata su nombre']] as const) {
 test('invoice names the company in the notice and keeps the trading name as sender in ' + locale, () => {
  const {body, detached} = invoice({...common, locale, displayName: 'La Buena', token: ''});
  const privacy = {...body.facts.privacy, issuerName: 'Charcutería La Buena SL'};
  const rendered = relayTemplate({...body, facts: {...body.facts, privacy}, detached, managementOrigin: 'https://manage.example.test'});
  assert.match(rendered.text, /^La Buena\n/);
  assert.ok(rendered.html!.includes('La Buena<'));
  for (const part of [rendered.text, rendered.html!]) assert.ok(part.includes('Charcutería La Buena SL ' + verb));
 });
}

test('a cancelled collection order explains the card refund before the correction', () => {
 for (const [locale, title, sentence] of [
  ['en-GB', 'Your order 42 was cancelled', '€2.00 refunded to your card.'],
  ['es-ES', 'Tu pedido 42 se ha cancelado', 'Se han devuelto 2,00 € a tu tarjeta.'],
  ['ca-ES', 'La teva comanda 42 s’ha cancel·lat', 'S’han retornat 2,00 € a la teva targeta.'],
  ['ca-ES-valencia', 'La teua comanda 42 s’ha cancel·lat', 'S’han retornat 2,00 € a la teua targeta.'],
  ['gl-ES', 'O teu pedido 42 foi cancelado', 'Devolvéronse 2,00 € á túa tarxeta.'],
 ] as const) {
  const {body, detached} = invoice({...common, locale, token: ''});
  const facts = {...body.facts, invoiceType: 'R5' as const, total: '-2.00', cancellation: {number: 42, amount: '2.00'}};
  const rendered = relayTemplate({...body, facts, detached, managementOrigin: 'https://manage.example.test'});
  assert.ok(rendered.html!.includes('lang="' + locale + '"'));
  for (const part of [rendered.text, rendered.html!]) {
   const output = part.replaceAll('\u00a0', ' ');
   assert.ok(output.includes(title) && output.indexOf(title) < output.indexOf(sentence), title);
   assert.ok(output.indexOf(sentence) < output.indexOf('A/1'));
  }
 }
});

test('only corrections accept a collection number and refund, without extra wording', () => {
 const {body} = invoice({...common, locale: 'en-GB', token: ''});
 const valid = {number: 42, amount: '2.00'};
 for (const cancellation of [valid, {...valid, number: 0}, {...valid, amount: '-1'}, {...valid, message: 'extra'}]) {
  const facts = {...body.facts, invoiceType: cancellation === valid ? 'F1' : 'R5', cancellation};
  assert.throws(() => relayBody(JSON.stringify({...body, facts}), true), RelayMessageError);
 }
});

test('short and US English invoice requests retain English labels and their language tag', () => {
 for (const locale of ['en', 'en-US']) {
  const {body, detached} = invoice({...common, locale, token: ''});
  const rendered = relayTemplate({...body, detached, managementOrigin: 'https://manage.example.test'});
  assert.equal(rendered.subject, 'Invoice A/1 · DUPLICATE');
  assert.ok(rendered.html!.includes('lang="' + locale + '"'));
 }
});

test('invoice admission rejects blank or invalid company names', () => {
 const {body} = invoice({...common, locale: 'en-GB', token: ''});
 for (const issuerName of ['   ', 'Company\nSL', 'a'.repeat(201), null]) {
  const privacy = {...body.facts.privacy, issuerName};
  assert.throws(() => relayBody(JSON.stringify({...body, facts: {...body.facts, privacy}}), true), RelayMessageError);
 }
});

test('invoice renders the Spanish copy, duplicate and privacy notice with the signed PDF', () => {
 const {body, detached} = invoice({...common, locale: 'es-ES', token: ''});
 const rendered = relayTemplate({...body, detached, managementOrigin: 'https://manage.example.test'});
 assert.equal(rendered.subject, 'Factura A/1 · DUPLICADO');
 assert.match(rendered.text, /^Cafe Norte\nFactura A\/1 · DUPLICADO\nTotal\n12,34 €/);
 assert.match(rendered.html!, /Factura A\/1&nbsp; <span[^>]*>DUPLICADO<\/span>/);
 assert.match(rendered.html!, /<strong[^>]*>12,34 €<\/strong>/);
 assert.match(rendered.html!, /href="mailto:privacy@example.test"/);
 assert.match(rendered.html!, /href="https:\/\/privacy.example.test"/);
 assert.match(rendered.text, /Cafe Norte trata su nombre/);
 assert.match(rendered.text, /Agencia Tributaria/);
 assert.match(rendered.text, /privacy@example\.test/);
 assert.deepEqual(rendered.attachments, [{filename: 'A-1.pdf', contentType: 'application/pdf',
  content: Buffer.from('%PDF-1.7 synthetic attachment')}]);
});

test('privacy contact punctuation stays in the mailbox and outside the next link', () => {
 const {body, detached} = invoice({...common, locale: 'en-GB', token: ''});
 const privacy = {...body.facts.privacy, privacyEmail: 'desk?cc=x&y@example.test'};
 const rendered = relayTemplate({...body, facts: {...body.facts, privacy}, detached, managementOrigin: 'https://manage.example.test'});
 assert.ok(rendered.html!.includes('href="mailto:desk%3Fcc%3Dx%26y@example.test"'));
 assert.ok(rendered.text.endsWith('desk?cc=x&y@example.test, https://privacy.example.test'));
});

test('a full correction shows a single privacy contact but a simplified correction omits it', () => {
 const {body, detached} = invoice({...common, locale: 'en-GB', token: ''});
 const privacy = {privacyEmail: 'desk@example.test', privacyNoticeUrl: null, taxRecord: false};
 const render = (invoiceType: 'R1' | 'R5') => relayTemplate({...body, facts: {...body.facts, privacy, invoiceType},
  detached, managementOrigin: 'https://manage.example.test'});
 const full = render('R1'), simplified = render('R5');
 assert.ok(full.text.endsWith('more information: desk@example.test'));
 assert.doesNotMatch(full.text + full.html, /Tax Agency/);
 assert.doesNotMatch(simplified.text + simplified.html, /Data protection|desk@example\.test/);
});

test('the summary keeps the venue label on one line and escapes it in HTML', () => {
 const body = dailyReportTotals({...common, displayName: 'Cafe\u2028North & Bar', locale: 'en-GB', token: ''});
 const rendered = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
 assert.ok(rendered.text.startsWith('Cafe North & Bar\n'));
 assert.ok(rendered.html?.includes('Cafe North &amp; Bar<'));
});

test('invoice numbers refuse text direction controls in the subject', () => {
 const {body, detached} = invoice({...common, locale: 'en-GB', token: ''});
 const altered = {...body, facts: {...body.facts, invoiceNumber: 'A\u202e/1'}};
 assert.throws(() => relayTemplate({...altered, detached, managementOrigin: 'https://manage.example.test'}), RelayMessageError);
});

test('a stored order link is formatted only in the exact order address shape', () => {
 const {body, detached} = invoice({...common, displayName: 'Cafe & Bar', locale: 'en-GB', token: ''});
 const render = (link?: {orderUrl: unknown}) => relayTemplate({...body, facts: {...body.facts, ...link}, detached,
  managementOrigin: 'https://manage.example.test'});
 const plain = render(), address = 'https://cafe.example.test/_order/o/';
 assert.deepEqual(Object.keys(plain), ['subject', 'text', 'html', 'attachments']);
 assert.doesNotMatch(plain.html!, /View order/);
 assert.doesNotMatch(plain.text, /View order/);
 assert.match(plain.html!, /Cafe &amp; Bar<\/h2>/);
 for (const size of [16, 512]) {
  const orderUrl = address + 'k'.repeat(size), linked = render({orderUrl});
  assert.equal(linked.text, plain.text.replace('\n\nData protection', '\n\nView order:\n' + orderUrl + '\n\nData protection'));
  assert.ok(linked.html!.includes('href="' + orderUrl + '"'));
  assert.match(linked.html!, /Cafe &amp; Bar<\/h2>.*€12\.34.*View order.*Data protection/s);
 }
 for (const orderUrl of [address + 'k'.repeat(15), address + 'k'.repeat(513), address + 'k'.repeat(16) + '"',
  address + 'k'.repeat(16) + '\n', 'http' + address.slice(5) + 'k'.repeat(16), 42, null]) {
  assert.deepEqual(render({orderUrl}), plain, String(orderUrl));
 }
});

test('Spanish security notices translate passkeys', () => {
  for (const change of Object.keys(securityChanges)) {
    const body = relayBody(JSON.stringify({...common, locale: 'es', ...security, facts: {change, at}}), true);
    const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    assert.equal(mail.subject, 'Cambió la seguridad de tu cuenta');
    assert.doesNotMatch(mail.text, /\bpasskeys?\b/i);
  }
});

test('the original simplified invoice omits the copy badge and personal details', () => {
 const {body, detached} = invoice({...common, locale: 'en-GB', token: ''});
 const original = relayTemplate({...body, facts: {...body.facts, duplicate: false, invoiceType: 'F2'},
  detached, managementOrigin: 'https://manage.example.test'});
 assert.equal(original.subject, 'Simplified invoice A/1');
 assert.match(original.html!, /Simplified invoice A\/1<\/h3>/);
 assert.doesNotMatch(original.html! + original.text, /duplicate|privacy|Data protection/i);
});

test('Ready highlights the pickup number in the guest language', () => {
 for (const [locale, label, title] of [
  ['en', 'Your number', 'Your order is ready'], ['es', 'Tu número', 'Tu pedido está listo'],
  ['ca', 'El teu número', 'La teva comanda està a punt'], ['gl', 'O teu número', 'O teu pedido está listo'],
  ['en-GB', 'Your number', 'Your order is ready'], ['es-ES', 'Tu número', 'Tu pedido está listo'],
  ['ca-ES', 'El teu número', 'La teva comanda està a punt'], ['gl-ES', 'O teu número', 'O teu pedido está listo'],
  ['ca-ES-valencia', 'El teu número', 'La teua comanda està a punt'],
 ] as const) {
  const ready = relayTemplate({...common, version: 2, class: 'collection_ready', locale,
   facts: {orderNumber: 42}, managementOrigin: 'https://manage.example.test'});
  assert.ok(ready.html!.includes('lang="' + locale + '"'));
  assert.ok(ready.html!.includes('>' + title + '</h3>'));
  assert.match(ready.subject, /42/);
  assert.equal(ready.text, ready.subject + '\nCafe Norte');
  assert.ok(ready.html?.includes(label + '<br><strong'));
  assert.match(ready.html!, />42<\/strong>/);
 }
});

test('negative corrections and takings use a minus sign kept with the amount', () => {
 const managementOrigin = 'https://manage.example.test';
 const {body, detached} = invoice({...common, locale: 'es-ES', token: ''});
 const correction = relayTemplate({...body, detached, managementOrigin,
  facts: {...body.facts, invoiceType: 'R1', total: '-12.34'}});
 assert.ok(correction.text.includes('−12,34 €'));
 assert.ok(correction.html!.includes('>−12,34 €</strong>'));
 const report = dailyReportTotals({...common, locale: 'en-GB', token: ''});
 report.facts.totals.received = '-10.00';
 const takings = relayTemplate({...report, managementOrigin});
 assert.ok(takings.text.includes('Payments received  −\u2060€10.00'));
 assert.ok(takings.html!.includes('>−\u2060€10.00</td>'));
});

test('invoice handoff verifies the inline logo and halves its dimensions', () => {
 const {body, detached} = invoice({...common, locale: 'en', token: ''});
 const {proof, logo} = invoiceLogo();
 const mail = {...body, logo: proof, detached: {...detached, logo}, managementOrigin: 'https://manage.example.test'};
 const rendered = relayTemplate(mail);
 assert.match(rendered.html!, /src="cid:logo@waitron" alt="" width="223" height="35"/);
 assert.match(rendered.text, /^Cafe Norte\n/);
 assert.equal(rendered.attachments![1]!.cid, 'logo@waitron');
 assert.deepEqual(rendered.attachments![1]!.content, Buffer.from(logo, 'base64'));
 assert.throws(() => relayTemplate({...mail, detached: {...detached, logo: invoiceLogo(446).logo}}), RelayMessageError);
});

test('Booking accepts only signed guest facts, including an optional plain decline reason', () => {
  const facts = {guestName: 'Alex', businessDay: '2026-01-01', arrival: at, party: 1, holdMinutes: 0,
    venueAddress: '', venuePhone: ''};
  const parse = (extra: object, kind = 'booking_declined', locale = 'ca') =>
    relayBody(JSON.stringify({...common, locale, class: kind, facts: {...facts, ...extra}}), true);
  assert.ok(paidRelayMessage(parse({message: 'x'.repeat(200)})));
  assert.ok(paidRelayMessage(parse({guestName: ''}, 'booking_confirmed')));
  for (const extra of [{guestName: 1}, {phone: '123'}, {email: common.recipient}, {allergies: 'nuts'},
    {party: 0}, {party: 1.5}, {holdMinutes: -1}, {businessDay: '2026-02-29'}, {arrival: 'today'},
    {until: at}, {changeUntil: 'today'}, {area: 1}, {message: 'x'.repeat(201)}, {message: 42},
    {bookingUrl: 'https://a.test/_book/cafe'}, {bookAgainUrl: 'https://a.test/_book/b/1234567890123456'},
    {bookingUrl: 'http://a.test/_book/b/1234567890123456'}, {bookingUrl: 'https://a.test/_book/b/short'},
    {bookAgainUrl: 'https://a.test/_book/cafe?redirect=1'}, {venueAddress: '🎂'.repeat(1024)}]) {
    assert.throws(() => parse(extra), RelayMessageError, JSON.stringify(extra));
  }
  assert.throws(() => parse({message: 'no'}, 'booking_changed'), RelayMessageError);
  assert.throws(() => parse({}, 'booking_other'), RelayMessageError);
  assert.throws(() => parse({}, 'booking_requested', 'eu'), RelayMessageError);
});

test('Booking cleans the name for both copies without refusing the email', () => {
  for (const [guestName, shown] of [
    ['M.ª José', 'M.ª José'],
    ['D.º Luis', 'D.º Luis'],
    ['Ana/Luis', 'Ana Luis'],
    ['J.Smith' + '\u202e\n www.Example.org/a', 'J. Smith Example. org a'],
    ['casino365.com ana@mail2.com', 'casino365. com ana@mail2. com'],
    ['wwwwww..365.com', 'www. 365. com'],
    ['cafe\u0301.test', 'cafe\u0301. test'],
    ['https://café.test', 'httpscafé. test'],
    ['😀'.repeat(101), '😀'.repeat(100)],
    ['\u202e/', ''],
  ] as const) {
    const facts = {guestName, businessDay: '2026-01-01', arrival: at, party: 1, holdMinutes: 0,
      venueAddress: '', venuePhone: ''};
    const body = relayBody(JSON.stringify({...common, locale: 'en', class: 'booking_confirmed', facts}), true);
    const mail = relayTemplate({...body, managementOrigin: 'https://manage.example.test'});
    for (const copy of [mail.html!, mail.text]) {
      assert.ok(copy.includes(shown), shown);
      if (shown !== guestName) assert.ok(!copy.includes(guestName));
      assert.doesNotMatch(copy, /\u202e/);
    }
  }
});
