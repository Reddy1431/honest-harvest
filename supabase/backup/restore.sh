#!/usr/bin/env bash
# Puts a backup into a NEW project that has our tables (all files in supabase/migrations) and no orders yet.
# Use: BACKUP_PASSWORD=... bash supabase/backup/restore.sh <backup file> <address of the new database>
set -euo pipefail
file="${1:?Give the backup file}" to="${2:?Give the address of the new database}"
: "${BACKUP_PASSWORD:?Set BACKUP_PASSWORD}"
[[ "$(psql "$to" -v ON_ERROR_STOP=1 -qtAXc 'select count(*) from public.orders')" == 0 ]] || { echo "Refused: this database already has orders. A restore would replace them"; exit 1; }
# Everything in one step: either all of it is restored or nothing changes. "replica" switches off our triggers, so that no rule runs twice.
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$file" 3<<< "$BACKUP_PASSWORD" | psql "$to" --single-transaction -v ON_ERROR_STOP=1 -qX \
  -c 'set session_replication_role = replica' \
  -c "do \$\$ begin execute (select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ' cascade' from pg_tables where schemaname in ('public', 'private')); end \$\$" \
  -c 'delete from storage.buckets' -f - > /dev/null
