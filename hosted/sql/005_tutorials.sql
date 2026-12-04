-- Tutorial Tracker v1.0 phase 1: tutorials become data. Idempotent and additive: safe to re-run, and the old calls keep working.
-- Tutorial #1 (the built-in one) has a fixed id, so every existing row maps to it and old app versions need no change:
--   tt_state(days) and tt_apply(p) / tt_apply_v2(p, op) without a tutorial mean "tutorial #1".
-- New calls take the tutorial: tt_state(days, tutorial), tt_apply(p, tutorial), tt_apply_v2(p, op, tutorial).
-- Run inside ONE transaction together with 001 and 004 (scripts/migrate-hosted.js does), so no request ever sees half of it.

-- ---------- tutorials, immutable versions ("packs"), who follows what, limits ----------
CREATE TABLE IF NOT EXISTS tt_tutorials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid,                                           -- NULL for the built-in tutorial
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  lang text NOT NULL DEFAULT 'en',
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','unlisted','public')),
  license text,
  forked_from uuid REFERENCES tt_tutorials(id),
  latest_version int NOT NULL DEFAULT 0,
  builtin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS tt_tutorials_slug ON tt_tutorials ((COALESCE(owner_id, '00000000-0000-0000-0000-000000000000'::uuid)), slug);
CREATE TABLE IF NOT EXISTS tt_tutorial_versions (          -- immutable: no UPDATE or DELETE is granted to anyone
  tutorial_id uuid NOT NULL REFERENCES tt_tutorials(id) ON DELETE CASCADE,
  version int NOT NULL CHECK (version >= 1),
  pack jsonb NOT NULL CHECK (octet_length(pack::text) <= 4194304),   -- 4 MB cap (see tt_quota)
  content_hash text NOT NULL,
  source_md_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tutorial_id, version)
);
CREATE TABLE IF NOT EXISTS tt_enrollments (
  user_id uuid NOT NULL, tutorial_id uuid NOT NULL REFERENCES tt_tutorials(id) ON DELETE CASCADE,
  pinned_version int, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  position int NOT NULL DEFAULT 0, started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tutorial_id)
);
CREATE TABLE IF NOT EXISTS tt_quota (                       -- caps per person; enforced by the functions that create things (phase 8 turns them on everywhere)
  user_id uuid PRIMARY KEY, max_tutorials int NOT NULL DEFAULT 20, max_pack_bytes int NOT NULL DEFAULT 4194304,
  max_steps_per_pack int NOT NULL DEFAULT 3000, updated_at timestamptz NOT NULL DEFAULT now()
);

-- the built-in tutorial: fixed id, so migration and parity tests are exact (its pack is stored by scripts/seed-builtin-pack.js)
INSERT INTO tt_tutorials (id, owner_id, slug, title, description, builtin, visibility)
VALUES ('00000000-0000-4000-8000-000000000001', NULL, 'tutorial', 'Built-in tutorial', 'The tutorial that ships with the app.', true, 'private')
ON CONFLICT (id) DO NOTHING;

-- everyone follows the built-in tutorial (existing people now, new people by trigger)
INSERT INTO tt_enrollments (user_id, tutorial_id) SELECT user_id, '00000000-0000-4000-8000-000000000001' FROM tt_profiles ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION tt_enroll_builtin() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO tt_enrollments (user_id, tutorial_id) VALUES (NEW.user_id, '00000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
  INSERT INTO tt_quota (user_id) VALUES (NEW.user_id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tt_enroll_builtin ON tt_profiles;
CREATE TRIGGER tt_enroll_builtin AFTER INSERT ON tt_profiles FOR EACH ROW EXECUTE FUNCTION tt_enroll_builtin();
INSERT INTO tt_quota (user_id) SELECT user_id FROM tt_profiles ON CONFLICT DO NOTHING;

-- ---------- progress rows get a tutorial (default = built-in, so old calls and old rows map to tutorial #1) ----------
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tt_user_steps','tt_user_tickets','tt_drift','tt_step_versions','tt_activity'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS tutorial_id uuid NOT NULL DEFAULT %L', t, '00000000-0000-4000-8000-000000000001');
  END LOOP;
  -- primary keys include the tutorial, so "S1-T01" in two tutorials never collides
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'tt_user_steps'::regclass AND contype = 'p' AND pg_get_constraintdef(oid) LIKE '%tutorial_id%') THEN
    ALTER TABLE tt_user_steps DROP CONSTRAINT tt_user_steps_pkey;
    ALTER TABLE tt_user_steps ADD PRIMARY KEY (user_id, tutorial_id, ticket_id, step_key);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'tt_user_tickets'::regclass AND contype = 'p' AND pg_get_constraintdef(oid) LIKE '%tutorial_id%') THEN
    ALTER TABLE tt_user_tickets DROP CONSTRAINT tt_user_tickets_pkey;
    ALTER TABLE tt_user_tickets ADD PRIMARY KEY (user_id, tutorial_id, ticket_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'tt_drift'::regclass AND contype = 'p' AND pg_get_constraintdef(oid) LIKE '%tutorial_id%') THEN
    ALTER TABLE tt_drift DROP CONSTRAINT tt_drift_pkey;
    ALTER TABLE tt_drift ADD PRIMARY KEY (user_id, tutorial_id, ticket_id, step_key, hash);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS tt_versions_user_t ON tt_step_versions(user_id, tutorial_id, ticket_id, step_key, id);
