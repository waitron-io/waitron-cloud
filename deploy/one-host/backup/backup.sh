#!/bin/bash
set -euo pipefail
umask 077

: "${STATE_DIRECTORY:?}" "${BACKUP_COMPOSE_PROJECT:?}"
: "${BACKUP_MADRID_BUCKET:?}" "${BACKUP_MADRID_KEY:?}" "${BACKUP_PARIS_BUCKET:?}" "${BACKUP_PARIS_KEY:?}"

say() { echo "Cloud backup: $1"; }
fail() { say "stopped, $1" >&2; exit 1; }

work=$STATE_DIRECTORY/work
rm -rf -- "$work"
mkdir -- "$work"
trap 'rm -rf -- "$work"' EXIT

# After a restart the timer can catch up before PostgreSQL is ready.
for ((attempt = 0; attempt < 30; attempt++)); do
  postgres=$(docker ps --quiet --filter health=healthy --filter label=com.docker.compose.service=postgres \
    --filter "label=com.docker.compose.project=$BACKUP_COMPOSE_PROJECT" 2>/dev/null) || postgres=
  [[ -z $postgres ]] || break
  sleep 2
done
[[ $postgres =~ ^[0-9a-f]+$ ]] || fail 'one healthy PostgreSQL container was not found'

database_kib=$(docker exec "$postgres" psql -U cloud -d cloud -XAtqc \
  'SELECT pg_database_size(current_database()) / 1024') || fail 'the database size could not be read'
free_kib=$(df -Pk "$work" | awk 'NR == 2 {print $4}')
# Twice the database's size plus 1 GiB.
((free_kib >= 2 * database_kib + 1048576)) || fail 'there is not enough free disk space'

object=cloud-$(date -u +%Y%m%dT%H%M%SZ).dump
dump=$work/$object
docker exec "$postgres" pg_dump -U cloud -d cloud -Fc \
  '--exclude-table-data=*.remote_forward_observations' >"$dump" || fail 'the dump failed'
say 'database dumped'

# pg_restore --list accepts a file cut in half, so read every row back.
docker exec -i "$postgres" pg_restore -f /dev/null <"$dump" || fail 'the dump cannot be read back'
say 'dump read back'

hex=$(sha256sum "$dump" | cut -c 1-64)
# shellcheck disable=SC2059
checksum=$(printf "$(sed 's/../\\x&/g' <<<"$hex")" | base64)

# Amazon's errors can name the bucket and key, so print only the error code.
amazon_code() { sed -n 's/.*An error occurred (\([A-Za-z0-9]*\)).*/ (\1)/p' "$work/error"; }

upload() {
  local place=$1 region=$2 bucket=$3 key=$4 reply encryption used_key stored
  reply=$(aws s3api put-object --region "$region" --bucket "$bucket" --key "$object" --body "$dump" \
    --checksum-sha256 "$checksum" --server-side-encryption aws:kms --ssekms-key-id "$key" \
    --if-none-match '*' \
    --query '[ServerSideEncryption,SSEKMSKeyId,ChecksumSHA256]' --output text 2>"$work/error") ||
    fail "the $place upload failed$(amazon_code)"
  read -r encryption used_key stored <<<"$reply"
  [[ $encryption == aws:kms && $used_key == "$key" && $stored == "$checksum" ]] ||
    fail "the $place reply does not match its key and checksum"
  say "$place copy stored"
}
upload Madrid eu-south-2 "$BACKUP_MADRID_BUCKET" "$BACKUP_MADRID_KEY"
upload Paris eu-west-3 "$BACKUP_PARIS_BUCKET" "$BACKUP_PARIS_KEY"

rm -f -- "$dump" || fail 'the local copy could not be deleted'
aws cloudwatch put-metric-data --region eu-west-3 --namespace Waitron/CloudBackup \
  --metric-name BackupDone --value 1 2>"$work/error" || fail "the success report failed$(amazon_code)"
say 'done'
