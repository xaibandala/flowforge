#!/bin/sh
# Daily logical backup of the flowforge database (docker-compose.prod.yml `backup` service).
# Restore: docs/deployment/deployment.md, "Restoring a backup".
set -eu
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
while true; do
  file="/backups/flowforge-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
  # --single-transaction: a consistent snapshot of InnoDB tables without locking writers.
  if mysqldump -h "$MYSQL_HOST" -uroot --single-transaction --routines --triggers \
      --set-gtid-purged=OFF --databases flowforge | gzip > "$file.partial"; then
    mv "$file.partial" "$file"
    echo "backup: wrote $file"
  else
    rm -f "$file.partial"
    echo "backup: mysqldump failed" >&2
  fi
  find /backups -name 'flowforge-*.sql.gz' -mtime "+$KEEP_DAYS" -delete
  sleep 86400
done
