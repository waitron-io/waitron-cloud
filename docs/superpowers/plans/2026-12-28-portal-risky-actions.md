# Portal risky actions: implementation plan

## Reuse search

`rg 'openAction|actionProof|wt-form-actions|reread' apps/portal/src` found the backup deletion check (share it with the confirmation window), the existing identity controller (use unchanged), and the list reads (extend to ignore older replies). Keep backup deletion's own window because it names the backup. Reuse the passkey browser fixture and the controller tests for delayed replies.

**Current design** — The owner answered “y” on 28 December for the portal layout design in the spec below. Use Asking for the code, Account settings and Business ahead of the portal board. The watcher set the four deliveries on 29 December at 07:32.

**Pieces used** — Use the dialog, buttons, code input and form errors in `action-window.ts`, the identity check shared with `backup-delete-window.ts`, the method lists in `passkey-screen.ts` and `authenticator-screen.ts`, and the existing words in `locale.ts`.

## Delivery order

Run task 10 for each delivery with its own guide changes, pictures and accessibility checks. Keep at most two pull requests open. Run sign-in-session-race whenever app.ts changes. The required-enrollment test presses Confirm and keeps its checks. Keep #1849's wait for recovery codes on activation and regeneration.

### PR 1

Tasks 1–3. Confirm removals and replacement codes. Correct the close comment. Controller tests deliver an old load after a new read. The browser loses both removal and list replies, then checks the cancelled setup disappears and removal is reported without a second write. The window tests own methods, expiry, languages, themes and widths.

Land-check:
product: 420-520
tests: 1040-1200
files:
- apps/portal/src/action-window.ts
- apps/portal/src/app.ts
- apps/portal/src/authenticator-controller.ts
- apps/portal/src/authenticator-screen.ts
- apps/portal/src/backup-delete-window.ts
- apps/portal/src/locale.ts
- apps/portal/src/owner-transfer-controller.ts
- apps/portal/src/passkey-controller.ts
- apps/portal/src/passkey-screen.ts
- apps/portal/src/screens.ts
- apps/portal/src/styles.css
- apps/portal/test/accessibility.test.ts
- apps/portal/test/account-action-proof-browser.test.ts
- apps/portal/test/account-recovery-codes-browser.test.ts
- apps/portal/test/account-security-cooldown-browser.test.ts
- apps/portal/test/action-window-browser.test.ts
- apps/portal/test/action-window-button.ts
- apps/portal/test/authenticator-browser.test.ts
- apps/portal/test/authenticator-controller.test.ts
- apps/portal/test/authenticator-refresh-browser.test.ts
- apps/portal/test/authenticator-refusal-browser.test.ts
- apps/portal/test/owner-transfer-controller.test.ts
- apps/portal/test/passkey-browser.test.ts
- apps/portal/test/passkey-refusal-browser.test.ts
- apps/portal/test/passkey-removal-reconciliation-browser.test.ts
- apps/portal/test/passkey-remove-password-browser.test.ts
- apps/portal/test/passkey-retained-list-browser.test.ts
- apps/portal/test/required-enrollment-browser.test.ts
- apps/portal/test/sign-in-session-race.test.ts
- docs/authenticator-app.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-portal-risky-actions.md
- docs/superpowers/specs/2026-12-28-portal-layout-design.md

### PR 2

Task 6 and venue removal from task 7. Rebase for #1858 before editing the venue and alert screens.

Land-check:
product: 150-280
tests: 200-400
files:
- apps/portal/src/action-window.ts
- apps/portal/src/app.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/locale.ts
- apps/portal/src/owner-transfer-controller.ts
- apps/portal/src/owner-transfer-screen.ts
- apps/portal/test/accessibility.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/action-window-browser.test.ts
- apps/portal/test/installation-pending-browser.test.ts
- apps/portal/test/installation-stop-browser.test.ts
- apps/portal/test/owner-transfer-browser.test.ts
- apps/portal/test/owner-transfer-controller.test.ts
- docs/cloud-signup-implementation.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-portal-risky-actions.md

### PR 3

Tasks 4 and 5. Finish setup and credential changes in place.

Land-check:
product: 120-230
tests: 200-400
files:
- apps/portal/src/account-security-controller.ts
- apps/portal/src/account-security-screen.ts
- apps/portal/src/action-window.ts
- apps/portal/src/app.ts
- apps/portal/src/authenticator-screen.ts
- apps/portal/src/locale.ts
- apps/portal/src/passkey-screen.ts
- apps/portal/test/account-action-proof-browser.test.ts
- apps/portal/test/account-password-stale-browser.test.ts
- apps/portal/test/account-security-browser.test.ts
- apps/portal/test/account-security-controller.test.ts
- apps/portal/test/account-security-cooldown-browser.test.ts
- apps/portal/test/authenticator-app-links-browser.test.ts
- apps/portal/test/authenticator-code-*-browser.test.ts
- apps/portal/test/authenticator-required-browser.test.ts
- apps/portal/test/passkey-enrollment-*-browser.test.ts
- docs/authenticator-app.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-portal-risky-actions.md

