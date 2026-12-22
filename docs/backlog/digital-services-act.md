# EU Digital Services Act duties (D731)

The [Digital Services Act](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R2065)
(Regulation (EU) 2022/2065) sets duties for online services that store or pass on content their
customers provide. It covers Waitron Cloud. It does not cover the box software a venue runs on its
own premises, because there Waitron stores nothing for anyone. A restaurant publishing its own menu
is not covered either.

Which class each Cloud service falls into is our reading of the regulation, not a lawyer's. Confirm
it with the lawyer reviewing Cloud's terms (launch item 4 in [the backlog](../backlog.md)).

## How each Cloud service is classed

The regulation's definitions are in Article 3(g). Recital 29 gives the examples: "‘caching’
intermediary services include the sole provision of content delivery networks, reverse proxies"
and "‘hosting services’ include categories of services such as cloud computing, web hosting".

| Cloud service | Class |
| --- | --- |
| Backups, hosted venues and free demo venues | Hosting: Cloud stores data a venue gives it. |
| Public menu pages reached through Cloud | Caching: Cloud decrypts the request and forwards it to the box, as a reverse proxy does. The gateway keeps a reply for up to 60 seconds to answer the next guest, and checks for a block before each use. Cloud keeps no other menu copies since D676. |
| Country feature requests, votes and comments ([D609](../superpowers/specs/2026-11-07-cloud-operator-console-support-design.md)) | Hosting, perhaps an "online platform": "Every venue in a country sees that country's list". |

The online-platform class carries the heaviest duties, but Article 19(1) removes them for small
providers: "This Section, with the exception of Article 24(3) thereof, shall not apply to providers
of online platforms that qualify as micro or small enterprises". Article 29(1) does the same for
the online-marketplace duties. Article 24(3) means giving the Spanish regulator or the Commission
the average number of monthly users when they ask for it.

## What Cloud must have before the first customer

1. **A contact point for authorities (Article 11).** A published electronic address for regulators.
   It names the languages it accepts, at least one of them Spanish.
2. **A contact point for customers (Article 12).** A fast electronic channel that "shall not solely
   rely on automated tools". A monitored email address meets this; no support desk is needed.
   For both contact points, the `/contact` page and its server are built and tested locally, not
   deployed.
3. **Content rules in the terms of service (Article 14).** In plain language: what a venue may not
   upload, how Cloud checks and removes content, whether a person or software decides, and how a
   venue complains. The terms are published openly, and significant changes are announced to
   customers. This goes into the terms in launch item 4.
4. **A form for reporting illegal content (Article 16).** Anyone, customer or not, can send a
   report electronically. The form asks for the four elements of Article 16(2): why the content is
   illegal, its exact web address, the reporter's name and email, and a statement that the report
   is made in good faith. Cloud confirms receipt and then tells the reporter its decision and how
   to challenge it. Link to it from every public page Cloud serves and from the portal. The box
   draws the link on every online menu (D747). The page, its server, its emails and the receipt are
   built and tested locally, not deployed. The portal links to the page. The box's links wait
   for this page. The operator sends the decision [by reply](../menu-blocks.md#reports-and-contact-messages).
5. **A written reason with every restriction (Article 17).** When Cloud removes or blocks a
   venue's content, suspends its service or account, or holds its payments because the content is
   illegal or breaks the terms, it sends the venue a message. The message says what was done and
   why, the legal or contractual ground, whether software decided, and how to appeal. For
   menus this is built, not deployed: the [block command](../menu-blocks.md) emails the owner these
   reasons and the portal shows them (D747). A message for every other restriction is still open.
6. **Reporting threats to life or safety (Article 18).** Cloud promptly tells the police when it
   learns of a suspected crime that threatens someone's life or safety. This is a written
   procedure, not a feature. The [menu block guide](../menu-blocks.md) covers it for menus.
7. **Acting on official orders (Articles 9 and 10).** Cloud carries out an authority's order to
   remove content or to hand over information about a customer, and tells the authority what it
   did. This is also a written procedure. The [menu block guide](../menu-blocks.md) covers orders to
   block a menu; orders for information about a customer still need one.

## Not required while Waitron stays small

- Yearly transparency reports (Article 15(2) exempts micro and small enterprises).
- The online-platform and online-marketplace duties (Articles 19 and 29).
- A legal representative in the EU (Article 13 is for providers based outside the EU).

"Micro or small" is defined by Recommendation 2003/361/EC, and linked companies count towards it.
When Waitron outgrows it, the online-platform and marketplace exemptions last 12 more months
(Articles 19(1) and 29(1)). The transparency-report exemption has no such grace period.

## Watch

- **Guest content.** A feature that shows guests' reviews or comments to other people makes that
  part of Waitron a clear online platform. Keep guest order and booking notes visible to the venue
  only.
- **Free demo venues.** Anyone can create one, so they are the likeliest place for misuse. The
  report form and a quick takedown matter most there.
- **Enforcement in Spain.** The [CNMC](https://www.cnmc.es/en/sectores-que-regulamos/servicios-digitales-dsa/reglamento)
  is Spain's Digital Services Coordinator. Its page says its full powers require "the approval of a
  legal provision enabling the CNMC to act as such, which, to date, has not yet occurred" (read on
  15 December 2026). The duties above apply regardless.
