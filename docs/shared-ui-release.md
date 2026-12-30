# Release the shared UI package

Cloud installs the private `@waitron-io/ui-core` package from GitHub Packages.
You develop and publish it from Waitron. The
[approved release plan](superpowers/plans/2026-11-06-simple-private-ui-release.md)
keeps publication there and dependency updates here.

## Review automatic dependency updates

Cloud's [Dependabot configuration](../.github/dependabot.yml) checks
`@waitron-io/ui-core` and `@waitron-io/contract` every day at 06:00 UTC, including
weekends. For signing-package updates, follow [the signing-package steps](#prepare-private-signing-packages-for-disposable-tests). The portal, smoke test and registration package share the root pnpm lockfile.
Check all three pins when you review an update.

Dependabot uses Cloud's existing package access grant through Manage Actions
access. [GitHub supplies registry authentication from that grant](https://docs.github.com/en/code-security/concepts/supply-chain-security/automatic-dependabot-access-to-github-registries).
You do not need another registry token. Normal Cloud installs still use the
existing authenticated setup below. Image builds still pass `NODE_AUTH_TOKEN`
as the BuildKit `npm_token` secret; follow the existing
[local image build instructions](local-deployment.md).

For a UI update, expect an unedited version-update PR to fail CI until you review its source expectation and approve its archive bytes.
Before merging:

1. Verify the published version and its `waitronSource.commit` in the installed
   `package.json` or SHA512-verified tarball. Registry metadata omits that source field.
   `pnpm view` delegates to npm and does not run pnpm’s token helper; use the
   authenticated installation below to inspect the package.
2. Confirm that `apps/portal/package.json`, `packages/ui-smoke/package.json`,
   `packages/registration/package.json` and their lockfile entries use the same release. The smoke test compares
   all three exact manifest versions with the installed package.
3. Update the smoke test's reviewed source-commit expectation while retaining
   its assertions and browser checks. Version checks read the consumer manifests.
4. Update the reviewed tarball URL and integrity in
   `scripts/disposable-tests/private-packages.py` and the host’s accepted UI SHA512
   digests in `deploy/disposable-tests/session.py`. Keep older approved tarballs
   needed by historical checkouts. The helper selects the package from the
   captured lockfile, so its controller code needs no version-specific edit. Update the
   host’s UI digest set and the guest proof’s input filename. The UI archive
   keeps the existing `ui.tgz` name in transfers. The disposable package checks must cover
   the current lockfile and run each approved digest through host transfer.
5. Review the changed dependencies and their actual test owners using the
   [root ownership](ci-root-input-ownership.md) and
   [documentation selection](ci-documentation-audit.md) guides.
6. Publish matching controller and host support through the
   [existing installer](../deploy/disposable-tests/README.md#run-the-controller-from-the-ci-server)
   before landing the adoption. Read back the installed pins and run the guest-tools,
   local-runtime and cancellation proofs with the adoption capture. Then push the
   reviewed changes and wait for normal CI on that final commit.

The configuration does not merge PRs automatically. Its [first hosted check](https://github.com/waitron-io/waitron-cloud/actions/runs/42295633741)
authenticated to the private registry and found only `0.1.0`, so it opened no
update PR. [Dependabot PR #1211](https://github.com/waitron-io/waitron-cloud/pull/1211)
subsequently proposed `0.2.10` for both consumers and the lockfile. Review its
published source, archive pins and current-head authenticated CI using the steps above.

## Keep Cloud within seven days of a release

When your checked-out branch contains `scripts/ci-ui-lag.mjs`, normal CI
checks all three consumers' exact package pins against the
GitHub package versions API before selecting tests. Its version creation dates
supply publication times, which [GitHub omits from npm metadata](https://github.blog/changelog/2021-03-05-packages-time-has-been-dropped-from-npm-package-metadata-responses/). You can run the same check locally
with an existing package-read token in `NODE_AUTH_TOKEN`:

```sh
node scripts/ci-ui-lag.mjs
```

An old current version does not expire. Once a newer stable version exists,
you have seven days from its earliest publication to update. Later releases
do not restart that window, and prereleases do not start one. Exactly seven
days still passes; the next millisecond fails CI.

A registry error or missing version metadata warns and passes, so an outage
leaves the deadline unchecked. A known overdue publication still fails even
if another publication's timestamp is missing. The check runs during ordinary
CI, with no new schedule. Older pull request branches that lack the script
print a skip message so they can still reach test selection.
The [older-head rehearsal](https://github.com/waitron-io/waitron-cloud/actions/runs/42324680039)
printed that notice and completed planning. Its [temporary PR](https://github.com/waitron-io/waitron-cloud/pull/1046)
was closed without merging; the remaining general and AWS jobs were stopped
after that compatibility check, so it does not prove complete CI.

## Publish from Waitron

Waitron owns [release preparation](https://github.com/clintongormley/waitron/blob/main/docs/developers/shared-ui-preparation.md).
Its merged [publisher PR](https://github.com/clintongormley/waitron/pull/2526) adds
private publication on merges that change `packages/ui-core`, using
`0.2.<workflow run number>` and recording the merged source commit in
`waitronSource.commit`. The first [hosted publication](https://github.com/clintongormley/waitron/actions/runs/42376444927)
published private version `0.2.1` from merged source
`47dda656b641794051c64d3752937ea7f2929f51`.

The package keeps Elastic License 2.0 and `LICENSE-GRANTS.md`. Cloud keeps its
existing package access and authenticated install and image build paths.

## Prepare private signing packages for disposable tests

The signing package is published from Waitron as `@waitron-io/contract`. Cloud's
registration package pins `0.2.195` and re-exports its signing functions and
Spanish tax-number validator. The
disposable-test adapter recognizes the reviewed archive alongside the UI package.
Historical captures continue to select their own approved releases.

[Publication run 52376227856](https://github.com/clintongormley/waitron/actions/runs/52376227856)
published `0.2.195` from Waitron `ad60fe649e3274ff45c9cc07baedafb673e27cff`.
Comparing the installed contract with `0.2.191` using `diff -qr` showed differences
only in `README.md` and `package.json`.

[Publication run 52268400222](https://github.com/clintongormley/waitron/actions/runs/52268400222)
published `0.2.191` from Waitron `6d35e1408d747863e6fcd97bafbc9629dc4ffceb`.
Comparing the installed contract with `0.2.187` using `diff -qr` showed differences
only in `README.md` and `package.json`.

[Publication run 52121154690](https://github.com/clintongormley/waitron/actions/runs/52121154690)
published `0.2.187` from Waitron `c102d2e056fcafac97f326b880d440601a63576f`.
Comparing the installed contract with `0.2.181` using `diff -qr` showed differences
only in `README.md` and `package.json`.

[Publication run 51913569851](https://github.com/clintongormley/waitron/actions/runs/51913569851)
published `0.2.181` from Waitron `ec5ed08bdfe7fc4c6d2697b9db9d0052490e5b27`.
Comparing the installed contract with `0.2.165` using `diff -qr` showed differences
only in `README.md` and `package.json`.

Version `0.2.165` has the same JavaScript, type declarations and licence files as `0.2.163`.
Only the README and `package.json` differ, in the version and source commit they name. It records
Waitron source `b242ca14bcf1e1c1082f32567363aa90f488bee8`, matching
[publication run 50921084248](https://github.com/clintongormley/waitron/actions/runs/50921084248).

[Publication run 50718099793](https://github.com/clintongormley/waitron/actions/runs/50718099793)
published both packages at `0.2.163` from Waitron `c8473b8c53491e9385236f96be84e075f6be319e`.
Both archives matched their lockfile SHA512 values. The contract JavaScript and type
declarations matched `0.2.158`.

Version `0.2.158` adds `pairingGoLivePayload`, which builds the payload a box signs
to pair for going live. It records Waitron source
`ed75819c44add6b4ddbdf8b82d36f216325418f4`, matching
[publication run 50194997681](https://github.com/clintongormley/waitron/actions/runs/50194997681).

Version `0.2.130` defines the relay’s shared failed-message reasons, including
`recipient_refused`. It records Waitron source
`2c3a89a60ff478b8a8072b5f69cc0361ffa9d757`, matching
[publication run 48866468880](https://github.com/clintongormley/waitron/actions/runs/48866468880).

Version `0.2.127` adds the signed demo setup intent. It records Waitron source
`f60199a7f4e3fc1f0ca4ea3c831ef2722f202e50`, matching
[publication run 48811079847](https://github.com/clintongormley/waitron/actions/runs/48811079847).

Version `0.2.110` has the same signing code and type declarations as `0.2.104`.
It records Waitron source `619e6ddfc935e6916533733e68173be2bba0c883`, matching
[publication run 47549184458](https://github.com/clintongormley/waitron/actions/runs/47549184458).

Version `0.2.104` exports the Spanish tax-number validator used by the test tax-details save.
It records Waitron source `a3bfa5b3935a53eea89c3e8cea436fd62cda7193`, matching
[publication run 47476333512](https://github.com/clintongormley/waitron/actions/runs/47476333512).

Version `0.2.96` adds the emergency handover and spare renewal signing formats.
It records Waitron source `687c6a6ce29d0bdacbba842ca8a0155aa92351cd`, matching
[publication run 47316630137](https://github.com/clintongormley/waitron/actions/runs/47316630137).

Version `0.2.91` adds the planned handover challenge and confirmation readers.
It records Waitron source `7ce4415f8a831735cdfee0d59bb86c278b4831ec`, matching
[publication run 47136187494](https://github.com/clintongormley/waitron/actions/runs/47136187494).

Version `0.2.86` removes the three hosted-menu actions and the retired
`emergency-hosting-code` action. It records Waitron source
`174c9f6e26424e2e9f27760d4078a0d8a54998d0`, matching
[publication run 46781020277](https://github.com/clintongormley/waitron/actions/runs/46781020277).

Version `0.2.55` records Waitron source `eaba6448d0373d64f110bd8b7c614c57cbd05cc0`,
matching [publication run 45807265421](https://github.com/clintongormley/waitron/actions/runs/45807265421).
The signing code and declarations match `0.2.45` byte for byte. Version `0.2.45`
added the signed translation abandon action and accepts pairing proof versions 3, 4 and 5.

For a future contract release, compare Cloud's retained `isPairingUuid`,
base64url/SPKI public-key decoding and SHA-256 key-ID derivation with the new
shared format rules. They must match. Update its reviewed URL and full SHA512 integrity in
`scripts/disposable-tests/private-packages.py` and its filename-to-digest entry in
`deploy/disposable-tests/session.py`. Keep approved historical releases. Publish a
matched controller and host recipe through the existing installer before adopting
the new application pin. Follow the [private package and proof instructions](../deploy/disposable-tests/README.md).
For each release, run guest-tools, local-runtime and cancellation proofs against
the published support. Use a capture whose lockfile imports the contract to prove
actual frozen and offline installation; merely seeding an archive into the guest
store does not qualify adoption. Keep Cloud-only trust and fixed-vector checks;
remove a duplicate format check only when the pinned Waitron source tests it at
least as strictly. The existing daily Dependabot configuration includes the
signing package; read the first run after adoption to confirm access. Each proposed update still
needs this review and publication path.

## Install locally

Use pnpm 9.15.0 and authenticate GitHub CLI with package-read permission:

```sh
gh auth refresh --hostname github.com --scopes read:packages
```

A pnpm token helper can read that login without copying its token into the repository
or another credential file. Create an executable at a stable local path:

```sh
mkdir -p "$HOME/.config/waitron"
cat > "$HOME/.config/waitron/github-package-token" <<'SH'
#!/bin/sh
exec gh auth token --hostname github.com
SH
chmod 700 "$HOME/.config/waitron/github-package-token"
```

Add this entry to your **user** `~/.npmrc`, replacing the example with your absolute
home path. Keep any unrelated settings. If you already configured GitHub registry
authentication, use that configuration instead of adding a competing credential.

```ini
//npm.pkg.github.com/:tokenHelper=/Users/your-name/.config/waitron/github-package-token
```

The project registry mapping routes only `@waitron-io` packages to GitHub. Other
packages continue to use the normal npm registry. CI uses `actions/setup-node` with
`NODE_AUTH_TOKEN` supplied only to the installation step, plus package-read permission.
It does not need your personal credential.

## Verify the consumer

Cloud pins `@waitron-io/ui-core@0.2.201` and Lit `3.3.3` in `apps/portal`,
`packages/ui-smoke` and the workspace lockfile. The registration package pins the same UI release for email. Install from that lockfile,
then run:

```sh
pnpm --filter @waitron-cloud/ui-smoke exec playwright install chromium
pnpm test:ui
pnpm typecheck
```

The test checks all three exact consumer versions against the installed version and the
reviewed Waitron source commit, bundles
from installed JavaScript, renders controls in Chromium and verifies input names,
autocomplete, button interaction and light/dark tokens. Its declaration check keeps
`skipLibCheck` disabled. A local file dependency fails the version check. The normal
`pnpm test` includes this fixture; it is test infrastructure, not an account screen.

Version `0.2.201` records Waitron source
`d6ddd7f5b9fac0bb44b7ed6e0cbc44855aa7b9ce`, matching
[publication run 52661223395](https://github.com/clintongormley/waitron/actions/runs/52661223395). Its installed `dist/LICENSE` and
`dist/LICENSE-GRANTS.md` match that source commit byte for byte. The source
package's own version remains `0.1.0`; publication assigns the registry version
without changing the source manifest. The earlier `0.2.1` local qualification used the GitHub CLI
token helper, the smoke browser and declaration checks, `pnpm typecheck`, and the
portal's four English/Spanish, light/dark accessibility cases. Screens were also
inspected at 390 and 1280 pixels. CI must install with its own temporary
package-read token.

Use the [automatic update review steps](#review-automatic-dependency-updates)
when Dependabot opens an upgrade PR. If you prepare an update manually, keep
all three consumers and the lockfile on the same verified release and follow those
same review steps.

References: [GitHub's npm registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry),
[package access](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility),
and [pnpm token helpers](https://pnpm.io/npmrc#urltokenhelper).