### PR 4

Remaining task 7, then tasks 8 and 9. F31 and F32 move to D814.

**29 December update.** The watcher cleared up to 285 product lines at 15:05.
At 19:51 the watcher dropped task 9. Keep the two buttons where they are and
hide the email option when it cannot authorise the action. The four customer
pages get their own verification windows in a separate change.
At 20:27 the watcher cleared one round for the two Claude reports and Lane P’s
M1–M9 within tasks 7 and 8. Keep focus where the person has moved it.
At 21:28 the watcher cleared the final corrections to Remote access focus,
the interrupted request message, the passkey check row and the dated audit.
The ranges below include those fixes.

Land-check:
product: 80-440
tests: 100-500
files:
- apps/portal/src/screens.ts
- apps/portal/src/*-screen.ts
- apps/portal/src/passkey-controller.ts
- apps/portal/src/authenticator-controller.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/app.ts
- apps/portal/src/locale.ts
- apps/portal/src/remote-controller.ts
- apps/portal/src/account-businesses-controller.ts
- apps/portal/src/account-security-controller.ts
- apps/portal/src/billing-controller.ts
- apps/portal/src/styles.css
- apps/portal/test/authenticator-code-edit-browser.test.ts
- apps/portal/test/authenticator-code-format-browser.test.ts
- apps/portal/test/authenticator-required-browser.test.ts
- apps/portal/test/authenticator-refusal-browser.test.ts
- apps/portal/test/accessibility.test.ts
- apps/portal/test/account-businesses-browser.test.ts
- apps/portal/test/account-security-cooldown-browser.test.ts
- apps/portal/test/current-session-signout-browser.test.ts
- apps/portal/test/diagnostic-error-venue-browser.test.ts
- apps/portal/test/alert-save-unchanged-browser.test.ts
- apps/portal/test/backup-list-browser.test.ts
- apps/portal/test/billing-methods-browser.test.ts
- apps/portal/test/billing-tax-details-browser.test.ts
- apps/portal/test/red-line-browser.test.ts
- apps/portal/test/menu-block-browser.test.ts
- apps/portal/test/remote-browser.test.ts
- apps/portal/test/remote-hostname-field-browser.test.ts
- apps/portal/test/remote-record-moved-browser.test.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-portal-risky-actions.md

**Goal:** No single press in the Cloud portal removes protection or gives a business away, and every protected account action asks for your code in its own window and then finishes.

**Architecture:** One new module, `action-window.ts`, draws a shared `wt-dialog` for whatever action the app is asking about, runs the identity check inside it, and then runs the action. The backup deletion window keeps its own look but uses the same check. The Account page's separate "Verify it's you" section goes. Billing, Remote access, pairing, recovery, operator pages and the forced set-up page keep theirs until their own steps.

**Tech stack:** Lit 3.3.3, `@waitron-io/ui-core` 0.2.195, Playwright 1.63, axe-core 4.13, Node 26 test runner.

**Spec:** `docs/superpowers/specs/2026-12-28-portal-layout-design.md`, sections "Asking for the code", "Business" and "Build order". These are the four risky action changes. Steps 1 to 3 of the build order each get a plan when the one before has landed, because each builds on code that does not exist yet.

**Findings covered** (from the 28 December review): F4, F5, F7, F8, F9, F10, F12, F16, F24, F33, F34, F36, F58, F59, F61. **F60 is dropped:** the server already answers "Page not found" for an address like `/account/venues/not-a-venue` (`packages/account-http/src/portal.ts`); the review saw it on a stand-in.

## Global constraints

- The server decides what needs a code. Change no file under `packages/` and no server check.
- Every new sentence exists in English and Spanish in `apps/portal/src/locale.ts`, as short as the meaning allows. New text says "venue"/«local» and "Transfer"/«Traspasar».
- Clear `app.action` on every navigation, sign-out, `pagehide` and account change, when `enrollmentRequired` turns on, and whenever the session is no longer authenticated. A late reply must never act on, or draw into, another page or account: use `app.sameView()`.
- Never put a code, password, token or email address in a URL, log or thrown error.
- Tests: run from the package, naming the file: `node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test --test-concurrency=1 test/<file>`. Run `pnpm --dir apps/portal build` first. Read the count of tests, not only the exit status.
- A test's check changes only where this plan changes the behaviour, at least as strictly, and is listed in the pull request under "Changed test checks". Never delete an assertion about account fencing, stale replies or lost replies: move it to the window.
- Look at every visual change in English and Spanish, light and dark, 390 and 1280 wide.
- Commit with `git commit -s`, in plain English, with no attribution lines.
- These files must pass unedited: `backup-delete-browser`, `passkey-prompt-fencing`, `passkey-account-fencing`, `authenticator-account-fencing`, `session-account-fencing`, and the navigation and uncertain-write cases in `account-security-controller`.
- **Rebase before Task 4.** #1835 has landed. So has #1849 (D807), which conflicts with Task 3 in `app.ts` and `authenticator-browser.test.ts`. Its public `changeFactor` makes the page wait for the answer that holds the recovery codes. Task 3's private `#changeFactor` must send `activate` and `regenerate` through it, and `remove` directly, as `main` does, or the codes can be lost again. The D807 cases in `sign-in-session-race.test.ts` must pass.

## Review focus

1. **Enter pressed twice, or a double click.** Opening a red window must not leave the keyboard on its red button. A second press while sending does nothing. (Task 1)
2. **The ten minutes run out between opening the window and pressing.** The window asks for the code and then finishes; it does not fail or loop. (Task 2)
3. **The reply is lost after the server acted.** Read the real state: a passkey that is gone reads as removed, a transfer that is listed reads as sent. (Tasks 3 and 6)
4. **The session ends, or the page changes, while the window is open.** The window closes and its action never runs. (Task 1)
5. **An account with no passkey and no app.** The window offers an emailed code where the server accepts it, and otherwise says to add a passkey or app first. (Tasks 2 and 6)
6. **The page refreshes behind an open window.** What is sent is what the window named, or nothing. (Tasks 6 and 7)

## Files

| File | Change |
| --- | --- |
| `apps/portal/src/action-window.ts` | New: the window, the identity check inside it, running the action |
| `apps/portal/src/backup-delete-window.ts` | Uses the shared check instead of its own copy |
| `apps/portal/src/app.ts` | `action` field, clearing it, the methods that start protected actions |
| `apps/portal/src/screens.ts` | Draws the window once, after `<main>` |
| `passkey-screen.ts`, `authenticator-screen.ts`, `account-security-screen.ts`, `account-security-controller.ts` | Open the window; password length; red errors |
| `owner-transfer-screen.ts`, `installation-screen.ts`, `backup-screen.ts`, `remote-screen.ts`, `remote-controller.ts` | Open the window; Cancel |
| `account-businesses-screen.ts`, `account-businesses-controller.ts`, `alert-screen.ts`, `billing-screen.ts` | Red errors, success messages, loading |
| `account-action-proof-screen.ts` | One code field, one Verify button |
| `apps/portal/test/action-window-browser.test.ts` | New: the window by itself, over a stand-in server |

---

### Task 1: The action window

**Files:** create `apps/portal/src/action-window.ts` and `apps/portal/test/action-window-browser.test.ts`; modify `app.ts`, `screens.ts`, `locale.ts`, `styles.css`. This task builds the window, its keyboard behaviour and closing, for actions with `proof: false`. Task 2 adds the check.

**Interfaces, produced:**

```ts
/** What one identity check inside a window has come to. BackupDeletion already has these fields. */
export interface ProofPrompt {
  sending?: boolean; passkeyFailed?: boolean; codeMissing?: boolean;
  error?: keyof Copy; notice?: keyof Copy; codeError?: keyof Copy;
}
export type ActionResult = 'done' | 'proof' | 'closed' | {error: keyof Copy};
export interface ActionRequest {
  name: string;                         // stable, for tests: 'remove-passkey', 'transfer', …
  heading: () => string;                // functions, so a language change redraws them
  body?: () => unknown;
  confirm: () => string;                // the button names the action
  danger?: boolean;                     // red button, keyboard starts on Cancel
  /** The recent identity check the server requires. 'enrolled': a passkey, app or recovery code; an emailed code is refused. */
  proof: false | 'any' | 'enrolled';
  /** false: no question of its own. With a recent check it runs at once, without a window. */
  ask: boolean;
  /** Must not call #requireActionProof: the window has already checked. */
  run: () => Promise<ActionResult>;
  /** False once what the window names is no longer offered: it closes and sends nothing. */
  valid?: () => boolean;
  /** The window was closed without success. */
  closed?: () => void;
  /** The control that was pressed, from `event.currentTarget`. Every caller passes it: Safari does not focus a clicked button. */
  opener?: HTMLElement | null;
  /** Where the keyboard goes after success. By default, back to the opener. */
  after?: () => HTMLElement | null;
  /** Task 3. False: the confirm button is off and nothing is sent. */
  ready?: () => boolean;
  /** Task 2. `ask: false` only, and required there by the type: the action failed with no window open. The page shows the error and moves the keyboard to it. */
  failed?: (error: keyof Copy) => void;
}
export interface OpenAction extends ProofPrompt { request: ActionRequest; opener: HTMLElement | null }

