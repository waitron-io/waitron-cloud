#!/bin/bash
set -euo pipefail
umask 077

: "${CERTIFICATE_NAME:?}" "${CERTIFICATE_ISSUED_DIR:?}" "${CERTIFICATE_SERVED_DIR:?}" "${CERTIFICATE_COMPOSE_PROJECT:?}"

say() { echo "Portal certificate: $1"; }
fail() { say "stopped, $1" >&2; exit 1; }

served=$CERTIFICATE_SERVED_DIR/proxy.pem
new=$CERTIFICATE_SERVED_DIR/new.pem
trap 'rm -f -- "$new"' EXIT

proxy=$(docker ps --quiet --filter label=com.docker.compose.service=proxy \
  --filter "label=com.docker.compose.project=$CERTIFICATE_COMPOSE_PROJECT") || proxy=
[[ $proxy =~ ^[0-9a-f]+$ ]] || fail 'one running proxy container was not found'

in_proxy() { docker exec --env "NAME=$CERTIFICATE_NAME" --env NEW=/run/one-host/new.pem "$proxy" sh -c "$1" 2>/dev/null; }
certificates() { sed -n '/^-----BEGIN CERTIFICATE-----$/,/^-----END CERTIFICATE-----$/p' | sha256sum; }
serving() { in_proxy 'openssl s_client -showcerts -connect 127.0.0.1:443 -servername "$NAME" </dev/null' | certificates || true; }

rm -f -- "$new"
cat "$CERTIFICATE_ISSUED_DIR/fullchain.pem" "$CERTIFICATE_ISSUED_DIR/privkey.pem" >"$new"
in_proxy 'openssl verify -purpose sslserver -verify_hostname "$NAME" -untrusted "$NEW" "$NEW"' >/dev/null ||
  fail 'the new certificate is not trusted for the portal name'
in_proxy 'printf "defaults\n mode http\n timeout connect 1s\n timeout client 1s\n timeout server 1s\nfrontend check\n bind 127.0.0.1:1 ssl crt %s\n" "$NEW" |
  haproxy -c -f /dev/stdin' >/dev/null || fail 'HAProxy cannot use the new certificate and key'

wanted=$(certificates <"$new")
if cmp -s "$new" "$served" && [[ $(serving) == "$wanted" ]]; then exit 0; fi

# After a power cut, a rename without this could leave an empty file, and HAProxy would not start.
sync -- "$new"
mv -f -- "$new" "$served"
# After `docker kill`, Docker would not start the proxy again following a crash or a reboot.
in_proxy 'kill -USR2 1' || fail 'HAProxy did not accept the reload'
for ((attempt = 0; attempt < 20; attempt++)); do
  if [[ $(serving) == "$wanted" ]]; then say 'the portal serves the new certificate'; exit 0; fi
  sleep 1
done
fail 'the portal does not serve the new certificate'
