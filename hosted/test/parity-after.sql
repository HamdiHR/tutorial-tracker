-- Phase 1 parity, step 2: runs after 005 (twice). Everything must read exactly as before, old call shapes must still work, and the new
-- tutorial-scoped calls must keep tutorials apart. Prints PASS lines; any failure raises an exception.
CREATE OR REPLACE FUNCTION chk(ok boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok THEN RAISE NOTICE 'PASS %', msg; ELSE RAISE EXCEPTION 'FAIL %', msg; END IF; END $$;
\set b '00000000-0000-4000-8000-000000000001'

-- 1. parity: the old call returns exactly what it returned before the migration, for every person
DO $$ DECLARE u uuid; before_s jsonb; after_s jsonb; n int := 0; BEGIN
  FOR u, before_s IN SELECT * FROM parity_snap LOOP
    PERFORM set_config('request.jwt.claim.sub', u::text, false);
    after_s := pnorm(tt_state(400));
    PERFORM chk(after_s = before_s, 'tt_state(days) identical before and after the migration (' || (jsonb_array_length(after_s->'steps')) || ' steps, ' || jsonb_array_length(after_s->'activity') || ' activity rows)');
    PERFORM chk(NOT (tt_state(400) ? 'tutorial'), 'old call has no new keys');
    PERFORM chk(pnorm(tt_state(400, '00000000-0000-4000-8000-000000000001')) - 'tutorial' = before_s, 'new call for tutorial #1 matches too');
    n := n + 1;
  END LOOP;
  PERFORM chk(n = 2, 'both people checked');
END $$;
SELECT chk((SELECT count(*) FROM tt_enrollments WHERE tutorial_id = :'b') = 2, 'existing people are enrolled in tutorial #1');
SELECT chk((SELECT count(*) FROM tt_user_steps WHERE tutorial_id <> :'b') = 0, 'every old progress row belongs to tutorial #1');

-- 2. old call shapes still write (as the live app does), as the real signed-in role
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
SELECT chk((tt_apply('{"steps":{"set":[{"t":"S1-T1","k":"new1","done":true,"note":"n"}]},"meta":{"set":{"plan":"{\"start\":\"x\"}"}},"activity":[{"type":"done","t":"S1-T1","k":"new1"}]}')->>'ok')::boolean, 'old tt_apply(p) still saves');
SELECT chk(tt_state(400)->'meta'->>'plan' = '{"start":"x"}', 'old call: plain meta key written and read back');
SELECT chk((tt_apply_v2('{"steps":{"set":[{"t":"S1-T1","k":"new2","done":true}]}}', '31111111-1111-1111-1111-111111111111')->>'applied')::boolean, 'old tt_apply_v2(p, op) still saves');
SELECT chk((tt_apply_v2('{"steps":{"set":[{"t":"S1-T1","k":"new2","done":false}]}}', '31111111-1111-1111-1111-111111111111')->>'applied')::boolean IS FALSE, 'old tt_apply_v2: a repeated operation id changes nothing');

-- 3. two tutorials stay apart (same ticket id and step key in both)
RESET ROLE;
INSERT INTO tt_tutorials (id, owner_id, slug, title) VALUES ('00000000-0000-4000-8000-0000000000b2','00000000-0000-0000-0000-0000000000a1','second','Second'),
  ('00000000-0000-4000-8000-0000000000c3','00000000-0000-0000-0000-0000000000a2','theirs','Theirs');
INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES ('00000000-0000-0000-0000-0000000000a1','00000000-0000-4000-8000-0000000000b2'),('00000000-0000-0000-0000-0000000000a2','00000000-0000-4000-8000-0000000000c3');
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
SELECT tt_apply('{"steps":{"set":[{"t":"S1-T1","k":"k1","done":true,"note":"in second"}]},"tickets":{"set":[{"t":"S1-T1","ov":"doing","note":"tt"}]},"meta":{"set":{"plan":"{\"p\":2}","tk:S1-T1":"{\"x\":1}"}},"activity":[{"type":"done","t":"S1-T1","k":"k1"}],"versions":[{"t":"S1-T1","k":"k1","title":"a","body":"b"}]}', '00000000-0000-4000-8000-0000000000b2');
DO $$ DECLARE s2 jsonb := tt_state(400, '00000000-0000-4000-8000-0000000000b2'); s1 jsonb := tt_state(400, '00000000-0000-4000-8000-000000000001'); BEGIN
  PERFORM chk(jsonb_array_length(s2->'steps') = 1 AND s2->'steps'->0->>'note' = 'in second', 'second tutorial sees only its own step');
  PERFORM chk(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s1->'steps') e WHERE e->>'note' = 'in second'), 'tutorial #1 does not see the second tutorial''s progress');
  PERFORM chk((SELECT note FROM jsonb_to_recordset(s1->'steps') AS x(t text, k text, note text) WHERE t = 'S1-T1' AND k = 'k1') <> 'in second', 'same ticket id and step key in both tutorials: independent');
  PERFORM chk(s2->'meta' = '{"plan": "{\"p\":2}", "tk:S1-T1": "{\"x\":1}"}'::jsonb, 'meta keys are per tutorial and come back without the prefix');
  PERFORM chk(s1->'meta'->>'plan' = '{"start":"x"}' AND NOT (s1->'meta' ? 't:00000000-0000-4000-8000-0000000000b2:plan'), 'tutorial #1 meta is not polluted');
  PERFORM chk(jsonb_array_length(s2->'activity') = 1 AND jsonb_array_length(s2->'versions') = 1 AND jsonb_array_length(s2->'tickets') = 1, 'activity, history and tickets are per tutorial');
  PERFORM chk(s2->'tutorial'->>'slug' = 'second', 'new call returns the tutorial info');
