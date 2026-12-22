# Monitor the Spain account portal from outside Cloud

Use the designated Hetzner Debian 13 CI host with Python 3 and systemd.
Choose the host without the CI controller.
The timer checks `https://es.waitron.io/api/health/ready` every minute through
public DNS and verifies the HTTPS certificate. Only HTTP 200 with JSON status
`ready` counts. The probe has up to 20 seconds to finish after name lookup, and
systemd stops any run after 45 seconds. A gap over 90 seconds breaks the current
observation streak. A confirmed outage stays open across missed checks.
After three minutes of fresh failures, the checker sends one email to the
operator. It retries a refused send on the next failed check. Two good checks at
least a minute apart close the outage. The journal and local outage state hold
outcomes and times. The email identifies the public portal.

When the portal answers ready, the checker also reads the end date of its HTTPS
certificate. At 21 days or fewer left, it sends one email with that date. There
is no reminder. It retries a refused send on the next ready check, and can warn
again once more than 21 days remain. A check stopped just after the relay accepts
the email can send it twice. This runs after the outage check has saved
its result and keeps its own marker file, so it does not change outage alerts.
On a host that is already enrolled, run the installer below again to get it.

## Enrol the designated host

Record the host’s EU location and effective journal retention. Verify its
SSH fingerprint and the approved sender, one verified recipient and scoped
Paris SMTP credential. Check the selected relay port with certificate-verified
TLS from the host. Record the owner’s approval for the controlled email before
enabling the timer with real settings.

Keep the JSON settings in a private mode-600 file. Supply `host`, numeric
`port` (465, or 2465 if qualified), `sender`, `recipient`, `username` and
`password`. Use the Paris SMTP credential for `username` and `password`.

```sh
bash deploy/outside-monitor/install.sh VERIFIED_HOST /private/path/smtp.json
```

The installer uses the verified, shared SSH connection. Systemd loads the mail
settings from a root-owned credential file and runs the check under its own
user. Compare the CI startup service’s activation time before and after the
install. The installer reports whether the timer is enabled and its next run.
Use `journalctl -u waitron-outside-monitor.service` on the host for check results.

A normal reboot brings the timer back with its saved outage state. On a fresh
OS install, enrol the host again after independently verifying its new SSH key.
The checker starts with fresh state. Host downtime or a relay failure can delay
or prevent a page. If the checker cannot save its state, for example on a full
disk, it can miss an alert or repeat one the relay already accepted. An
independent check of the checker remains open.