CREATE INDEX IF NOT EXISTS tt_activity_user_t_ts ON tt_activity(user_id, tutorial_id, ts);

-- ---------- row-level security ----------
CREATE OR REPLACE FUNCTION tt_follows(p_tutorial uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_tutorial = '00000000-0000-4000-8000-000000000001'::uuid
      OR EXISTS (SELECT 1 FROM tt_enrollments e WHERE e.user_id = auth.uid() AND e.tutorial_id = p_tutorial)
$$;
ALTER TABLE tt_tutorials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS read ON tt_tutorials;
CREATE POLICY read ON tt_tutorials FOR SELECT TO authenticated USING (builtin OR owner_id = auth.uid() OR tt_follows(id));
DROP POLICY IF EXISTS own_insert ON tt_tutorials;
CREATE POLICY own_insert ON tt_tutorials FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid() AND NOT builtin);
DROP POLICY IF EXISTS own_update ON tt_tutorials;
CREATE POLICY own_update ON tt_tutorials FOR UPDATE TO authenticated USING (owner_id = auth.uid() AND NOT builtin) WITH CHECK (owner_id = auth.uid() AND NOT builtin);
REVOKE ALL ON tt_tutorials FROM anon, authenticated; GRANT SELECT, INSERT, UPDATE ON tt_tutorials TO authenticated;

ALTER TABLE tt_tutorial_versions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS read ON tt_tutorial_versions;
CREATE POLICY read ON tt_tutorial_versions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM tt_tutorials t WHERE t.id = tutorial_id));  -- the tutorial policy decides
DROP POLICY IF EXISTS owner_insert ON tt_tutorial_versions;
CREATE POLICY owner_insert ON tt_tutorial_versions FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM tt_tutorials t WHERE t.id = tutorial_id AND t.owner_id = auth.uid() AND NOT t.builtin));
REVOKE ALL ON tt_tutorial_versions FROM anon, authenticated; GRANT SELECT, INSERT ON tt_tutorial_versions TO authenticated;

ALTER TABLE tt_enrollments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own ON tt_enrollments;
CREATE POLICY own ON tt_enrollments FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON tt_enrollments FROM anon, authenticated; GRANT SELECT, INSERT, UPDATE, DELETE ON tt_enrollments TO authenticated;

ALTER TABLE tt_quota ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_read ON tt_quota;
CREATE POLICY own_read ON tt_quota FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON tt_quota FROM anon, authenticated; GRANT SELECT ON tt_quota TO authenticated;   -- only the server (service role) changes limits