// Task 2:
export function takesCode(app: PortalApp, asked: ProofPrompt): boolean;
export async function proveInWindow(app: PortalApp, asked: ProofPrompt): Promise<boolean>;
export async function openAction(app: PortalApp, request: ActionRequest): Promise<void>;
export async function submitAction(app: PortalApp): Promise<void>;
export function closeAction(app: PortalApp): void;
export function actionWindow(app: PortalApp): TemplateResult | typeof nothing;
```

`PortalApp` gains `action: OpenAction | undefined`.

Behaviour the signatures leave open:

- `run` answers `'done'` (close, then `after`), `'closed'` (the action has already left the page, for example to sign-in) or an error, shown in red above the buttons with the window still open. `'proof'` belongs to Task 2.
- A `run` that throws reads as `{error: 'requestFailed'}`; the error is not logged.
- `#resolveVenue` changes the page without `navigate()`, so it clears the window too.
- `actionWindow` checks `valid` on every draw, and `submitAction` checks it again before sending.
- Use `<wt-dialog class="action-window">` with a footer of `wt-form-actions` holding Cancel (`slot="cancel"`) and the confirm button (`variant` `danger` or `primary`). While `sending`, set `.dismissible=${false}` and disable both.
- **`wt-dialog` does not focus Cancel by itself, and loses the keyboard to the page body when sending ends or the window is removed (tried in Chromium).** So: after `updateComplete`, focus the code field or **Email a code** if there is one, as neither confirms anything; otherwise Cancel in a window that asks its own question (`ask: true`), red or not, so that a second Enter never confirms; otherwise the confirm button. After a failure, focus the field or the confirm button. After success, focus `after()` or the opener. When the opener has gone, focus the page's `h1`.

