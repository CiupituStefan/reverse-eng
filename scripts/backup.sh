#!/usr/bin/env bash
# Custos backup: PostgreSQL dump + encrypted screenshot store, local + optional off-site.
#
#   scripts/backup.sh                  # uses infrastructure/.env
#   crontab: 30 2 * * * /opt/custos/scripts/backup.sh >> /var/log/custos-backup.log 2>&1
#
# Data inside the dump is already encrypted at field level; the archive itself is
# additionally encrypted with the backup passphrase (age or gpg) when available.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-infrastructure/.env}
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && set -a && . "$ENV_FILE" && set +a

BACKUP_DIR=${BACKUP_DIR:-/var/backups/custos}
RETENTION=${BACKUP_RETENTION_DAYS:-14}
COMPOSE="docker compose -f infrastructure/docker-compose.yml --env-file $ENV_FILE"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

echo "[$STAMP] dumping database"
$COMPOSE exec -T postgres pg_dump -U custos -d custos --format=custom --no-owner > "$WORK/custos.pgdump"

echo "[$STAMP] archiving screenshot store"
$COMPOSE exec -T api tar -C /data -cf - storage > "$WORK/storage.tar"

ARCHIVE="$BACKUP_DIR/custos-$STAMP.tar"
tar -C "$WORK" -cf "$ARCHIVE" custos.pgdump storage.tar
if [ -n "${BACKUP_PASSPHRASE:-}" ] && command -v gpg >/dev/null; then
  gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" --symmetric --cipher-algo AES256 -o "$ARCHIVE.gpg" "$ARCHIVE"
  rm -f "$ARCHIVE"
  ARCHIVE="$ARCHIVE.gpg"
fi
chmod 600 "$ARCHIVE"
sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
echo "[$STAMP] wrote $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"

if [ -n "${RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null; then
  echo "[$STAMP] copying off-site to $RCLONE_REMOTE"
  rclone copy "$ARCHIVE" "$RCLONE_REMOTE"
  rclone copy "$ARCHIVE.sha256" "$RCLONE_REMOTE"
fi

find "$BACKUP_DIR" -name 'custos-*.tar*' -type f -mtime +"$RETENTION" -delete
echo "[$STAMP] done"
