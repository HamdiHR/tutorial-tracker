#!/bin/bash
# Runs the REAL scripts/migrate-hosted.js against throwaway local databases to prove the environment guard:
# an empty DB becomes staging, a staging build cannot migrate a production-labelled or unlabelled-with-data DB, production adopts an old DB.
# Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres bash hosted/test/guard-test.sh
set -u
export PGOPTIONS="-c client_min_messages=warning"
D=$(cd "$(dirname "$0")/.." && pwd); R=$(cd "$D/.." && pwd)
PGP=${PGPORT:-5544}
fail=0
ok() { echo "PASS $1"; }
bad() { echo "FAIL $1"; fail=1; }
fresh() { psql -X -q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null && psql -X -q -d "$1" -f "$D/test/stub-supabase.sql" >/dev/null 2>&1; }
mig() { # db, env vars...
  local db=$1; shift
  ( cd "$R" && env -i PATH="$PATH" HOME="$HOME" "$@" POSTGRES_URL="postgres://${PGUSER:-postgres}${PGPASSWORD:+:$PGPASSWORD}@localhost:$PGP/$db" node --disable-warning=ExperimentalWarning scripts/migrate-hosted.js --force ) 2>&1
}
label() { psql -X -tA -d "$1" -c "select value from tt_instance where key='env'" 2>/dev/null; }

fresh tt_guard
out=$(mig tt_guard APP_ENV=staging); [ $? -eq 0 ] && [ "$(label tt_guard)" = staging ] && ok "empty database is labelled staging and migrated" || { bad "empty database -> staging"; echo "$out"; }
out=$(mig tt_guard APP_ENV=staging); [ $? -eq 0 ] && ok "staging build migrates a staging database again" || { bad "staging re-run"; echo "$out"; }
out=$(mig tt_guard APP_ENV=production); [ $? -ne 0 ] && echo "$out" | grep -q "REFUSED" && [ "$(label tt_guard)" = staging ] && ok "production build refuses a staging database, label unchanged" || { bad "production vs staging"; echo "$out"; }
out=$(mig tt_guard); [ $? -ne 0 ] && ok "build with unknown environment refuses" || { bad "unknown environment"; echo "$out"; }

fresh tt_guard2
mig tt_guard2 APP_ENV=staging >/dev/null
psql -X -q -d tt_guard2 -c "delete from tt_instance" -c "insert into tt_profiles (user_id,email,role) values (gen_random_uuid(),'a@x.com','owner')" >/dev/null
out=$(mig tt_guard2 APP_ENV=staging); [ $? -ne 0 ] && echo "$out" | grep -q "already has data" && ok "staging build refuses an unlabelled database that has data" || { bad "unlabelled with data (staging)"; echo "$out"; }
out=$(mig tt_guard2 VERCEL_ENV=production); [ $? -eq 0 ] && [ "$(label tt_guard2)" = production ] && ok "production build adopts an existing database and labels it" || { bad "production adopt"; echo "$out"; }
out=$(mig tt_guard2 VERCEL_ENV=preview); [ $? -ne 0 ] && ok "a Vercel preview build now refuses that production database" || { bad "preview vs production"; echo "$out"; }

fresh tt_guard3
out=$(mig tt_guard3 APP_ENV=staging PRODUCTION_PROJECT_REF=tt_guard3); [ $? -ne 0 ] && echo "$out" | grep -q "production project" && ok "staging build refuses the production project ref" || { bad "production host check"; echo "$out"; }
psql -X -q -d postgres -c "drop database if exists tt_guard" -c "drop database if exists tt_guard2" -c "drop database if exists tt_guard3" >/dev/null
exit $fail
