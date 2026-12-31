# Block a venue's guest menu

Waitron can turn off a venue's online menus when their content is illegal, breaks Waitron's terms
or is the subject of an official order. This page is for the Waitron operator. The command is built
and tested locally, but not deployed.

A block covers every online menu of the venue, in every country. It cannot cover a single dish. The
venue keeps selling, and nothing else in Waitron is blocked. The venue's owner cannot remove
Waitron's block, and lifting it leaves the owner's own block in place.

A block belongs to one venue. A preparation venue that goes live keeps its block. If the owner sets
up the same restaurant again as a new venue, block the new one too.

## Disable a disputed address

If the dispute concerns only the venue’s chosen address, leave its menu on.
Check the venue ID and the full address together. Disabling the name is permanent.
The venue keeps its generated address and any custom domain. It cannot choose again,
and another venue cannot claim the disputed address.

Set `CLOUD_CONTACT_EMAIL` to the address where the owner can appeal. Read the
[contact settings](#reports-and-contact-messages) first because this address also
receives public reports. Write the reason in the owner’s language. Never identify
the other restaurant or person. Save the address and reason in a private file
called `dispute.json`.

```json
{"hostname":"north.es.waitron.io","reason":"The name on this address belongs to a registered trademark."}
```

Replace the example ID with the venue’s ID and run this command.

```sh
compose exec -T account node packages/remote-access/src/menu-block-cli.ts disable-name 11111111-2222-4333-8444-555555555555 < dispute.json
```

The command returns the address and the time Cloud disabled it. It does not
wait for replies from gateways. The menu check refuses the disabled address on
the next request. Send the owner your decision and the appeal address yourself.

## Reports and contact messages

Anyone can report illegal content at `/report` or write to Waitron at `/contact`. Both pages are built
and tested locally, but not deployed. The portal links to the ones that are on from the foot of every page.
In production, `/contact` also needs the four `CLOUD_COMPANY_` settings.

Each report or message is an email to `CLOUD_CONTACT_EMAIL`, in the language the form was used in. Cloud
erases its text once the email is sent or given up. A database backup made before then still holds the
text, encrypted.

A report gives the web address, the explanation, whether it involves sexual abuse of children, and the
person's name and email. A report about sexual abuse of children can leave out both.

- **The receipt is automatic.** A person who gave an email address is told that the report arrived and
  that a person will read it. One mailbox gets at most ten receipts a day. Reports after that still
  arrive, but send no receipt.
- **Send your decision yourself.** Reply to the email: the reply goes to the person who reported. Say
  what you decided and how they can challenge it
  ([Digital Services Act](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R2065),
  Article 16(5)). The email of an anonymous report has no reply address.
- **The report's text is a stranger's.** The web address may not be a menu, or not the one described.
  Open it with care.

Cloud keeps trying for seven days when the mail service does not accept a report or a message for
Waitron, so a mailbox corrected in that time still gets it. Each one keeps the address it was queued
for: changing `CLOUD_CONTACT_EMAIL` moves only later ones. If Cloud gives up, the operator account,
if one is set and verified, gets one alert, without any of the text.

**Accepted is not delivered.** If the contact mailbox returns an email after the mail service accepted
it, Cloud has already erased the text, sends no alert and does not list it. Test the mailbox before you
turn the pages on. Once Cloud processes returned mail, which the pilot does not, a permanent return also
blocks the address. Later reports then wait, and are given up after seven days unless the block is removed.

A receipt is tried for seven days too, but a refused one is given up at once. A lost receipt alerts
nobody.

To see which reports and messages the mail service has not accepted, using the shell function under
[Settings](#settings):

```sh
compose exec -T account node packages/remote-access/src/menu-block-cli.ts reports
```

It prints the form, the time and `waiting` or `failed` for each one. A failed one cannot be recovered,
because Cloud erases the text of an email it gives up.

## Before you block

- Decide yourself. No software may choose the content or make the decision, because the email says
  that a person decided.
- Read the menu and write down what you found. The owner reads your words, so write them in the
  language the owner uses.
- **Never name the person who reported the content**, or anything that would identify them.
- If the content suggests that someone's life or safety is in danger, tell the police promptly.
  Blocking the menu does not replace that.

## Settings

Run the command inside the account container of the
[one-host stack](../deploy/one-host/README.md), which already holds the database address and the email
keys. Set the first and last settings below in its `.env` file.

| Setting | What it is for |
| --- | --- |
| `CLOUD_CONTACT_EMAIL` | The address the owner writes to, in the email and in the portal. It also receives reports and contact messages. Required to block |
| `CLOUD_EMAIL_KEYS`, `CLOUD_EMAIL_ACTIVE_KEY_ID` | The keys that encrypt queued email. Required to block |
| `CLOUD_OPERATOR_ACCOUNT_ID` | Optional for menu blocks. The account that is told if the owner's email, a report or a contact message cannot be delivered. It also gets guest gateway capacity warnings and the [backup problems emails](authenticated-captures.md#get-told-about-backup-problems). It needs a verified email address |

If a required setting is missing, the command names it and blocks nothing.

**`CLOUD_CONTACT_EMAIL` also opens `/report`, which sends a receipt to any address a visitor types.** Do
not set it on the live machine until the owner allows email to people other than the
[pilot's owner](production-email-implementation.md#what-the-owner-allowed).

The commands on this page run from the repository root and use this shell function:

```sh
compose() { docker compose --env-file "$HOME/.config/waitron-one-host/.env" -f deploy/one-host/compose.yaml "$@"; }
```

**Update every email worker first, and check that no old one still runs.** Do it before you set `CLOUD_CONTACT_EMAIL`, before you
update the account service and before you block a menu. If the new image brings migration 135 or 138,
[stop the monitor, sender and account first](../deploy/one-host/README.md#change-cell-turn-the-menu-off-or-restore-the-database).
Keep all active profiles including `email` in `COMPOSE_PROFILES`. Set `CLOUD_IMAGE` to the new image, then run:

```sh
compose up -d --wait --wait-timeout 90 email-worker
```

This also applies the database migrations, so update the account service straight afterwards. Then [check and start the monitor](../deploy/one-host/README.md#check-quiet-box-warnings).

A worker from before 23 December 2026 cannot read all of these emails.
It gives up on each one it cannot read after eight tries, about 45 minutes, and alerts nobody, so the report is lost. If that worker restarts, or
opens a new database connection, after the migrations, it stops with `schema_incompatible`, and email
waits until you update it.

## Block

Put the reasons in a file, not on the command line, so they stay out of the shell's history. This
example is invented:

```json
{
  "venueId": "11111111-2222-4333-8444-555555555555",
  "ground": "law",
  "rule": "the Example Property Act, article 17",
  "facts": "The photo of the “Example croquettes” dish is used without its author's permission.",
  "explanation": "Only a photo's author can allow its use, and the author did not.",
  "reportLed": true
}
```

```sh
compose exec -T account node packages/remote-access/src/menu-block-cli.ts block < block.json
```

If `block` or `lift` fails, run `list` before you try again: a lost connection can hide a success.

- `ground` is `law` for illegal content or `terms` for a breach of Waitron's terms. For `terms`,
  `rule` is the section number alone.
- `rule` continues a sentence: "illegal content, under …". In Spanish: «contenido ilegal, según …».
  Include the article, such as "the" or «la». The portal shows the rule on its own line, so for `law`
  it drops a leading article and starts with a capital.
- `reportLed` is `true` if Waitron had received a report about this content before the block. The owner
  is told either way, except for an official order.

Keep the file: [restoring the database](database-recovery.md) can lose a block, and you would have to
repeat it.

The menus stop at the next request. A phone may keep a page it has already opened for 60 seconds,
and photos for longer.

The same step queues an email to the owner with all the reasons, how to challenge them and the
contact address. The portal's **Remote access** page shows the owner the same reasons until the block
is lifted, except `explanation` for `law` and `terms`, which only the email carries. The command prints the block with `"ownerEmail": "waiting"`. If the venue has no
verified owner, the menu is still blocked, `ownerEmail` is `null` and a `warning` says so. Send the
reasons another way.

## Carry out an official order

Use the ground `order`. Leave out `rule` and `facts`: the owner is given only the authority's own
reason. This example is invented:

```json
{
  "venueId": "11111111-2222-4333-8444-555555555555",
  "ground": "order",
  "authority": "The Example Authority",
  "orderReference": "1/2026",
  "orderDate": "2026-12-21",
  "explanation": "The menu offers a product that may not be sold",
  "reportLed": false,
  "scope": "Spain",
  "challenge": "Appeal to the Example Court within one month"
}
```

`scope` is the places the order is limited to. Leave it out if the order names no limit. `challenge`
is how the order says it can be challenged.

1. Check that the order is genuine and note its number, date and reach.
2. Block the menu.
3. Tell the authority what was done and when, without undue delay
   ([Digital Services Act](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R2065),
   Article 9(1)).
4. Keep the order and your reply. The block itself is recorded by the command.

Waitron cannot limit a block to certain places. If the order is limited to some, ask the lawyer. The
email and the portal then tell the owner both the order's limit and that Waitron cannot apply it.

## Check the block and its email

```sh
compose exec -T account node packages/remote-access/src/menu-block-cli.ts list
```

`list` prints current and past blocks. Add a venue ID to see one venue. `ownerEmail` says what
happened to the owner's email:

| Value | Meaning |
| --- | --- |
| `waiting` | Not accepted for delivery yet. Cloud keeps trying for seven days, quickly at first and then every four hours |
| `sent` | The mail service accepted it. That does not prove it was read. If a reply from the service was lost, the owner may get the same email twice |
| `failed` | It was refused, or seven days passed. Write to the owner yourself |
| `cancelled` | The person stopped being the venue's verified owner, or changed address, before it was sent. Write to the current owner yourself |
| `null` | The venue had no verified owner when it was blocked |

When the email fails, the operator account gets one alert email that gives the venue's ID. If no operator
account is set, or the alert fails too, only `list` shows it. Cloud erases the text of the email once
it is sent or given up, but keeps its outcome with the block.

## Lift

```sh
compose exec -T account node packages/remote-access/src/menu-block-cli.ts lift 11111111-2222-4333-8444-555555555555
```

Lifting sends no email. Answer the owner from the contact mailbox. If the email with the reasons is
still waiting, it is sent anyway, because the owner is owed them.

The record stays after a block is lifted. The records of a free demo venue are deleted with the demo,
and an email still waiting is then cancelled.
