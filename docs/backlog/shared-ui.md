# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.201, published from Waitron `d6ddd7f5b9fac0bb44b7ed6e0cbc44855aa7b9ce`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.
Deploy the mail workers with UI Core 0.2.201 so staff backup emails say “Live backup” and clock emails no longer print a dash when the person's name is missing.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
