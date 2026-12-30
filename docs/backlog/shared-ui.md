# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.202, published from Waitron `2df144c6923bdd9c0c399cb4872e493b97e9c777`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.
Deploy the mail workers with UI Core 0.2.202 so staff backup emails say “Live backup” and clock emails no longer print a dash when the person's name is missing.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
