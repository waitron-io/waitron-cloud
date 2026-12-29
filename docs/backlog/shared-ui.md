# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.198, published from Waitron `9ce4b7633ccf932e493f156c93f383d666f58e26`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.
Deploy the mail workers with UI Core 0.2.198 for 'Live backup' and for clock emails that no longer print a dash when the person's name is missing.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
