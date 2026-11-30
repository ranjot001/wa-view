#!/usr/bin/env bash
# Copies the app from the old Supabase project to a new one (e.g. Virginia -> Mumbai).
#
# Needs: pg_dump/psql 15+ (brew install libpq), node 18+.
# Env:
#   OLD_DB_URL / NEW_DB_URL   Session-pooler connection strings (Dashboard → Connect →
#                             "Session pooler"), password filled in.
#   OLD_SUPABASE_URL / OLD_SERVICE_KEY, NEW_SUPABASE_URL / NEW_SERVICE_KEY
#
# What it does:
#   1. Creates the schema on the new project (migrations 0001–0005).
#   2. Copies data with the same IDs: auth users + identities (so passwords and logins
#      keep working), profiles, conversations, messages, settings.
#   3. Copies chat media files and rewrites their URLs to the new project.
# Safe to re-run on an empty new project; refuses if the new project already has messages.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${OLD_DB_URL:?}" "${NEW_DB_URL:?}" "${OLD_SUPABASE_URL:?}" "${OLD_SERVICE_KEY:?}" "${NEW_SUPABASE_URL:?}" "${NEW_SERVICE_KEY:?}"
export PATH="/opt/homebrew/opt/libpq/bin:$PATH"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== 1/4 Schema on the new project"
for f in supabase/migrations/000{1,2,3,4,5}_*.sql; do
  echo "   $f"
  psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done

existing=$(psql "$NEW_DB_URL" -tAc "select count(*) from public.messages")
if [ "$existing" != "0" ]; then
  echo "New project already has $existing messages — refusing to copy twice." >&2
  exit 1
fi

echo "== 2/4 Dumping data from the old project"
pg_dump "$OLD_DB_URL" --data-only --no-owner --no-privileges \
  -t auth.users -t auth.identities \
  -t public.profiles -t public.conversations -t public.messages -t public.app_settings \
  -f "$WORK/data.sql"

echo "== 3/4 Restoring into the new project (triggers off so nothing is created twice)"
# app_settings row 1 is seeded by 0004; replace it with the old one.
psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q -c "delete from public.app_settings"
{
  echo "set session_replication_role = replica;"
  cat "$WORK/data.sql"
  echo "set session_replication_role = origin;"
} | psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q --single-transaction

echo "== 4/4 Copying chat media"
node scripts/region-move/copy-media.mjs

echo
echo "Counts on the new project:"
psql "$NEW_DB_URL" -tAc "select 'users', count(*) from auth.users union all
  select 'profiles', count(*) from public.profiles union all
  select 'conversations', count(*) from public.conversations union all
  select 'messages', count(*) from public.messages"
echo "Done."
