# Monitor the Spain account portal from outside Cloud

Use the designated Hetzner Debian 13 CI host with Python 3 and systemd.
Choose the host without the CI controller.
The timer checks `https://es.waitron.io/api/health/ready` every minute through
public DNS and verifies the HTTPS certificate. Only HTTP 200 with JSON status
`ready` counts. The probe has a 20-second deadline. A gap over 90 seconds breaks the current
observation streak. A confirmed outage stays open across missed checks.
After three minutes of fresh failures, the checker sends one email to the
operator. It retries a refused send on the next failed check. Two good checks at
least a minute apart close the outage. The journal and local outage state hold
outcomes and times. The email identifies the public portal.

## Enrol the designated host

Record the host’s German location and effective journal retention. Verify its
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
The checker starts with fresh state. Host downtime, a full disk or a relay
failure can delay or prevent a page. An independent check of the checker remains open.
