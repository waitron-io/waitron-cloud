# Run the Spain account portal on one host

Use this stack to rehearse account startup and signed box pairing over HTTPS. The box continues to run the venue. PostgreSQL keeps pairing requests across container restarts. Public signup stays closed by default. You can [invite one owner](#invite-one-owner), who then receives account email through the optional email worker. The guest menu needs further work before launch, and [live email has its own list](../../docs/production-email-implementation.md#what-the-live-step-needs).

## Start a local rehearsal

From the repository root, build the image from the same revision as this Compose file. The build command passes your package-read token to BuildKit as a secret for that command.

```sh
export LOCAL_STACK_IMAGE_TAG=one-host
NODE_AUTH_TOKEN="$(gh auth token --hostname github.com)" docker compose build bootstrap
install -d -m 700 "$HOME/.config/waitron-one-host"
install -m 600 deploy/one-host/.env.example "$HOME/.config/waitron-one-host/.env"
```

Keep the `.env` file and your TLS private key outside the repository so the image build cannot copy them. Use a URL-safe database password such as the output of `openssl rand -hex 32`. Generate independent 32-byte hexadecimal values for `CLOUD_HTTP_RATE_KEY` and for each of the email, factor and pairing key sets. Enter each key set as a JSON object such as `{"local":"<generated-hex-key>"}`. The object key must match the corresponding active key ID. For `CLOUD_INSTALLATION_ISSUER_KEY`, generate an Ed25519 private key and encode its PKCS#8 DER bytes as base64url.

Run Compose from a shell without exported `CLOUD_*` variables, since Compose gives shell values precedence over the settings file. Set `CLOUD_HTTPS_HOST` to the hostname and, for a port other than 443, the port that clients use. Use an explicit listening IP and port in `CLOUD_HTTPS_BIND`. The sample binds to loopback. Set `CLOUD_TLS_PEM` to the absolute path of the file containing the certificate chain and its private key. Set `CLOUD_PASSWORD_CORPUS` to the absolute path of a file of SHA-256 password hashes, one hexadecimal digest per line. The private network uses `10.79.0.0/24`, so run it on a Docker host where that subnet is free.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml up -d --wait --wait-timeout 90
curl --fail --cacert "$HOME/.config/waitron-one-host/local-ca.pem" \
  --resolve account.example.test:8443:127.0.0.1 \
  https://account.example.test:8443/api/health/ready
```

Use the certificate authority that signed your local certificate in `--cacert`. Open the same origin in a browser to reach the portal. The account waits for the migration job to finish and checks the recorded migrations before listening. The HTTPS proxy is the only service with a host port. It replaces incoming forwarding headers with the peer address it sees. When Docker forwards loopback connections from its bridge gateway, those connections share the gateway’s rate limit.

## Invite one owner

Add the owner's address and your mail relay to the settings file:

```dotenv
CLOUD_SIGNUP_EMAIL=owner@example.test
CLOUD_SMTP_HOST=relay.example.test
CLOUD_SMTP_PORT=465
CLOUD_SMTP_USER=<application user>
CLOUD_SMTP_PASSWORD=<application credential>
CLOUD_MAIL_FROM=accounts@example.test
```

If a private authority signed the relay's certificate, set `CLOUD_SMTP_CA_FILE` to the absolute path of that authority's PEM file.

The address opens the signup pages. `--profile email` on the same `up` command starts the email worker, and without it nobody receives the link. Keep the profile on every later command: `down` without it leaves the worker and its network running.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml --profile email up -d --wait --wait-timeout 90
```

`up` succeeds even when a mail setting is wrong or the relay is unreachable. Check delivery yourself: request the owner's link on the signup page, then read the queue counts. `sent` rises when the relay accepts the message; confirm that it arrived in the owner's inbox. `pending` with a rising `failures` count means Cloud is still retrying, and `failed` means it has stopped. If the counts do not move, read the worker's log with `logs email-worker`.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml --profile email \
  run --rm --no-deps -T email-worker node packages/registration/src/email-worker-cli.ts --status
```

Cloud sends a signup link to that address only. Anyone else who asks gets the same reply and no email, and a link sent earlier to another address stops working. The proxy learns that signup is open but not the address. Leave `CLOUD_SIGNUP_EMAIL` out of the file to keep signup closed: an empty or invalid value stops the account service at start. The worker exits if a mail setting is missing or malformed, and Compose keeps restarting it. The relay must follow the [worker's TLS and sign-in rules](../../docs/production-email-implementation.md#configure-the-worker).

While the address is set, a person invited to take over a business cannot create an account. You can name one address only.

Keep `CLOUD_FACTOR_POLICY` from the sample file, which holds the [Spain sign-in policy](../../docs/superpowers/plans/2026-11-30-d667-spain-layout-build.md#spain-sign-in-policy). Without it, a correct password in a new browser gets a 503 because Cloud cannot send the sign-in code.

## Rehearse demo and preparation venues

For a local demo signup rehearsal, set `CLOUD_DEMO_PAIRING=true` in the Compose settings file and keep the HTTPS listener on loopback. This opens the existing signup pages and accepts the signed demo setup request. The browser test in `apps/portal/test/pairing-browser.test.ts` supplies a local Mailpit inbox for signup and sign-in codes. The account service checks for expired demos every minute, including when signup is closed. Keep the setting unset on the real Cloud until the matching Waitron release is ready.

Enable `CLOUD_PREPARATION_PAIRING=true` for a local Prepare rehearsal and sign in with a verified account. When you save setup, Cloud creates a preparation venue. The registered box can then renew its lease in the `test` environment. To rehearse preparation snapshots and recovery, run the [local capture adapter and worker](../../docs/authenticated-captures.md#enable-the-local-adapter) with their storage, verifier and recovery code settings.

With a local gateway and DNS fixture, set `CLOUD_CUSTOMER_MENU_CELLS` to the real and preparation cell UUIDs in that order, separated by a comma. Set `CLOUD_STAFF_CERTIFICATES=1` so the paired box can start its menu listener with its own certificate. The private account listener checks each guest request against the recorded box, cell and public name. Use the [customer menu settings](../../docs/waitron-integration-contract.md#box-tunnel-key-submission) to set up the gateway and the lasting DNS zone.

To back up the database every night, follow [Nightly backup to Madrid and Paris](../../docs/database-recovery.md#nightly-backup-to-madrid-and-paris).

## Stop the stack

To stop the stack while keeping pairing data, run the same Compose command with `down` instead of `up -d --wait --wait-timeout 90`. Keep the PostgreSQL volume and the same runtime keys when bringing it back up.
