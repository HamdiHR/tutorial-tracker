#!/bin/bash
# Rehearsal of the production migration on a COPY of real data, in a throw-away local database. Nothing here can reach Supabase or production.
#   usage: PGHOST=/tmp PGPORT=5544 PGUSER=postgres bash hosted/test/rehearse.sh <backup.json>
# 1 restore the backup into a database that has today's production schema (001 + 004, as the live build applied it)
# 2 record what every person sees (tt_state) and a checksum of every table
# 3 run the REAL build scripts the way a production build does (environment guard as production, migrate twice, seed the built-in pack)
# 4 compare everything; prints PASS / DIFF lines and exits 1 on any DIFF
set -e
export PGOPTIONS="-c client_min_messages=warning"
D=$(cd "$(dirname "$0")/.." && pwd); ROOT=$(cd "$D/.." && pwd)
BK="$1"; [ -f "$BK" ] || { echo "usage: rehearse.sh <backup.json>"; exit 2; }
DB=tt_rehearsal
URL="postgres://${PGUSER:-postgres}@localhost:${PGPORT:-5432}/$DB"
P="psql -v ON_ERROR_STOP=1 -q -X -o /dev/null -d $DB"
psql -X -q -o /dev/null -d postgres -c "drop database if exists $DB" -c "create database $DB"
$P -f "$D/test/stub-supabase.sql" 2>&1 | grep -v NOTICE || true
$P -f "$D/sql/001_init.sql"; $P -f "$D/sql/004_sync.sql"
echo "== 1. restoring the backup into a database with today's production schema"
RESTORE_DB_URL="$URL" node "$ROOT/scripts/restore-backup.js" "$BK" --confirm-host=localhost --with-auth-users | sed -n '1,3p;$p'
cat > /tmp/rehearse-snap.sql <<'SQL'
CREATE OR REPLACE FUNCTION pnorm(s jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_object_agg(k, CASE WHEN jsonb_typeof(v)='array' THEN (SELECT COALESCE(jsonb_agg(e ORDER BY e::text),'[]') FROM jsonb_array_elements(v) e) ELSE v END) FROM jsonb_each(s) AS x(k,v) $$;
CREATE TABLE IF NOT EXISTS rh_state (u uuid PRIMARY KEY, s jsonb);
CREATE TABLE IF NOT EXISTS rh_tables (tbl text, phase text, n int, h_all text, h_content text, PRIMARY KEY (tbl, phase));
CREATE OR REPLACE FUNCTION rh_snap(p_phase text) RETURNS void LANGUAGE plpgsql AS $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name LIKE 'tt\_%' AND table_name NOT LIKE 'rh\_%'
    AND table_name IN ('tt_allowed_emails','tt_profiles','tt_user_steps','tt_user_tickets','tt_drift','tt_step_versions','tt_activity','tt_badges','tt_meta','tt_ops') LOOP
    EXECUTE format($f$INSERT INTO rh_tables SELECT %L, %L, count(*), md5(coalesce(string_agg((to_jsonb(x) - 'tutorial_id')::text, '|' ORDER BY (to_jsonb(x) - 'tutorial_id')::text), '')),
        md5(coalesce(string_agg((to_jsonb(x) - 'tutorial_id' - 'updated_at')::text, '|' ORDER BY (to_jsonb(x) - 'tutorial_id' - 'updated_at')::text), '')) FROM %I x ON CONFLICT (tbl, phase) DO UPDATE SET n = excluded.n, h_all = excluded.h_all, h_content = excluded.h_content$f$, t, p_phase, t);
  END LOOP;
END $$;
SQL
$P -f /tmp/rehearse-snap.sql
$P -c "DO \$\$ DECLARE u uuid; BEGIN FOR u IN SELECT user_id FROM tt_profiles LOOP PERFORM set_config('request.jwt.claim.sub', u::text, false); INSERT INTO rh_state VALUES (u, pnorm(tt_state(400))); END LOOP; END \$\$; SELECT rh_snap('before');"
echo "== 2. before: $(psql -X -At -d $DB -c "select count(*) from rh_state") people, $(psql -X -At -d $DB -c "select sum(n) from rh_tables where phase='before'") rows"
echo "== 3. running the real build scripts as a production build would (guard, migrate twice, seed)"
export APP_ENV=production POSTGRES_URL="$URL" POSTGRES_URL_NON_POOLING="$URL"; unset VERCEL_ENV
( cd "$ROOT" && node scripts/migrate-hosted.js --force 2>&1 | sed 's/^/   /' && node scripts/migrate-hosted.js --force 2>&1 | sed 's/^/   (2nd) /' | tail -2 && node --disable-warning=ExperimentalWarning scripts/seed-builtin-pack.js --force 2>&1 | sed 's/^/   /' )
$P -c "SELECT rh_snap('after');"
echo "== 4. comparison"
PGOPTIONS="-c client_min_messages=notice" psql -v ON_ERROR_STOP=0 -q -X -At -d $DB 2>&1 <<'SQL' | sed -E 's/^.*NOTICE:  //' | grep -E "^(PASS|DIFF|INFO)" | tee /tmp/rehearse-report.txt
CREATE OR REPLACE FUNCTION rep(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok THEN RAISE NOTICE 'PASS %', msg; ELSE RAISE NOTICE 'DIFF %', msg; END IF; END $$;
DO $$ DECLARE u uuid; b jsonb; a jsonb; n int := 0; bad int := 0; BEGIN
  FOR u, b IN SELECT * FROM rh_state LOOP
    PERFORM set_config('request.jwt.claim.sub', u::text, false);
    a := pnorm(tt_state(400));
    IF a <> b THEN bad := bad + 1; PERFORM rep(false, 'tt_state differs for ' || (SELECT email FROM tt_profiles WHERE user_id = u) || ' in: ' || (SELECT string_agg(k, ',') FROM jsonb_each(a) x(k,v) WHERE b->k IS DISTINCT FROM v)); END IF;
    PERFORM rep(pnorm(tt_state(400, '00000000-0000-4000-8000-000000000001')) - 'tutorial' = b, 'tt_state(tutorial #1) equals the old answer for ' || (SELECT email FROM tt_profiles WHERE user_id = u));
    n := n + 1;
  END LOOP;
  IF bad = 0 THEN PERFORM rep(true, 'what every person sees (tt_state, old call) is identical for all ' || n || ' people: steps, tickets, drift, history, activity, badges, settings'); END IF;
END $$;
SELECT rep(a.n = b.n, 'row count unchanged: ' || a.tbl || ' (' || b.n || ')') FROM rh_tables a JOIN rh_tables b ON a.tbl = b.tbl AND a.phase = 'after' AND b.phase = 'before' ORDER BY a.tbl;
SELECT rep(a.h_content = b.h_content, 'content identical (ignoring the new tutorial_id and updated_at): ' || a.tbl) FROM rh_tables a JOIN rh_tables b ON a.tbl = b.tbl AND a.phase = 'after' AND b.phase = 'before' ORDER BY a.tbl;
SELECT rep(a.h_all = b.h_all, 'updated_at values (and every other column) unchanged: ' || a.tbl) FROM rh_tables a JOIN rh_tables b ON a.tbl = b.tbl AND a.phase = 'after' AND b.phase = 'before' WHERE a.tbl IN ('tt_user_steps','tt_user_tickets','tt_meta') ORDER BY a.tbl;
SELECT rep(NOT EXISTS (SELECT 1 FROM tt_user_steps WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001') AND NOT EXISTS (SELECT 1 FROM tt_user_tickets WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001') AND NOT EXISTS (SELECT 1 FROM tt_activity WHERE tutorial_id <> '00000000-0000-4000-8000-000000000001'), 'every old row belongs to tutorial #1');
SELECT rep((SELECT count(*) FROM tt_enrollments WHERE tutorial_id = '00000000-0000-4000-8000-000000000001') = (SELECT count(*) FROM tt_profiles), 'every person is enrolled in tutorial #1 (' || (SELECT count(*) FROM tt_profiles) || ')');
SELECT rep((SELECT count(*) FROM tt_tutorial_versions WHERE tutorial_id = '00000000-0000-4000-8000-000000000001') >= 1, 'tutorial #1 has its content pack stored (version ' || coalesce((SELECT max(version) FROM tt_tutorial_versions WHERE tutorial_id = '00000000-0000-4000-8000-000000000001')::text, 'none') || ', ' || coalesce((SELECT jsonb_array_length(pack->'tickets') FROM tt_tutorial_versions WHERE tutorial_id = '00000000-0000-4000-8000-000000000001' ORDER BY version DESC LIMIT 1)::text, '0') || ' tickets)');
SELECT rep((SELECT value FROM tt_instance WHERE key = 'env') = 'production', 'the database is labelled production by the guard');
SELECT rep((SELECT count(*) FROM tt_meta WHERE key LIKE 't:%') = 0, 'no settings key was renamed for tutorial #1');
SQL
psql -X -q -o /dev/null -d postgres -c "drop database if exists $DB"
if grep -q "^DIFF" /tmp/rehearse-report.txt; then echo; echo "REHEARSAL FOUND DIFFERENCES: $(grep -c "^DIFF" /tmp/rehearse-report.txt)"; exit 1; fi
echo; echo "REHEARSAL OK: $(grep -c "^PASS" /tmp/rehearse-report.txt) checks passed, no differences"