- [ ] **Step 1: Write the failing tests** in `action-window-browser.test.ts`. Copy the stand-in from `backup-delete-browser.test.ts` (`open()` with routed replies and a virtual authenticator); expose `window.app`, `openAction` and a `runs` counter whose `run` shifts results from a list.

```ts
test('a red window opens with the keyboard on Cancel, and Enter there changes nothing');
//  focused() === c.billingBackupCancel; press Enter; runs === 0; window gone; focus on the opener
test('a double click on the red button runs the action once');            // runs === 1
test('Escape closes an idle window, and does nothing while sending');
test('leaving the page, signing out or changing account closes the window and never runs it');
test('a window whose subject is gone closes and sends nothing');            // valid false: runs === 0
test('a refusal is red, above the buttons, and keeps the window and the keyboard'); // line text === c.requestFailed
test('after success the keyboard goes to after(), the opener, or the title');
test('both languages, themes and widths fit without sideways scrolling and pass axe');
```

- [ ] **Step 2: Run them.** Expected: fail to build, `Could not resolve "./src/action-window.ts"`.
- [ ] **Step 3: Implement**; draw `${actionWindow(app)}` in `screens.ts` after `</main>`.
- [ ] **Step 4: Run** the file. Expected: all pass.
- [ ] **Step 5: Commit** "Add one window that asks before a risky action".

### Task 2: Checking who you are inside the window

**Files:** modify `action-window.ts`, `backup-delete-window.ts`, `app.ts` (`readFields`), `locale.ts`; test `action-window-browser.test.ts`, `backup-delete-browser.test.ts`.

- `takesCode` and `proveInWindow` are today's `takesCode` and `prove` from `backup-delete-window.ts`, moved. That file imports them.
- `'proof'` from `run` means the ten minutes ran out: check again once, as `deleteBackups` does. A second `'proof'` shows `c.actionProofUnavailable`.
- `ask: false`: with a recent check it runs with no window. Without one, the window opens, and once proved closes and then runs. If `run` gives `'proof'` with no window open, the window opens once. Errors go to the page's own field or red line, which takes the keyboard.
  With no window open the error goes to `failed`, which the caller uses to mark its field or line; a `run` that throws arrives there as `requestFailed`. A second press while it runs does nothing, and leaving the page forgets it, as with a window.
