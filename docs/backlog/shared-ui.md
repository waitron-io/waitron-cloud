# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.203, published from Waitron `3fffc97b2f2890c35a1a7c56aa377742cf3f0c94`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.
Deploy the mail workers with UI Core 0.2.203 so staff backup emails say “Live backup” and clock emails no longer print a dash when the person's name is missing.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
