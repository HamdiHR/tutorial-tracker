DO $$ BEGIN BEGIN INSERT INTO auth.users(email) VALUES ('stranger@x.com'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN SQLSTATE 'P0001' THEN RAISE NOTICE 'PASS uninvited email rejected'; END; END $$;
INSERT INTO tt_allowed_emails VALUES ('b@x.com','member');
INSERT INTO auth.users(id,email) VALUES ('00000000-0000-0000-0000-000000000001','HamdiIrahal@gmail.com'),('00000000-0000-0000-0000-000000000002','b@x.com');
SELECT 'profiles', email, role FROM tt_profiles ORDER BY 2;
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
SELECT tt_apply('{"steps":{"set":[{"t":"S1-T01","k":"a","done":true,"done_at":"2026-11-21T10:00:00Z","note":"hi"},{"t":"S1-T01","k":"b","done":true}]},"tickets":{"set":[{"t":"S1-T01","ov":"doing","note":""}]},"meta":{"set":{"plan":"{}"}},"activity":[{"type":"done","t":"S1-T01","k":"a"}],"badges":[{"key":"b1","family":"f","tier":1}],"versions":[{"t":"S1-T01","k":"a","title":"x","body":"y"}],"drift":{"set":[{"t":"S1-T01","k":"a","h":"abc","state":"fixed","note":"n"}]}}') AS applied;
SELECT 'user1 state', jsonb_array_length(s->'steps') steps, jsonb_array_length(s->'tickets') tickets, jsonb_array_length(s->'activity') acts, jsonb_array_length(s->'versions') vers, jsonb_array_length(s->'badges') badges, s->'meta' meta, s->'profile'->>'role' role FROM (SELECT tt_state() s) x;
SELECT tt_apply('{"steps":{"del":[{"t":"S1-T01","k":"b"}]},"tickets":{"del":["S1-T01"]},"meta":{"del":["plan"]},"drift":{"del":[{"t":"S1-T01","k":"a","h":"abc"}]}}') AS deleted;
SELECT 'user1 after delete', jsonb_array_length(s->'steps') steps, jsonb_array_length(s->'tickets') tickets, jsonb_array_length(s->'drift') drift, s->'meta' meta FROM (SELECT tt_state() s) x;
RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
SELECT tt_apply('{"meta":{"set":{"tk:S1-T01":"{\"p\":2}"}}}');
INSERT INTO storage.objects(bucket_id, name) VALUES ('task-files', '00000000-0000-0000-0000-000000000001/S1-T01/f1');
SELECT 'tk meta persisted', tt_state()->'meta'->>'tk:S1-T01' AS v;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ BEGIN BEGIN INSERT INTO storage.objects(bucket_id, name) VALUES ('task-files', '00000000-0000-0000-0000-000000000001/S1-T01/evil'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS cannot upload into another folder'; END; END $$;
DO $$ BEGIN IF (SELECT count(*) FROM storage.objects) = 0 THEN RAISE NOTICE 'PASS cannot see another users files'; ELSE RAISE EXCEPTION 'SHOULD FAIL'; END IF; END $$;
SELECT 'user2 sees user1 rows?', jsonb_array_length(tt_state()->'steps') AS steps, tt_state()->'profile'->>'email' AS own_profile;
DO $$ BEGIN BEGIN INSERT INTO tt_user_steps(user_id,ticket_id,step_key) VALUES ('00000000-0000-0000-0000-000000000001','S1','a'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RAISE NOTICE 'PASS cross-user write blocked'; END; END $$;
DO $$ BEGIN BEGIN PERFORM 1 FROM tt_allowed_emails; RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS allowed_emails not readable'; END; END $$;
DO $$ BEGIN BEGIN UPDATE tt_profiles SET role='owner'; RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS no self-promotion'; END; END $$;
RESET ROLE; SET ROLE anon;
DO $$ BEGIN BEGIN PERFORM tt_state(); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon cannot call tt_state'; END; END $$;

-- ---------- phase 4: tt_apply_v2 (idempotent saves) ----------
RESET ROLE; SET ROLE anon;
DO $$ BEGIN BEGIN PERFORM tt_apply_v2('{}', gen_random_uuid()); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon cannot call tt_apply_v2'; END; END $$;
RESET ROLE; SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE r1 jsonb; r2 jsonb; op uuid := '11111111-1111-1111-1111-111111111111'; pl jsonb := '{"steps":{"set":[{"t":"S9-T01","k":"a","done":true}]},"activity":[{"type":"done","t":"S9-T01","k":"a"}],"versions":[{"t":"S9-T01","k":"a","title":"x","body":"y"}]}';
BEGIN
  r1 := tt_apply_v2(pl, op);
  IF (r1->>'applied')::boolean IS NOT TRUE OR r1->>'server_time' IS NULL THEN RAISE EXCEPTION 'FAIL first apply: %', r1; END IF;
  RAISE NOTICE 'PASS first apply saves and returns server_time';
  r2 := tt_apply_v2(pl, op);
  IF (r2->>'applied')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'FAIL replay applied again: %', r2; END IF;
  IF jsonb_array_length(tt_state()->'activity') <> 1 OR jsonb_array_length(tt_state()->'versions') <> 1 THEN RAISE EXCEPTION 'FAIL replay duplicated rows'; END IF;
  RAISE NOTICE 'PASS replaying the same operation changes nothing (no duplicate activity or history)';
  -- a replay must not undo a later change
  PERFORM tt_apply_v2('{"steps":{"set":[{"t":"S9-T01","k":"a","done":false}]}}', '22222222-2222-2222-2222-222222222222');
  PERFORM tt_apply_v2(pl, op);
  IF (SELECT done FROM tt_user_steps WHERE ticket_id='S9-T01') THEN RAISE EXCEPTION 'FAIL late replay overwrote a newer change'; END IF;
  RAISE NOTICE 'PASS a late replay does not overwrite newer changes';
  -- same op id, different user: not shared
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  r1 := tt_apply_v2(pl, op);
  IF (r1->>'applied')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'FAIL operation ids leaked between users'; END IF;
  IF (SELECT count(*) FROM tt_ops) <> 1 THEN RAISE EXCEPTION 'FAIL user sees another users operations'; END IF;
  RAISE NOTICE 'PASS operation ids and the log are per user';
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
END $$;
-- a failing save leaves no trace, so the same operation can be retried
DO $$ DECLARE op uuid := '33333333-3333-3333-3333-333333333333'; BEGIN
  BEGIN PERFORM tt_apply_v2('{"badges":[{"key":"k","family":"f","tier":"notanumber"}]}', op); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN invalid_text_representation THEN NULL; END;
  IF EXISTS (SELECT 1 FROM tt_ops WHERE op_id = op) THEN RAISE EXCEPTION 'FAIL failed save was recorded as applied'; END IF;
  IF (tt_apply_v2('{"badges":[{"key":"k","family":"f","tier":1}]}', op)->>'applied')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'FAIL retry after failure'; END IF;
  RAISE NOTICE 'PASS failed save is not recorded; the retry works';
END $$;
DO $$ BEGIN BEGIN PERFORM tt_apply_v2('{}', NULL); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'PASS missing operation id rejected'; END; END $$;
-- updated_at moves when a row changes (also through the old tt_apply)
DO $$ DECLARE a timestamptz; b timestamptz; BEGIN
  SELECT updated_at INTO a FROM tt_user_steps WHERE ticket_id='S9-T01';
  PERFORM pg_sleep(0.05);
  PERFORM tt_apply('{"steps":{"set":[{"t":"S9-T01","k":"a","done":true,"note":"n"}]}}');
  SELECT updated_at INTO b FROM tt_user_steps WHERE ticket_id='S9-T01';
  IF b <= a THEN RAISE EXCEPTION 'FAIL updated_at did not move'; END IF; RAISE NOTICE 'PASS updated_at moves on change';
END $$;
-- old operations are purged (30 days)
RESET ROLE;
INSERT INTO tt_ops(user_id, op_id, applied_at) VALUES ('00000000-0000-0000-0000-000000000002','44444444-4444-4444-4444-444444444444', now() - interval '31 days');
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ BEGIN PERFORM tt_apply_v2('{}', '55555555-5555-5555-5555-555555555555');
  IF EXISTS (SELECT 1 FROM tt_ops WHERE op_id='44444444-4444-4444-4444-444444444444') THEN RAISE EXCEPTION 'FAIL old operation not purged'; END IF; RAISE NOTICE 'PASS operations older than 30 days are purged'; END $$;
DO $$ BEGIN
  IF (tt_state()->'steps'->0->>'ua') IS NULL THEN RAISE EXCEPTION 'FAIL tt_state has no ua'; END IF;
  RAISE NOTICE 'PASS tt_state returns the last-changed time of steps';
END $$;

-- ---------- v1.0 phase 3: tt_create_tutorial ----------
RESET ROLE;
DELETE FROM tt_quota WHERE user_id = '00000000-0000-0000-0000-000000000002';
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE a jsonb; b jsonb; pk jsonb := '{"schema":1,"title":"X","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"intro","title":"Overview","body":"hi"}]}]}';
BEGIN
  a := tt_create_tutorial('My Tutorial!', 'd', 'en', pk, 'aaaaaaaaaaaaaaaaaaaa');
  b := tt_create_tutorial('My Tutorial!', 'd', 'en', pk, 'aaaaaaaaaaaaaaaaaaaa');
  IF a->>'slug' <> 'my-tutorial' OR b->>'slug' <> 'my-tutorial-2' THEN RAISE EXCEPTION 'FAIL slugs %, %', a->>'slug', b->>'slug'; END IF;
  RAISE NOTICE 'PASS a created tutorial gets a readable unique name';
  IF (tt_get_pack((a->>'id')::uuid)->>'version')::int <> 1 THEN RAISE EXCEPTION 'FAIL pack version'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(tt_library()) x WHERE x->>'id' = a->>'id' AND (x->>'owned')::boolean) THEN RAISE EXCEPTION 'FAIL not in my library'; END IF;
  RAISE NOTICE 'PASS it is in my library with its first version';
  PERFORM set_config('tt.made', a->>'id', false);
END $$;
-- another person cannot read it or see it in their library
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  BEGIN PERFORM tt_get_pack(current_setting('tt.made')::uuid); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(tt_library()) x WHERE x->>'id' = current_setting('tt.made')) THEN RAISE EXCEPTION 'FAIL leaked into another library'; END IF;
  IF EXISTS (SELECT 1 FROM tt_tutorials WHERE id = current_setting('tt.made')::uuid) THEN RAISE EXCEPTION 'FAIL tutorial row visible to another person'; END IF;
  RAISE NOTICE 'PASS another person cannot see or read it';
END $$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
-- limits: tutorials per person, pack size, steps; a refused call leaves nothing behind
RESET ROLE;
INSERT INTO tt_quota (user_id, max_tutorials, max_pack_bytes, max_steps_per_pack) VALUES ('00000000-0000-0000-0000-000000000002', 2, 400, 1)
  ON CONFLICT (user_id) DO UPDATE SET max_tutorials = 2, max_pack_bytes = 400, max_steps_per_pack = 1;
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE n0 int; pk jsonb := '{"schema":1,"title":"X","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"intro","title":"Overview","body":"hi"}]}]}'; BEGIN
  SELECT count(*) INTO n0 FROM tt_tutorials WHERE owner_id = auth.uid();
  BEGIN PERFORM tt_create_tutorial('Third', '', 'en', pk, 'bbbbbbbbbbbbbbbbbbbb'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%limit of 2 tutorials%' THEN RAISE; END IF; END;
  RAISE NOTICE 'PASS the number of tutorials is limited';
  IF (SELECT count(*) FROM tt_tutorials WHERE owner_id = auth.uid()) <> n0 THEN RAISE EXCEPTION 'FAIL refused call left a tutorial'; END IF;
END $$;
RESET ROLE;
UPDATE tt_quota SET max_tutorials = 20 WHERE user_id = '00000000-0000-0000-0000-000000000002';
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE n0 int; big jsonb := jsonb_build_object('schema', 1, 'title', 'Big', 'sprints', '[{"id":"1","title":"S"}]'::jsonb, 'tickets', jsonb_build_array(jsonb_build_object('id','S1-a','sprint','1','title','A','steps', jsonb_build_array(jsonb_build_object('key','intro','title','O','body', repeat('x', 600))))));
  many jsonb := '{"schema":1,"title":"M","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"a","title":"A","body":""},{"key":"b","title":"B","body":""}]}]}';
BEGIN
  SELECT count(*) INTO n0 FROM tt_enrollments WHERE user_id = auth.uid();
  BEGIN PERFORM tt_create_tutorial('Big', '', 'en', big, 'cccccccccccccccccccc'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%too large%' THEN RAISE; END IF; END;
  BEGIN PERFORM tt_create_tutorial('Many', '', 'en', many, 'dddddddddddddddddddd'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%2 steps; the limit is 1%' THEN RAISE; END IF; END;
  BEGIN PERFORM tt_create_tutorial('Nope', '', 'en', '{"schema":2}', 'eeeeeeeeeeeeeeeeeeee'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%not a tutorial pack%' THEN RAISE; END IF; END;
  BEGIN PERFORM tt_create_tutorial('Nope', '', 'en', '{"schema":1,"tickets":[]}', 'short'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%content hash%' THEN RAISE; END IF; END;
  IF (SELECT count(*) FROM tt_enrollments WHERE user_id = auth.uid()) <> n0 THEN RAISE EXCEPTION 'FAIL refused call left an enrolment'; END IF;
  RAISE NOTICE 'PASS size, step and shape checks refuse bad packs and leave nothing behind';
END $$;
RESET ROLE;
DELETE FROM tt_quota WHERE user_id = '00000000-0000-0000-0000-000000000002';
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN PERFORM tt_create_tutorial('x', '', 'en', '{"schema":1,"tickets":[]}', 'ffffffffffffffffffff'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS signed-out callers are refused'; END;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
END $$;
RESET ROLE;

-- ---- 008: update a tutorial I own
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE tid uuid; r jsonb; p1 jsonb := '{"schema":1,"title":"U","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"x","title":"X","body":"x"},{"key":"y","title":"Y","body":"y"}]}]}';
  p2 jsonb := '{"schema":1,"title":"U","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"x","title":"X","body":"x2"}]}]}';
BEGIN
  tid := (tt_create_tutorial('U', '', 'en', p1, 'u1u1u1u1u1u1u1u1u1u1')->>'id')::uuid;
  RESET ROLE;
  INSERT INTO tt_user_steps (user_id, tutorial_id, ticket_id, step_key, done) VALUES ('00000000-0000-0000-0000-000000000002', tid, 'S1-a', 'x', true), ('00000000-0000-0000-0000-000000000002', tid, 'S1-a', 'y', true);
  SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
  r := tt_update_tutorial(tid, 'U', '', p2, 'u2u2u2u2u2u2u2u2u2u2', true);
  IF NOT ((r->>'dry')::boolean AND (r->>'version')::int = 2 AND (r->>'kept_done')::int = 1 AND (r->>'lost_done')::int = 1) THEN RAISE EXCEPTION 'FAIL dry run numbers %', r; END IF;
  IF (SELECT latest_version FROM tt_tutorials WHERE id = tid) <> 1 THEN RAISE EXCEPTION 'FAIL dry run wrote'; END IF;
  r := tt_update_tutorial(tid, 'U2', '', p2, 'u2u2u2u2u2u2u2u2u2u2');
  IF (r->>'version')::int <> 2 OR (SELECT latest_version FROM tt_tutorials WHERE id = tid) <> 2 OR (SELECT title FROM tt_tutorials WHERE id = tid) <> 'U2' THEN RAISE EXCEPTION 'FAIL update %', r; END IF;
  IF (SELECT count(*) FROM tt_tutorial_versions WHERE tutorial_id = tid) <> 2 THEN RAISE EXCEPTION 'FAIL old version not kept'; END IF;
  r := tt_update_tutorial(tid, 'U2', '', p2, 'u2u2u2u2u2u2u2u2u2u2');
  IF (r->>'changed')::boolean THEN RAISE EXCEPTION 'FAIL same content made a new version'; END IF;
  RAISE NOTICE 'PASS update adds a version, dry run only measures, same content changes nothing';
  -- someone else, the built-in tutorial, and bad content are refused
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  BEGIN PERFORM tt_update_tutorial(tid, 'X', '', p2, 'u3u3u3u3u3u3u3u3u3u3'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
  BEGIN PERFORM tt_update_tutorial('00000000-0000-4000-8000-000000000001', 'X', '', p2, 'u3u3u3u3u3u3u3u3u3u3'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_update_tutorial(tid, 'X', '', '{"schema":2}', 'u3u3u3u3u3u3u3u3u3u3'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%not a tutorial pack%' THEN RAISE; END IF; END;
  RAISE NOTICE 'PASS only the owner can update; built-in and bad packs are refused';
END $$;
RESET ROLE;

-- ---- 009: pause / archive / restore in my own library
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ DECLARE tid uuid; r jsonb; p1 jsonb := '{"schema":1,"title":"M","sprints":[{"id":"1","title":"S"}],"tickets":[{"id":"S1-a","sprint":"1","title":"A","steps":[{"key":"x","title":"X","body":"x"}]}]}';
BEGIN
  tid := (tt_create_tutorial('M', '', 'en', p1, 'm1m1m1m1m1m1m1m1m1m1')->>'id')::uuid;
  PERFORM tt_set_enrollment(tid, 'paused');
  IF (SELECT x->>'status' FROM jsonb_array_elements(tt_library()) x WHERE x->>'id' = tid::text) <> 'paused' THEN RAISE EXCEPTION 'FAIL pause not shown'; END IF;
  PERFORM tt_set_enrollment(tid, 'archived'); PERFORM tt_set_enrollment(tid, 'active');
  IF (SELECT x->>'status' FROM jsonb_array_elements(tt_library()) x WHERE x->>'id' = tid::text) <> 'active' THEN RAISE EXCEPTION 'FAIL restore'; END IF;
  BEGIN PERFORM tt_set_enrollment(tid, 'deleted'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Unknown status%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  BEGIN PERFORM tt_set_enrollment(tid, 'archived'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS pause, archive and restore change only my own enrolment; someone else cannot';
END $$;
RESET ROLE;

-- ---- 010: organizations, roles, permissions (phase B1)
INSERT INTO tt_allowed_emails VALUES ('c@x.com','member'),('d@x.com','member'),('e@x.com','member');
INSERT INTO auth.users(id,email) VALUES ('00000000-0000-0000-0000-000000000003','c@x.com'),('00000000-0000-0000-0000-000000000004','d@x.com'),('00000000-0000-0000-0000-000000000005','e@x.com');
SET ROLE authenticated; SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  BEGIN PERFORM tt_create_org('Nope', 'x@x.com'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS only the platform owner creates organizations'; END;
  BEGIN INSERT INTO tt_roles(org_id, name) VALUES (gen_random_uuid(), 'x'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS no direct writes to role tables'; END;
END $$;
RESET ROLE; SET ROLE anon;
DO $$ BEGIN BEGIN PERFORM tt_my_orgs(); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS anon cannot call organization functions'; END; END $$;
RESET ROLE; SET ROLE authenticated;
DO $$ DECLARE
  u1 text := '00000000-0000-0000-0000-000000000001'; u2 text := '00000000-0000-0000-0000-000000000002'; uc text := '00000000-0000-0000-0000-000000000003'; ud text := '00000000-0000-0000-0000-000000000004'; ue text := '00000000-0000-0000-0000-000000000005';
  oid uuid; r jsonb; r_student uuid; r_admin uuid; r_chief uuid; r_owner uuid; r_instr uuid; m_d uuid; m_e uuid; m_c uuid; cid uuid; a_owner uuid; n int; rid uuid;
BEGIN
  -- platform owner creates an organization and invites its first admin
  PERFORM set_config('request.jwt.claim.sub', u1, true);
  oid := (tt_create_org('Harbor Skills Academy', 'C@x.com')->>'id')::uuid;
  -- the platform owner is NOT a member of it, so sees nothing (isolation)
  IF (SELECT count(*) FROM tt_orgs) <> 0 OR (SELECT count(*) FROM tt_roles) <> 0 OR tt_can(oid, 'member:view') THEN RAISE EXCEPTION 'FAIL non-member sees organization data'; END IF;
  RAISE NOTICE 'PASS a non-member sees nothing of the organization';
  -- first admin signs in and claims the invitation: gets Owner
  PERFORM set_config('request.jwt.claim.sub', uc, true);
  IF jsonb_array_length(tt_accept_invites()) <> 1 THEN RAISE EXCEPTION 'FAIL accept'; END IF;
  IF jsonb_array_length(tt_accept_invites()) <> 0 THEN RAISE EXCEPTION 'FAIL second accept joined again'; END IF;
  IF NOT tt_can(oid, 'workshop:publish') OR NOT tt_can(oid, 'anything:else') THEN RAISE EXCEPTION 'FAIL owner power'; END IF;
  IF tt_my_orgs()->0->'permissions' <> '["*"]'::jsonb THEN RAISE EXCEPTION 'FAIL my_orgs %', tt_my_orgs(); END IF;
  IF (SELECT count(*) FROM tt_roles WHERE org_id = oid) <> 8 THEN RAISE EXCEPTION 'FAIL starter roles'; END IF;
  RAISE NOTICE 'PASS organization created with 8 starter roles; invitation claimed once, first admin is Owner';
  SELECT id INTO r_student FROM tt_roles WHERE org_id = oid AND name = 'Student'; SELECT id INTO r_admin FROM tt_roles WHERE org_id = oid AND name = 'Admin';
  SELECT id INTO r_chief FROM tt_roles WHERE org_id = oid AND name = 'Chief instructor'; SELECT id INTO r_owner FROM tt_roles WHERE org_id = oid AND name = 'Owner'; SELECT id INTO r_instr FROM tt_roles WHERE org_id = oid AND name = 'Instructor';
  -- owner invites a student and an admin; they join
  PERFORM tt_invite_member(oid, 'd@x.com', ARRAY[r_student]); PERFORM tt_invite_member(oid, 'e@x.com', ARRAY[r_admin]);
  PERFORM set_config('request.jwt.claim.sub', ud, true); PERFORM tt_accept_invites();
  PERFORM set_config('request.jwt.claim.sub', ue, true); PERFORM tt_accept_invites();
  -- a student: sees the organization, not the members, roles, invitations or audit; cannot invite or manage
  PERFORM set_config('request.jwt.claim.sub', ud, true);
  IF (SELECT count(*) FROM tt_orgs) <> 1 OR (SELECT count(*) FROM tt_org_members) <> 1 OR (SELECT count(*) FROM tt_roles) <> 0 OR (SELECT count(*) FROM tt_invites) <> 0 OR (SELECT count(*) FROM tt_audit) <> 0 THEN RAISE EXCEPTION 'FAIL student sees too much'; END IF;
  IF NOT tt_can(oid, 'workshop:view') OR tt_can(oid, 'workshop:publish') OR tt_can(oid, 'member:view') THEN RAISE EXCEPTION 'FAIL student permissions'; END IF;
  BEGIN PERFORM tt_invite_member(oid, 'z@x.com', ARRAY[r_student]); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_save_role(oid, NULL, 'Hack', '', ARRAY['workshop:view']); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS a student sees only their own membership and cannot manage anything';
  -- another person (user 2) with no membership: nothing
  PERFORM set_config('request.jwt.claim.sub', u2, true);
  IF (SELECT count(*) FROM tt_orgs) <> 0 OR tt_can(oid, 'workshop:view') OR jsonb_array_length(tt_my_orgs()) <> 0 THEN RAISE EXCEPTION 'FAIL isolation'; END IF;
  BEGIN PERFORM tt_effective_permissions(oid, gen_random_uuid()); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS organizations are isolated from outsiders';
  -- Admin (no wildcard): cannot escalate
  PERFORM set_config('request.jwt.claim.sub', ue, true);
  SELECT id INTO m_d FROM tt_org_members WHERE org_id = oid AND user_id = ud::uuid; SELECT id INTO m_e FROM tt_org_members WHERE org_id = oid AND user_id = ue::uuid;
  BEGIN PERFORM tt_save_role(oid, NULL, 'Boss', '', ARRAY['workshop:approve']); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_assign_role(oid, m_e, r_owner); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_assign_role(oid, m_e, r_chief); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_save_role(oid, r_chief, 'Chief instructor', '', ARRAY[]::text[]); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_save_role(oid, r_owner, 'Owner', '', ARRAY['member:view']); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_delete_role(oid, r_chief); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_invite_member(oid, 'z@x.com', ARRAY[r_chief]); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM tt_save_role(oid, NULL, 'Star', '', ARRAY['*']); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Unknown permission%' THEN RAISE; END IF; END;
  BEGIN PERFORM tt_save_role(oid, NULL, 'Typo', '', ARRAY['nope:nope']); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Unknown permission%' THEN RAISE; END IF; END;
  RAISE NOTICE 'PASS an admin cannot create, edit, give or invite anything stronger than themselves';
  -- but an admin can do admin things: custom role within own power, give Student, change a weaker role
  rid := (tt_save_role(oid, NULL, 'Helper', 'Sees members', ARRAY['member:view','workshop:view'])->>'id')::uuid;
  PERFORM tt_assign_role(oid, m_d, rid); PERFORM tt_assign_role(oid, m_d, r_student);
  PERFORM tt_save_role(oid, rid, 'Helper', 'Sees members', ARRAY['member:view']);
  PERFORM set_config('request.jwt.claim.sub', ud, true);
  IF NOT tt_can(oid, 'member:view') THEN RAISE EXCEPTION 'FAIL role given not effective'; END IF;
  IF (SELECT count(*) FROM tt_org_members) <> 3 THEN RAISE EXCEPTION 'FAIL member:view should show 3 members'; END IF;
  PERFORM set_config('request.jwt.claim.sub', ue, true);
  PERFORM tt_save_role(oid, rid, 'Helper', '', ARRAY['workshop:view']);
  PERFORM set_config('request.jwt.claim.sub', ud, true);
  IF tt_can(oid, 'member:view') OR (SELECT count(*) FROM tt_org_members) <> 1 THEN RAISE EXCEPTION 'FAIL editing a role is not immediate'; END IF;
  RAISE NOTICE 'PASS admin work succeeds and a role edit takes effect at once for everyone who holds it';
  -- scoped assignments: instructor of ONE center only
  PERFORM set_config('request.jwt.claim.sub', uc, true);
  cid := (tt_save_center(oid, NULL, 'Tunis center', 'Tunis', 'tunis@x.com')->>'id')::uuid;
  PERFORM tt_assign_role(oid, m_d, r_instr, 'center', cid);
  PERFORM set_config('request.jwt.claim.sub', ud, true);
  IF tt_can(oid, 'attendance:mark') OR NOT tt_can(oid, 'attendance:mark', 'center', cid) OR tt_can(oid, 'attendance:mark', 'center', gen_random_uuid()) OR tt_can(oid, 'attendance:mark', 'cohort', cid) THEN RAISE EXCEPTION 'FAIL scope'; END IF;
  BEGIN PERFORM tt_assign_role(oid, m_d, r_owner, 'center', cid); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS a role given on one center applies only to that center';
  -- last Owner protection and Owner handover
  PERFORM set_config('request.jwt.claim.sub', uc, true);
  SELECT id INTO m_c FROM tt_org_members WHERE org_id = oid AND user_id = uc::uuid; SELECT id INTO a_owner FROM tt_role_assignments WHERE member_id = m_c AND role_id = r_owner;
  BEGIN PERFORM tt_unassign_role(oid, a_owner); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%at least one Owner%' THEN RAISE; END IF; END;
  BEGIN PERFORM tt_set_member_status(oid, m_c, 'suspended'); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%yourself%' THEN RAISE; END IF; END;
  PERFORM tt_assign_role(oid, m_e, r_owner);
  PERFORM set_config('request.jwt.claim.sub', ue, true);
  PERFORM tt_set_member_status(oid, m_c, 'suspended');
  BEGIN PERFORM tt_unassign_role(oid, (SELECT id FROM tt_role_assignments WHERE member_id = m_e AND role_id = r_owner)); RAISE EXCEPTION 'SHOULD FAIL'; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%at least one Owner%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claim.sub', uc, true);
  IF tt_can(oid, 'member:view') OR jsonb_array_length(tt_my_orgs()) <> 0 THEN RAISE EXCEPTION 'FAIL suspended member keeps power'; END IF;
  RAISE NOTICE 'PASS the last Owner cannot be removed; a suspended member loses all power at once';
  -- a refused attempt can be logged by a member; an outsider cannot write the log
  PERFORM set_config('request.jwt.claim.sub', ud, true);
  PERFORM tt_log_refused(oid, 'role.manage'); PERFORM set_config('request.jwt.claim.sub', u2, true); PERFORM tt_log_refused(oid, 'spam');
  PERFORM set_config('request.jwt.claim.sub', ue, true);
  IF (SELECT count(*) FROM tt_audit WHERE result = 'refused') <> 1 THEN RAISE EXCEPTION 'FAIL refused log'; END IF;
  SELECT count(*) INTO n FROM tt_audit WHERE action IN ('org.create','member.join','member.invite','role.create','role.update','role.assign','center.create','member.suspended');
  IF n < 10 THEN RAISE EXCEPTION 'FAIL audit rows missing (%)', n; END IF;
  RAISE NOTICE 'PASS audit log records changes and refused attempts, and only members can add refusals';
END $$;
RESET ROLE;
DO $$ DECLARE oid uuid := (SELECT id FROM tt_orgs LIMIT 1); BEGIN
  UPDATE tt_orgs SET status = 'suspended' WHERE id = oid;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', true);
  SET LOCAL ROLE authenticated;
  IF tt_can(oid, 'member:view') THEN RAISE EXCEPTION 'FAIL suspended organization still usable'; END IF;
  RESET ROLE; UPDATE tt_orgs SET status = 'active' WHERE id = oid;
  RAISE NOTICE 'PASS a suspended organization gives nobody any power';
END $$;