-- ---------- settings keys: tutorial #1 keeps its plain keys; every other tutorial uses "t:<id>:<key>" ----------
CREATE OR REPLACE FUNCTION tt_mkey(p_tutorial uuid, p_key text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_tutorial = '00000000-0000-4000-8000-000000000001'::uuid THEN p_key ELSE 't:' || p_tutorial::text || ':' || p_key END
$$;

-- ---------- tt_state for one tutorial (same shape as before, plus 'tutorial') ----------
CREATE OR REPLACE FUNCTION tt_state(p_days int, p_tutorial uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); pre text := 't:' || p_tutorial::text || ':'; builtin uuid := '00000000-0000-4000-8000-000000000001';
BEGIN
  IF NOT tt_follows(p_tutorial) THEN RAISE EXCEPTION 'You are not following this tutorial.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'profile',  (SELECT to_jsonb(p) - 'user_id' FROM tt_profiles p WHERE p.user_id = uid),
    'steps',    COALESCE((SELECT jsonb_agg(jsonb_build_object('t',ticket_id,'k',step_key,'done',done,'done_at',done_at,'note',note,'title',title,'body',body,'ua',updated_at)) FROM tt_user_steps WHERE user_id = uid AND tutorial_id = p_tutorial), '[]'),
    'tickets',  COALESCE((SELECT jsonb_agg(jsonb_build_object('t',ticket_id,'ov',status_override,'note',note,'ua',updated_at)) FROM tt_user_tickets WHERE user_id = uid AND tutorial_id = p_tutorial), '[]'),
    'drift',    COALESCE((SELECT jsonb_agg(jsonb_build_object('t',ticket_id,'k',step_key,'h',hash,'state',state,'note',note)) FROM tt_drift WHERE user_id = uid AND tutorial_id = p_tutorial), '[]'),
    'versions', COALESCE((SELECT jsonb_agg(jsonb_build_object('t',ticket_id,'k',step_key,'ts',ts,'title',title,'body',body,'label',label) ORDER BY id) FROM tt_step_versions WHERE user_id = uid AND tutorial_id = p_tutorial), '[]'),
    'activity', COALESCE((SELECT jsonb_agg(jsonb_build_object('ts',ts,'type',type,'t',ticket_id,'k',step_key,'info',info) ORDER BY id) FROM tt_activity WHERE user_id = uid AND tutorial_id = p_tutorial AND ts > now() - make_interval(days => p_days)), '[]'),
    'badges',   COALESCE((SELECT jsonb_agg(jsonb_build_object('key',key,'family',family,'tier',tier,'at',unlocked_at)) FROM tt_badges WHERE user_id = uid), '[]'),   -- account-wide for now (XP split comes with the library features)
    'meta',     COALESCE((SELECT CASE WHEN p_tutorial = builtin
                                      THEN jsonb_object_agg(key, value) FILTER (WHERE key NOT LIKE 't:%')
                                      ELSE jsonb_object_agg(substr(key, length(pre) + 1), value) FILTER (WHERE key LIKE pre || '%') END
                          FROM tt_meta WHERE user_id = uid), '{}'),
    'tutorial', (SELECT jsonb_build_object('id', t.id, 'slug', t.slug, 'title', t.title, 'latest_version', t.latest_version,
                   'pinned_version', (SELECT e.pinned_version FROM tt_enrollments e WHERE e.user_id = uid AND e.tutorial_id = t.id))
                 FROM tt_tutorials t WHERE t.id = p_tutorial)
  );
END $$;
-- the old call: tutorial #1, and exactly the old output (no 'tutorial' key)
CREATE OR REPLACE FUNCTION tt_state(p_days int DEFAULT 400) RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT tt_state(p_days, '00000000-0000-4000-8000-000000000001'::uuid) - 'tutorial'
$$;

