# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.195, published from Waitron `ad60fe649e3274ff45c9cc07baedafb673e27cff`, in the portal,
the registration package (for email) and the UI smoke fixture, which must install the same release. The
registration package also pins the signing release. Venue controls and brand delivery remain in Waitron.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
