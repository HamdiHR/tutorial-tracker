-- v1.0 phase 3: create a tutorial from an imported pack. Idempotent. Run with 001, 004, 005, 006 in one transaction.
-- One call does everything or nothing: the tutorial row, its first immutable version, and my enrolment. It runs as the caller (row-level security
-- still applies) and enforces the per-person limits from tt_quota (defaults when I have no row yet).
CREATE OR REPLACE FUNCTION tt_create_tutorial(p_title text, p_description text, p_lang text, p_pack jsonb, p_hash text) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  q tt_quota%ROWTYPE;
  base text; s text; n int := 1; tid uuid; steps int; pos int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM tt_quota WHERE user_id = uid;
  IF NOT FOUND THEN q.max_tutorials := 20; q.max_pack_bytes := 4194304; q.max_steps_per_pack := 3000; END IF;
  IF p_pack IS NULL OR jsonb_typeof(p_pack) <> 'object' OR p_pack->>'schema' <> '1' THEN RAISE EXCEPTION 'This is not a tutorial pack.'; END IF;
  IF p_hash IS NULL OR length(p_hash) NOT BETWEEN 16 AND 128 THEN RAISE EXCEPTION 'Missing content hash.'; END IF;
  IF (SELECT count(*) FROM tt_tutorials WHERE owner_id = uid AND archived_at IS NULL) >= q.max_tutorials THEN
    RAISE EXCEPTION 'You have reached the limit of % tutorials. Archive or delete one first.', q.max_tutorials;
  END IF;
  IF octet_length(p_pack::text) > q.max_pack_bytes THEN RAISE EXCEPTION 'This tutorial is too large (the limit is % MB).', q.max_pack_bytes / 1048576; END IF;
  SELECT COALESCE(sum(jsonb_array_length(t->'steps')), 0) INTO steps FROM jsonb_array_elements(p_pack->'tickets') t;
  IF steps > q.max_steps_per_pack THEN RAISE EXCEPTION 'This tutorial has % steps; the limit is %.', steps, q.max_steps_per_pack; END IF;
  -- a readable, unique address name: "my-tutorial", "my-tutorial-2", ...
  base := left(trim(both '-' from regexp_replace(lower(COALESCE(p_title, '')), '[^a-z0-9]+', '-', 'g')), 40);
  IF base = '' THEN base := 'tutorial'; END IF;
  s := base;
  WHILE EXISTS (SELECT 1 FROM tt_tutorials WHERE owner_id = uid AND slug = s) LOOP n := n + 1; s := base || '-' || n; END LOOP;
  INSERT INTO tt_tutorials (owner_id, slug, title, description, lang, latest_version) VALUES (uid, s, p_title, COALESCE(p_description, ''), COALESCE(p_lang, 'en'), 1) RETURNING id INTO tid;
  INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES (tid, 1, p_pack, p_hash);
  SELECT COALESCE(max(position), 0) + 1 INTO pos FROM tt_enrollments WHERE user_id = uid;
  INSERT INTO tt_enrollments (user_id, tutorial_id, position) VALUES (uid, tid, pos);
  RETURN jsonb_build_object('id', tid, 'slug', s, 'title', p_title, 'description', COALESCE(p_description, ''), 'builtin', false, 'owned', true, 'visibility', 'private',
                            'latest_version', 1, 'status', 'active', 'steps_done', 0);
END $$;
REVOKE ALL ON FUNCTION tt_create_tutorial(text, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_create_tutorial(text, text, text, jsonb, text) TO authenticated;