-- ---------- tt_apply for one tutorial ----------
-- p has the same shape as before (see 001_init.sql); every row it writes belongs to p_tutorial.
CREATE OR REPLACE FUNCTION tt_apply(p jsonb, p_tutorial uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); r jsonb; pre text := 't:' || p_tutorial::text || ':'; builtin uuid := '00000000-0000-4000-8000-000000000001';
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '28000'; END IF;
  IF NOT tt_follows(p_tutorial) THEN RAISE EXCEPTION 'You are not following this tutorial.' USING ERRCODE = '42501'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p#>'{steps,set}','[]')) LOOP
    INSERT INTO tt_user_steps (user_id, tutorial_id, ticket_id, step_key, done, done_at, note, title, body)
    VALUES (uid, p_tutorial, r->>'t', r->>'k', COALESCE((r->>'done')::boolean,false), (r->>'done_at')::timestamptz, COALESCE(r->>'note',''), r->>'title', r->>'body')
    ON CONFLICT (user_id, tutorial_id, ticket_id, step_key) DO UPDATE SET done = EXCLUDED.done, done_at = EXCLUDED.done_at, note = EXCLUDED.note, title = EXCLUDED.title, body = EXCLUDED.body;
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p#>'{steps,del}','[]')) LOOP
    DELETE FROM tt_user_steps WHERE user_id = uid AND tutorial_id = p_tutorial AND ticket_id = r->>'t' AND step_key = r->>'k';
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p#>'{tickets,set}','[]')) LOOP
    INSERT INTO tt_user_tickets (user_id, tutorial_id, ticket_id, status_override, note) VALUES (uid, p_tutorial, r->>'t', r->>'ov', COALESCE(r->>'note',''))
    ON CONFLICT (user_id, tutorial_id, ticket_id) DO UPDATE SET status_override = EXCLUDED.status_override, note = EXCLUDED.note;
  END LOOP;
  DELETE FROM tt_user_tickets WHERE user_id = uid AND tutorial_id = p_tutorial AND ticket_id IN (SELECT jsonb_array_elements_text(COALESCE(p#>'{tickets,del}','[]')));
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p#>'{drift,set}','[]')) LOOP
    INSERT INTO tt_drift (user_id, tutorial_id, ticket_id, step_key, hash, state, note) VALUES (uid, p_tutorial, r->>'t', r->>'k', r->>'h', COALESCE(r->>'state','open'), COALESCE(r->>'note',''))
    ON CONFLICT (user_id, tutorial_id, ticket_id, step_key, hash) DO UPDATE SET state = EXCLUDED.state, note = EXCLUDED.note;
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p#>'{drift,del}','[]')) LOOP
    DELETE FROM tt_drift WHERE user_id = uid AND tutorial_id = p_tutorial AND ticket_id = r->>'t' AND step_key = r->>'k' AND hash = r->>'h';
  END LOOP;
  INSERT INTO tt_step_versions (user_id, tutorial_id, ticket_id, step_key, ts, title, body, label)
    SELECT uid, p_tutorial, v->>'t', v->>'k', COALESCE((v->>'ts')::timestamptz, now()), v->>'title', v->>'body', COALESCE(v->>'label','edit') FROM jsonb_array_elements(COALESCE(p->'versions','[]')) v;
  FOR r IN SELECT * FROM jsonb_array_elements(COALESCE(p->'prune_versions','[]')) LOOP   -- keep the newest 100 per step
    DELETE FROM tt_step_versions WHERE user_id = uid AND tutorial_id = p_tutorial AND ticket_id = r->>'t' AND step_key = r->>'k'
      AND id NOT IN (SELECT id FROM tt_step_versions WHERE user_id = uid AND tutorial_id = p_tutorial AND ticket_id = r->>'t' AND step_key = r->>'k' ORDER BY id DESC LIMIT 100);
  END LOOP;
  INSERT INTO tt_activity (user_id, tutorial_id, ts, type, ticket_id, step_key, info)
    SELECT uid, p_tutorial, COALESCE((a->>'ts')::timestamptz, now()), a->>'type', a->>'t', a->>'k', a->>'info' FROM jsonb_array_elements(COALESCE(p->'activity','[]')) a;
  INSERT INTO tt_badges (user_id, key, family, tier) SELECT uid, b->>'key', b->>'family', (b->>'tier')::int FROM jsonb_array_elements(COALESCE(p->'badges','[]')) b ON CONFLICT DO NOTHING;
  INSERT INTO tt_meta (user_id, key, value) SELECT uid, tt_mkey(p_tutorial, e.key), e.value FROM jsonb_each_text(COALESCE(p#>'{meta,set}','{}')) e
    ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value;
  DELETE FROM tt_meta WHERE user_id = uid AND key IN (SELECT tt_mkey(p_tutorial, k) FROM jsonb_array_elements_text(COALESCE(p#>'{meta,del}','[]')) k);
  RETURN jsonb_build_object('ok', true);
END $$;
CREATE OR REPLACE FUNCTION tt_apply(p jsonb) RETURNS jsonb LANGUAGE sql SET search_path = public AS $$
  SELECT tt_apply(p, '00000000-0000-4000-8000-000000000001'::uuid)
$$;

-- ---------- tt_apply_v2 for one tutorial: each operation id is applied at most once (same behaviour as 004) ----------
CREATE OR REPLACE FUNCTION tt_apply_v2(p jsonb, p_op uuid, p_tutorial uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); n int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '28000'; END IF;
  IF p_op IS NULL THEN RAISE EXCEPTION 'Missing operation id.' USING ERRCODE = '22023'; END IF;
  IF NOT tt_follows(p_tutorial) THEN RAISE EXCEPTION 'You are not following this tutorial.' USING ERRCODE = '42501'; END IF;
  INSERT INTO tt_ops (user_id, op_id) VALUES (uid, p_op) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', true, 'applied', false, 'server_time', now()); END IF;
  PERFORM tt_apply(p, p_tutorial);
  DELETE FROM tt_ops WHERE user_id = uid AND applied_at < now() - interval '30 days';
  RETURN jsonb_build_object('ok', true, 'applied', true, 'server_time', now());
END $$;
CREATE OR REPLACE FUNCTION tt_apply_v2(p jsonb, p_op uuid) RETURNS jsonb LANGUAGE sql SET search_path = public AS $$
  SELECT tt_apply_v2(p, p_op, '00000000-0000-4000-8000-000000000001'::uuid)
$$;

REVOKE ALL ON FUNCTION tt_state(int, uuid), tt_state(int), tt_apply(jsonb, uuid), tt_apply(jsonb), tt_apply_v2(jsonb, uuid, uuid), tt_apply_v2(jsonb, uuid), tt_follows(uuid), tt_mkey(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_state(int, uuid), tt_state(int), tt_apply(jsonb, uuid), tt_apply(jsonb), tt_apply_v2(jsonb, uuid, uuid), tt_apply_v2(jsonb, uuid), tt_follows(uuid), tt_mkey(uuid, text) TO authenticated;