END $$;
SELECT chk((tt_apply_v2('{"steps":{"set":[{"t":"S1-T1","k":"k9","done":true}]}}', '41111111-1111-1111-1111-111111111111', '00000000-0000-4000-8000-0000000000b2')->>'applied')::boolean, 'tt_apply_v2 with a tutorial saves');
SELECT chk((tt_apply_v2('{"steps":{"set":[{"t":"S1-T1","k":"k9","done":false}]}}', '41111111-1111-1111-1111-111111111111', '00000000-0000-4000-8000-0000000000b2')->>'applied')::boolean IS FALSE, 'tt_apply_v2 with a tutorial: repeat changes nothing');

-- 4. isolation between people and tutorials
DO $$ BEGIN BEGIN PERFORM tt_state(400, '00000000-0000-4000-8000-0000000000c3'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS cannot read progress of a tutorial you do not follow'; END; END $$;
DO $$ BEGIN BEGIN PERFORM tt_apply('{"steps":{"set":[{"t":"a","k":"b","done":true}]}}', '00000000-0000-4000-8000-0000000000c3'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS cannot write to a tutorial you do not follow'; END; END $$;
SELECT chk((SELECT count(*) FROM tt_tutorials WHERE id = '00000000-0000-4000-8000-0000000000c3') = 0, 'another person''s private tutorial is invisible');
SELECT chk((SELECT count(*) FROM tt_tutorials) = 2, 'I see the built-in tutorial and my own');
DO $$ BEGIN BEGIN INSERT INTO tt_tutorials (owner_id, slug, title) VALUES ('00000000-0000-0000-0000-0000000000a2','mine','x'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS cannot create a tutorial in someone else''s name'; END; END $$;
DO $$ BEGIN BEGIN INSERT INTO tt_tutorials (owner_id, slug, title, builtin) VALUES ('00000000-0000-0000-0000-0000000000a1','fake','x', true); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS cannot create a fake built-in tutorial'; END; END $$;
DO $$ BEGIN BEGIN INSERT INTO tt_tutorials (owner_id, slug, title) VALUES ('00000000-0000-0000-0000-0000000000a1','second','dup'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'PASS slug is unique per owner'; END; END $$;
DO $$ BEGIN BEGIN UPDATE tt_tutorials SET title = 'hacked' WHERE builtin; IF FOUND THEN RAISE EXCEPTION 'SHOULD FAIL'; END IF; RAISE NOTICE 'PASS the built-in tutorial cannot be edited (no row matched)'; END; END $$;

-- 5. versions (packs) are immutable and only the owner adds them
INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('00000000-0000-4000-8000-0000000000b2', 1, '{"schema":1}', 'h');
DO $$ BEGIN BEGIN INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('00000000-0000-4000-8000-000000000001', 1, '{"schema":1}', 'h'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS cannot add a version to the built-in tutorial'; END; END $$;
DO $$ BEGIN BEGIN UPDATE tt_tutorial_versions SET pack = '{"schema":2}'; RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS a version cannot be changed'; END; END $$;
DO $$ BEGIN BEGIN DELETE FROM tt_tutorial_versions; RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS a version cannot be deleted'; END; END $$;
DO $$ BEGIN BEGIN INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('00000000-0000-4000-8000-0000000000b2', 2, to_jsonb(repeat('x', 4300000)), 'h'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS a pack over 4 MB is refused'; END; END $$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
SELECT chk((SELECT count(*) FROM tt_tutorial_versions) = 0, 'the other person cannot read my private versions');
DO $$ BEGIN BEGIN INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES ('00000000-0000-4000-8000-0000000000b2', 3, '{}', 'h'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS cannot add a version to someone else''s tutorial'; END; END $$;
DO $$ BEGIN BEGIN UPDATE tt_quota SET max_tutorials = 9999; IF FOUND THEN RAISE EXCEPTION 'SHOULD FAIL'; END IF; RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS people cannot raise their own limits'; END; END $$;

-- 6. not signed in
RESET ROLE; SET ROLE anon;
DO $$ BEGIN BEGIN PERFORM tt_state(400, '00000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon cannot call the new tt_state'; END; END $$;
DO $$ BEGIN BEGIN PERFORM tt_apply('{}', '00000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon cannot call the new tt_apply'; END; END $$;
RESET ROLE;

-- 7. a new person is enrolled automatically
INSERT INTO tt_allowed_emails VALUES ('p3@x.com','member');
INSERT INTO auth.users(id,email) VALUES ('00000000-0000-0000-0000-0000000000a3','p3@x.com');
SELECT chk((SELECT count(*) FROM tt_enrollments WHERE user_id = '00000000-0000-0000-0000-0000000000a3' AND tutorial_id = :'b') = 1 AND (SELECT count(*) FROM tt_quota WHERE user_id = '00000000-0000-0000-0000-0000000000a3') = 1, 'a new person follows tutorial #1 and gets default limits');
