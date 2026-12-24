#!/bin/sh
# Daily backup of the database, vault files and WhatsApp logins. Keeps the last 7.
# The archives contain customer data and logins: keep them private.
set -eu
umask 077
cd "$(dirname "$0")/.."
mkdir -p backups
stamp=$(date +%Y-%m-%d_%H%M)

docker compose exec -T mongo sh -c 'mongodump --quiet --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db siusho' > "backups/db_$stamp.gz.tmp"
mv "backups/db_$stamp.gz.tmp" "backups/db_$stamp.gz"

# tar exits with 1 when a file changes while being read, which is normal for live logins
tar -czf "backups/files_$stamp.tar.gz" data baileys_auth_info wa_sessions vault_files || [ $? -eq 1 ]

for prefix in db files; do
    ls -1t backups/${prefix}_* | tail -n +8 | xargs -r rm --
done
echo "Backup done: $stamp"