- `proof: 'any'` and `status.methods` includes `'email'`: the window offers **Email a code** (`c.actionProofEmail`), and the field then takes that code through `actionProof.verify('email')`. The confirm button stays off for an email-only account until a code has been sent. A passkey or app comes first when the account has one.
- `proof: 'enrolled'` with no method but email: show `c.pairEnrollment` with the link to Account security at once, confirm button off. Backup deletion keeps this rule.
- `readFields()` takes the first `actionProofCode` on the page, so it must prefer the one in an open window.

- [ ] **Step 1: Write the failing tests:**

```ts
test('a recent check asks for nothing');                                   // no code field; runs === 1; no /action-proof/factor call
test('an app code is checked, then the action runs once');                 // factor body {kind:'totp',code:'123456'}; runs === 1
test('a recovery code goes in the same field');                            // kind 'recovery'
test('a wrong code stays on the field and runs nothing');                  // c.connectCodeWrong; focus actionProofCode; runs === 0
test('a passkey is asked for on the press; the code field appears only after it fails');
test('a cancelled passkey prompt says so and can be tried again');         // c.passkeyCancelled, then runs === 1
test('an emailed code works where it is enough, and is not offered where it is not'); // 'any' and 'enrolled'
test('a check that expired while the window was open asks once more, then finishes'); // run gives 'proof','done'; runs === 2
test('a second refusal stops instead of looping');                         // 'proof','proof' → c.actionProofUnavailable; runs === 2
test('an action with ask false and a recent check shows no window, and opens one if the server wants a check');
test('leaving during a check never runs the action');
```

- [ ] **Step 2: Run them; expected: fail. Step 3: Implement.**
- [ ] **Step 4: Run** both files. Expected: all pass, `backup-delete-browser.test.ts` with no edits.
- [ ] **Step 5: Commit** "Check who you are in the same window, then finish the action".

### Task 3: Removing a passkey or authenticator, and new recovery codes

**Files:** modify `passkey-screen.ts`, `authenticator-screen.ts`, `app.ts` (`manageFactor`, `removePasskey`), `locale.ts`; test `passkey-browser`, `passkey-removal-reconciliation-browser`, `passkey-remove-password-browser`, `passkey-refusal-browser`, `passkey-retained-list-browser`, `authenticator-browser`, `authenticator-refusal-browser`, `authenticator-refresh-browser`, `account-recovery-codes-browser`, `account-security-cooldown-browser`.

**Interfaces:** consumes `openAction`. Produces `PortalApp.askRemovePasskey(id: string, name: string): void` and `PortalApp.askFactor(action: 'regenerate' | 'remove'): void`. All use `ask: true, proof: 'any'`.

| Action | Heading |
| --- | --- |
| Remove passkey (red) | "Remove {name}?" «¿Quitar {name}?» |
| Remove authenticator (red) | "Remove your authenticator app?" «¿Quitar tu aplicación de autenticación?» |
| New recovery codes | "Replace your recovery codes?" «¿Reemplazar tus códigos de recuperación?» |
| The same, with no unused codes | "Create recovery codes?" «¿Crear códigos de recuperación?» |

The body says what is true afterwards. What sign-in asks for was read in `packages/registration/src/password-login.ts:81-91` and `passkeys.ts:225`:

| What is left | English | Spanish |
| --- | --- | --- |
| Another passkey | "You can still sign in with your other passkeys." | «Podrás seguir entrando con tus otras llaves de acceso.» |
| The app, after the last passkey | "This is your last passkey. You will sign in with your password and app code." | «Es tu última llave de acceso. Entrarás con tu contraseña y el código de la app.» |
| A passkey, after the app | "You will sign in with a passkey, or your password and an emailed code." | «Entrarás con una llave de acceso, o con tu contraseña y un código por correo.» |
| Neither | "You will sign in with your password. We may also email you a code." Only with unused codes: "Your recovery codes will stop working." | «Entrarás con tu contraseña. Puede que también te enviemos un código por correo.» «Tus códigos de recuperación dejarán de funcionar.» |

- Opening the window reads the passkey list, the app's status and the transfers again, because another tab or an earlier removal may have changed them. Until they answer, the window says `c.wait` and `ready` is false. If one cannot be read, leave out the sentences that depend on it; the window still asks. After a removal, read the app's status and the transfers again, and drop a set-up QR code the server has cancelled.
- New codes: "The old codes stop working." «Los códigos anteriores dejarán de funcionar.» only when there are unused codes. Removing the app and replacing codes add `c.factorSessions`. Removing a passkey signs nobody out, so it does not.
- When a transfer is pending, sent or received, add "Your pending transfer will be cancelled." «Se cancelará tu traspaso pendiente.» The server cancels both kinds (`owner-transfer.ts:122`) for each of these, and for a new password or email (Task 5).
- On the forced set-up page (`app.enrollmentPage`) and while a box connects (`app.connect.active`), keep today's section and `#requireActionProof` path unchanged.
- Map results: an `error` of `'actionProofUnavailable'` gives `'proof'` and clears it; any other gives `{error}`. Read `notice === 'passkeyRemoved'` before calling `session.check`, which can clear it, and give `'done'`. Removing the app or replacing codes leaves for sign-in, so `'closed'`.
- After a passkey is removed, the keyboard goes to `#passkey-feedback`.

