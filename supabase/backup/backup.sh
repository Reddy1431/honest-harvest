#!/usr/bin/env bash
# Makes one encrypted copy of all data, then proves that it can be restored.
# Use, from the main folder: BACKUP_PASSWORD=... bash supabase/backup/backup.sh <database address> <file to write>
# The proof uses a throwaway database on this computer (Docker and the Supabase CLI). docs/RUNBOOK.md explains the rest.
set -euo pipefail
from="${1:?Give the database address}" file="${2:?Give the file to write}" test_db=postgresql://postgres:postgres@127.0.0.1:54322/postgres
: "${BACKUP_PASSWORD:?Set BACKUP_PASSWORD}"
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# These tables never lose a row, so a good copy has at least as many rows as we count before copying.
rows() { psql "$1" -v ON_ERROR_STOP=1 -qtAXc "select (select count(*) from public.orders) + (select count(*) from public.order_items) + (select count(*) from public.payments)
  + (select count(*) from public.refunds) + (select count(*) from public.purchases) + (select count(*) from public.batches) + (select count(*) from public.stock_movements)"; }

before=$(rows "$from")
supabase db dump --remote="$from" -f "$work/data.sql" --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes
gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 -o "$file" "$work/data.sql" 3<<< "$BACKUP_PASSWORD"

supabase stop --no-backup > /dev/null
supabase db start
bash "$(dirname "$0")/restore.sh" "$file" "$test_db"
after=$(rows "$test_db")
[[ "$after" -ge "$before" ]] || { echo "FAILED: $before rows before, $after after restoring"; exit 1; }
echo "ok - restored from the encrypted file: $after rows of orders, payments, refunds, purchases, batches and stock (at least $before expected)"
