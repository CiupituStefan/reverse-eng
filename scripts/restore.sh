#!/usr/bin/env bash
# Restores a Custos backup created by scripts/backup.sh into the running stack.
#   scripts/restore.sh /var/backups/custos/custos-20261129T023000Z.tar[.gpg]
# The SAME DATA_ENCRYPTION_KEY must be configured, otherwise encrypted fields stay unreadable.
set -euo pipefail
cd "$(dirname "$0")/.."
ARCHIVE=${1:?usage: restore.sh <archive>}
ENV_FILE=${ENV_FILE:-infrastructure/.env}
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && set -a && . "$ENV_FILE" && set +a
COMPOSE="docker compose -f infrastructure/docker-compose.yml --env-file $ENV_FILE"

[ -f "$ARCHIVE.sha256" ] && sha256sum -c "$ARCHIVE.sha256"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
if [[ "$ARCHIVE" == *.gpg ]]; then
  gpg --batch --pinentry-mode loopback --passphrase "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}" -d "$ARCHIVE" > "$WORK/b.tar"
else
  cp "$ARCHIVE" "$WORK/b.tar"
fi
tar -C "$WORK" -xf "$WORK/b.tar"

read -r -p "This REPLACES the current database and screenshots. Type 'restore' to continue: " ok
[ "$ok" = "restore" ] || { echo "aborted"; exit 1; }

$COMPOSE stop api
$COMPOSE exec -T postgres pg_restore -U custos -d custos --clean --if-exists --no-owner < "$WORK/custos.pgdump"
$COMPOSE run --rm --no-deps -T --entrypoint sh api -c 'rm -rf /data/storage/* && tar -C /data -xf -' < "$WORK/storage.tar"
$COMPOSE start api
echo "restore complete"