- [ ] **Step 1: Write the failing tests.** In `passkey-browser.test.ts`: `'one press on Remove asks first and sends nothing'` (no POST to `/passkeys/remove` until the red button; heading holds the passkey's name), `'the window says how you will sign in'` for the four rows above, `'a lost reply after removal reads as removed'`. In `authenticator-browser.test.ts`: `'one press on Remove authenticator asks first and sends nothing'`, `'Cancel leaves the authenticator on'` (database row still active).
- [ ] **Step 2: Run them.** Expected: the "sends nothing" tests fail because the request goes out on the first press.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Update the listed files** to press the window's button after the page's. Refusals now show in the window, so `passkey-remove-password-browser` changes where it looks. Keep every other assertion. Run each. Expected: pass.
- [ ] **Step 5: Commit** "Ask before removing a passkey or authenticator".

### Task 4: Adding a passkey or authenticator, and the end of the Account section

**Files:** modify `passkey-screen.ts`, `authenticator-screen.ts`, `account-security-screen.ts`, `app.ts` (`addPasskey`, `manageFactor`), `locale.ts`; test `account-action-proof-browser` (its Add cases), `passkey-enrollment-*-browser`, `authenticator-app-links-browser`, `authenticator-code-*-browser`, `authenticator-required-browser`.

**Interfaces:** produces `PortalApp.askFactor('begin')` and routes `addPasskey()` through `openAction`. Both use `ask: false, proof: 'any'`, heading `c.actionProofTitle`, no body. `ActionRequest.run` becomes `(checked: boolean) => Promise<ActionResult>`; `checked` is true when the window has made the check since the press.

- **Add passkey:** `run` calls `#enrollPasskey(true)` when `checked`, otherwise `#enrollPasskey()`. That keeps today's second step: if the browser refuses a second prompt, the page says `c.passkeyAddAgain` and focuses `#passkey-add`.
- **Set up or replace the app:** success is `authenticator.enrolment` being set. Focus the confirmation field.
- `accountActionProofScreen` is no longer drawn by `accountSecurityScreen`. Password and email changes use the window from this task on, with today's screen. `openAccountSecurity` still focuses the Account security heading.
- "Add a passkey" uses the existing `in-place` class.

- [ ] **Step 1: Write the failing tests** in `account-action-proof-browser.test.ts`: `'the Account page has no separate identity section'` (count of `.action-proof` is 0) and `'setting up the app asks for a code, then shows the key'` (one press, code, `.factor-secret` visible, keyboard in the confirmation field).
- [ ] **Step 2: Run them; expected: fail. Step 3: Implement.**
- [ ] **Step 4: Move that file to the window:** one real-server case each for email, passkey, app and recovery, all five Add cases (lost reply, refused, navigation, standalone, retry) and the same database checks. Update the other listed files. Run each. Expected: pass.
- [ ] **Step 5: Commit** "Ask for the code where you pressed, not elsewhere on the page".

### Task 5: Password and email change

**Files:** modify `account-security-screen.ts`, `account-security-controller.ts`, `app.ts` (`changeCredentials`), `locale.ts`; test `account-security-controller.test.ts`, `account-password-stale-browser.test.ts`, `account-security-browser.test.ts`, `account-security-cooldown-browser.test.ts`.

**Interfaces:** `AccountSecurityController` gains `fieldError: {password?: keyof Copy; email?: keyof Copy}` and `check(kind: 'password' | 'email'): boolean`, which sets it.

- `check('password')`: fewer than 15 characters (`[...value].length`) gives `'passwordHelp'`; more than 1,024 bytes gives `'passwordLong'`. `check('email')`: `validEmail` false gives `'emailError'`. A failed check keeps the text, marks the field, moves the keyboard to it and sends nothing.
- `change()` clears the typed value only after a success or an unknown result. After a known refusal it stays. `passwordCompromised` shows on the password field.
- Both changes use `openAction` with `ask: false, proof: 'any'`, and show the pending transfer warning beside the password and email help even after a recent check. The email-change link (`verify`) keeps needing no code.
- `c.credentialChangesHelp` loses its first sentence in both languages.

- [ ] **Step 1: Write the failing tests.** Controller: `'a 14-character password is refused without a request and stays typed'`, `'15 characters are sent'`, `'a compromised password marks its field and stays typed'`. Browser, in `account-security-browser.test.ts`: `'changing the password asks for a code and then finishes'` (one press on Save password, code, then the sign-in page says `c.passwordChanged`, and the old password no longer signs in).
- [ ] **Step 2: Run them.** Expected: the 14-character test fails because a request is sent.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every listed file. Expected: pass.
- [ ] **Step 5: Commit** "Finish a password or email change after the code, and keep what was typed".

### Task 6: Handing over ownership

**Files:** modify `owner-transfer-screen.ts`, `owner-transfer-controller.ts`, `app.ts` (`transferOwnership`), `locale.ts`; test `owner-transfer-browser.test.ts`, `owner-transfer-controller.test.ts`, `account-pages-browser.test.ts`.

**Interfaces:** `OwnerTransferController` gains `emailError: keyof Copy | undefined`, and `act('create', locale, {organisationId, email})` takes what the window named instead of reading its own fields, which a list refresh can change. Produces `PortalApp.askTransfer(action: 'create' | 'accept' | 'cancel', id?: string): void`. `ActionRequest` gains `cancel?: () => string` (the other button's words; by default `c.billingBackupCancel`), with a test in `action-window-browser.test.ts`.

- **Send:** check the address first. A bad one marks the field with `c.emailError`, moves the keyboard to it and opens nothing. Otherwise a red window, heading "Transfer to {email}?" «¿Traspasar a {email}?». The body lists every business that goes (`app.businesses.data`, the chosen organisation) with its venues (`app.installations`, loaded when the window opens), then "You will lose access. They have 24 hours to accept." «Perderás el acceso. Tiene 24 horas para aceptar.», then "Each venue's email settings will be cleared." «Se borrarán los ajustes de correo de cada local.» Button "Transfer". Enter in the address field opens this window; it never sends.
- `valid` compares the organisation and its business ids with those listed when the window opened. If they differ, it closes and sends nothing.
- If the businesses or venues have not loaded, the window says `c.wait` and `ready` is false. If they cannot load, it shows the error. Never send without the list on screen.
- **Accept:** "Accept {businesses} from {email}?", button "Accept". **Refuse** (an incoming offer; now called "Cancel handover"): "Refuse this transfer?", button "Refuse". **Cancel** (one you sent): "Cancel this transfer?", button "Cancel transfer", and the other button reads "Back" (`cancel`) so two buttons never both say Cancel. All use `ask: true`. Accept is `proof: 'enrolled'`, because the server refuses an emailed code there; send, refuse and cancel are `'any'`. Afterwards the keyboard goes to `#owner-transfer-heading`.
- Incoming pending offers come first in the section, above the form, without the "you lose access" text. The form and its warning show only to somebody with an organisation to hand over.
- Pending offers show "Expires {time}"; expired ones "Expired {time}"; accepted and cancelled ones no date, because the server does not record when.
- The visible words change from "handover" to "transfer" throughout this section, in both languages.

- [ ] **Step 1: Write the failing tests.** `'Enter in the address field asks and sends nothing'` (no POST to `/owner-transfers/create`; then Enter again leaves through Cancel, still nothing sent), `'the window names the address, every business and venue, and the loss of access'`, `'a refresh behind the window can never change what is sent'` (reload the list so the first organisation differs; nothing is sent for it), `'an account with only email is told to add a passkey or app before accepting'`, `'a bad address marks its field and opens no window'`, `'an incoming offer comes first and says Accept and Refuse'`, `'a settled offer shows no expiry'`, `'a lost reply after sending reads as sent'`.
- [ ] **Step 2: Run them.** Expected: the first fails with one create request.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Update** the existing journeys to go through the window, keeping the ownership checks in the database. Run both files. Expected: pass.
- [ ] **Step 5: Commit** "Ask before giving a business away".

### Task 7: Removing a venue, failed backups, a new address

**Files:** modify `installation-screen.ts`, `backup-screen.ts`, `remote-screen.ts`, `remote-controller.ts`, `locale.ts`; test `installation-stop-browser.test.ts`, `installation-pending-browser.test.ts`, `backup-list-browser.test.ts`, `remote-browser.test.ts`.

**Interfaces:** `RemoteController` gains `cancelConfirmation(): void`, which clears `confirmation` and nothing else.

- **Remove venue:** the button on the Remove page opens a red window, `ask: true, proof: false`, heading "Remove {venue}?" «¿Quitar {venue}?», body `c.removeHelp` (plus `c.removeBackupDates` where shown today), button "Remove". Opening calls `installations.choose(id)`; `valid` is `installations.confirming === id`; `run` calls only `remove()`, and success is that venue's `portalRemovedAt` being set; `closed` calls `leaveRemoval()`. The inline question goes. Keep the check in `installation-stop-browser.test.ts` that a venue no longer yours loses its question. Afterwards the keyboard goes to the title.
- **Failed backup:** Download on a `verification === 'failed'` row opens a window first, `ask: true, proof: false`: "Download a backup that failed its check?" «¿Descargar una copia que no superó la comprobación?», "It may not restore." «Puede que no se pueda restaurar.», button "Download". It then starts today's download, with its own identity check in the row. Two steps there are deliberate until the Backups page is built.
- **New address:** "Confirm the new address" gets a Cancel button calling `cancelConfirmation()`; the typed name stays and the keyboard returns to `#remote-review`, or to the button that was pressed when that one is not on the page.

- [ ] **Step 1: Write the failing tests:** `'the removal window names the venue and Cancel removes nothing'`, `'a failed backup warns before downloading and a good one does not'`, `'Cancel leaves the address as it was and keeps the typed name'` (no POST to `/remote-access/apply`).
- [ ] **Step 2: Run them.** Expected: fail, no such window or button.
- [ ] **Step 3: Implement.** **Step 4:** update the two installation files to use the window and run all four. Expected: pass.
- [ ] **Step 5: Commit** "Name the venue before removing it, and warn about a failed backup".

### Task 8: Errors beside the action

**Files:** modify `account-businesses-screen.ts`, `account-businesses-controller.ts`, `account-security-screen.ts`, `passkey-screen.ts`, `authenticator-screen.ts`, `alert-screen.ts`, `owner-transfer-screen.ts`, `billing-screen.ts`, `remote-screen.ts`, `installation-screen.ts`, `locale.ts`; test `account-businesses-browser.test.ts`, `red-line-browser.test.ts`, `accessibility.test.ts`.


- Replace each plain `<p role="alert">` that reports a failed press on these pages with `<wt-form-actions class="in-place" .error=${…}>` beside the button that was pressed. Notices that are not failures stay as they are.
- A refused registration shows its error directly above "Register a business" and moves the keyboard to it (`focusRedLine`).

- [ ] **Step 1: Write the failing tests:** `'a refused registration shows its reason beside the button, inside the visible page'` (at 1280×900 the line's box lies within the viewport and holds the keyboard). Check the error beside the failed action on Account, Billing and Remote access.
- [ ] **Step 2: Run them; expected: fail. Step 3: Implement. Step 4: Run; expected: pass.**
- [ ] **Step 5: Commit** "Show errors in red beside the button that failed".

### Task 9: One code field where the separate section stays

**Files:** modify `account-action-proof-screen.ts`, `app.ts` (`proveWithCode`); test every file that presses `c.factorTotp` or `c.factorRecovery` in `.action-proof` (find them with `rg -l "factorTotp|factorRecovery" apps/portal/test`).

**Interfaces:** `PortalApp.proveWithCode(method?: 'email' | 'app' | 'recovery')`. Without a method: `'email'` when a code was emailed, `'app'` for six digits, otherwise `'recovery'`.

- One field, labelled `c.deleteCode` ("App code or recovery code"), or `c.emailCode` after an emailed code. One button, `#action-proof-verify`, labelled `c.factorVerify`. Enter presses it.

- [ ] **Step 1: Write the failing test** in `billing-methods-browser.test.ts`: `'one button checks an app code or a recovery code'` (one submit button; bodies `{kind:'totp'}` and `{kind:'recovery'}`).
- [ ] **Step 2: Run; expected: fail with two buttons. Step 3: Implement. Step 4: Update the other files' button names only, and run each. Expected: pass.**
- [ ] **Step 5: Commit** "Use one field and one button for either code".

### Task 10: Pictures, guides and the pull request

- [ ] Take pictures of each window, the Account page and the Remove page in both languages, both themes, at 390 and 1280. Look at every one.
- [ ] Add the open "Remove passkey" and "Transfer" windows to `accessibility.test.ts`.
- [ ] Delete copy no longer used. `rg` each key first.
- [ ] Update `docs/backlog.md` and any guide naming "Hand over ownership", "Verify it's you" on the Account page or "Confirm removal" (`rg -l` over `docs/` and `packages/*/README.md`).
- [ ] Run `pnpm typecheck` and every portal test file this branch changed.
- [ ] Open the pull request: what changed, "Changed test checks" by file, pictures, and that F60 was dropped and why.
