#!/bin/bash
set -euo pipefail

if [[ $# != 2 || ! -f $2 ]]; then
  echo 'Usage: install.sh VERIFIED_HOST PRIVATE_SMTP_JSON' >&2
  exit 2
fi
host=$1
source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
local_stage=$(mktemp -d)
trap 'rm -r -- "$local_stage"' EXIT
install -m 600 -- "$2" "$local_stage/smtp.json"

remote=$(cat <<'REMOTE'
set -euo pipefail
. /etc/os-release
if [[ "$ID:$VERSION_ID" != debian:13 || $EUID != 0 || ! -x /usr/bin/python3 ]]; then
  echo 'The outside monitor requires root and Python 3 on Debian 13' >&2
  exit 2
fi
umask 077
stage=$(mktemp -d)
trap 'rm -r -- "$stage"' EXIT
tar -xf - -C "$stage" --no-same-owner --no-same-permissions
unit=waitron-outside-monitor
systemd-analyze verify "$stage/$unit.service" "$stage/$unit.timer"
install -d -m 0755 "/opt/$unit"
install -d -m 0700 "/etc/$unit"
install -m 0644 "$stage/check.py" "/opt/$unit/check.py"
install -m 0600 "$stage/smtp.json" "/etc/$unit/smtp.json"
install -m 0644 "$stage/$unit.service" "$stage/$unit.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now "$unit.timer"
systemctl is-enabled "$unit.timer"
systemctl list-timers --all "$unit.timer"
REMOTE
)

COPYFILE_DISABLE=1 tar --no-xattrs -cf - -C "$source_dir" check.py waitron-outside-monitor.service waitron-outside-monitor.timer \
  -C "$local_stage" smtp.json |
  bash "$source_dir/../disposable-tests/ssh.sh" "$host" "bash -c $(printf '%q' "$remote")"
