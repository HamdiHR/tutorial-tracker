#!/bin/bash
# Phase 1 parity proof. Usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres bash hosted/test/parity-test.sh
# 001 + 004 (today's schema) -> fill realistic progress -> snapshot -> 005 (twice) -> everything reads identically; old calls work; tutorials stay apart.
set -e
export PGOPTIONS="-c client_min_messages=warning"
D=$(cd "$(dirname "$0")/.." && pwd)
P="psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d tt_parity"
psql -X -q -o /dev/null -d postgres -c "drop database if exists tt_parity" -c "create database tt_parity"
$P -f "$D/test/stub-supabase.sql" 2>&1 | grep -v NOTICE || true
$P -f "$D/sql/001_init.sql"; $P -f "$D/sql/004_sync.sql"
$P -f "$D/test/parity-before.sql"
echo "schema before 005 filled and snapshotted"
# the real migration runs 001, 004, 005 in one transaction on every build: do exactly that, twice
for i in 1 2; do ( echo "BEGIN;"; cat "$D/sql/001_init.sql" "$D/sql/004_sync.sql" "$D/sql/005_tutorials.sql" "$D/sql/006_library.sql" "$D/sql/007_create.sql" "$D/sql/008_update.sql" "$D/sql/009_manage.sql" "$D/sql/010_orgs.sql"; echo "COMMIT;" ) | psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d tt_parity; done
echo "005 applied twice"
PGOPTIONS="-c client_min_messages=notice" psql -v ON_ERROR_STOP=1 -q -X -d tt_parity -f "$D/test/parity-after.sql" 2>&1 | grep -E "PASS|FAIL|ERROR" | sed -E "s/^.*NOTICE:  //"; [ "${PIPESTATUS[0]}" = 0 ] || { echo "PARITY FAILED"; exit 1; }
psql -X -q -o /dev/null -d postgres -c "drop database if exists tt_parity"
