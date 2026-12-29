# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.197, published from Waitron `9f73839e69d118fc2b680d6bbbcc4dc77274712f`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.
Deploy the mail workers with UI Core 0.2.197 for staff backup emails to say “Live backup”.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
