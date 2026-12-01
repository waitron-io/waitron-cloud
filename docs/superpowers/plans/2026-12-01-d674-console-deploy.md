# D674 — Start a deployment from the worldwide console

When dispatch is configured, a signed-in admin can choose a country, enter a reviewed release’s full commit SHA and select **Start deployment**. The console shows “Request sent” with a GitHub run link. A successful run publishes the request. The country site owns the rollout and its approvals.

This is the watcher’s 1 December 2026 01:52 CET assignment. The lane queue records Claude’s review and watcher clearance of the D114 plan that landed in #1283. This build plan has its own review and clearance. Lane J opens one PR within three working hours and lands it after CI. Estimate 300 product and 240 test lines. [D114 section 2](2026-11-17-d114-release-waves.md#2-start-that-release-from-the-worldwide-console)

## Console

In `packages/account-http/src/worldwide/app.ts`, add `POST /api/console/deploy` only when configured. Reuse the exact Origin check, console write rate limit, bounded JSON and `ConsoleAuth.session(token, csrfHeaderOrEmpty)`. Accept a lowercase `country` whose uppercase code is configured in `CountryReadiness.origins`, and a full 40-character lowercase hex `release_sha`. Return `deployEnabled: true` in the authenticated session response when enabled. The portal reads it on load and after passkey sign-in or enrolment.

Add `worldwide/github-dispatch.ts` beside `app.ts`. Use Node crypto to sign the App credential, then request an installation token for only `waitron-cloud` with Actions write. Request run details using API version `2026-03-10`. Send the two inputs to the fixed repository `waitron-io/waitron-cloud`, workflow `country-release.yml` and ref `main`. Require HTTP 200 and a positive safe integer `workflow_run_id`. Build the canonical GitHub link from that ID. Use fixed HTTPS endpoints. Bound requests, refuse redirects and keep credentials and provider bodies private. A repeated start can create a second run. D673 reads back an already published request. [GitHub dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

In `worldwide/server-cli.ts` and `deploy/kubernetes/worldwide.yaml`, use `CONSOLE_GITHUB_CLIENT_ID`, `CONSOLE_GITHUB_INSTALLATION_ID` and `CONSOLE_GITHUB_PRIVATE_KEY` as an optional all-or-none group. Only the API container receives the private key from a Secret. In `apps/portal/src/worldwide.ts`, reuse Lit and shared controls for the labelled form. Announce the localised result and link in the existing `role="status"` region.

## Publication

Create `.github/workflows/country-release.yml` with `workflow_dispatch`, inputs `country` and `release_sha`, and job `publish`. The job requires the canonical repository, protected `refs/heads/main`, and original `github.actor_id` and current `github.triggering_actor` matching the App. Use repository variables `COUNTRY_RELEASE_APP_ACTOR_ID`, `COUNTRY_RELEASE_APP_LOGIN` and `COUNTRY_RELEASE_REVIEWED_BRANCH`. Require each setting to be nonempty. Check the exact ref before checkout because Actions compares expressions without case. Check out `github.sha` with credentials unpersisted. Pass inputs as data and validate country against a workflow allowlist and SHA as 40 lowercase hex characters.

Use the job’s separate Contents-write `GITHUB_TOKEN` in URL-scoped Git configuration, outside the URL. Write a runner temporary JSON file with `country`, `repository` and `releaseBranch`. Use the validated country, fixed repository and reviewed branch outside `deploy-requests/`. Run `node scripts/country-release.mjs publish <config-file> <release-sha>`. It checks reviewed ancestry, the digest and manifests, then appends to `deploy-requests/<country>` without force. Use Node’s built-ins throughout the workflow. The held-patch case stays with D114 stopped-release work.

## Checks and delivery

Use failing tests first. `worldwide-http.test.ts` checks session, anti-forgery token, Origin, rate limits and invalid input with zero GitHub calls on refusal. Inject a fake endpoint through the test transport to check the two fixed requests, canonical link, 204, timeout and no retry. Preserve the existing 404 checks. `worldwide-browser.test.ts` checks visibility, keyboard submission and the announced link. Name the language selector and inspect English and Spanish, light and dark, at 390 and 1280 pixels. Reuse `scripts/country-release.test.mjs` and a local bare Git repository to exercise the actual publication command. Read the workflow policy and lint it with actionlint 1.7.12. Run `pnpm typecheck` and update `docs/local-deployment.md` and `docs/backlog.md`.

Qualify locally with synthetic credentials and endpoints. The live decision covers App installation, the reviewed branch and request-branch protections, and a live dispatch. Explain that Actions write can also start other workflows and cancel, rerun or delete runs in this repository. [GitHub run permissions](https://docs.github.com/en/rest/actions/workflow-runs)
