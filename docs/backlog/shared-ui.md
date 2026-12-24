# Shared UI and signing packages (D579)

Cloud pins UI Core 0.2.163, published from Waitron `c8473b8c53491e9385236f96be84e075f6be319e`, in the portal
and the UI smoke fixture, which must install the same release. The registration package pins the signing
release. Venue controls and brand delivery remain in Waitron.

For future UI and signing releases, verify the published source, review actual Cloud consumers,
approve the immutable archive and publish matching test-host support before adoption.
Follow the [release guide](../shared-ui-release.md) for authenticated CI, archive review and test-host
publication.
