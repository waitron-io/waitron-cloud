# Guest-menu delivery and online ordering

On 24 November 2026 the [customer-menu design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan) chose live delivery from the serving box with HTTP caching. This replaces the offline-copy decision below for customer menus. Follow the [Cloud build plan](../superpowers/plans/2026-11-25-d643-public-customer-menu.md) for the live gate and hosted-copy retirement.

## Hosted copy retirement

Waitron stopped the sender in [#4266](https://github.com/clintongormley/waitron/pull/4266). Cloud migration 098 removes the saved pages and keeps existing venue blocks. The old `/m/<venue>` address retires before the [paired phone rehearsal](../superpowers/plans/2026-11-25-d643-public-customer-menu.md#pr-1c-pair-and-enable). Use the [test Cloud guide](../test-cloud-service-controls.md) for the live block control.

## Live ordering

[Waitron A509](https://github.com/clintongormley/waitron/blob/main/docs/backlog/till.md#a509-online-ordering-for-collection-at-the-counter) owns online ordering. The 13 November 2026 design expected a stored read-only fallback for menus. The 24 November customer-menu design above supersedes that choice.

The owner’s 13 November direction still applies to A509. “Online ordering requires
forwarding cloud requests to the server.” The gateway allows 160 menu requests
and 120 availability requests per source per minute (`packages/remote-access/src/public-gate.ts`).
Settle which allowance the ordering relay should share and what browser checks it
needs before building it.
