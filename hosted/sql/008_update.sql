-- v1.0 Tutorial Studio: update a tutorial I own. Idempotent. Run with 001, 004, 005, 006, 007 in one transaction.
-- An update never changes an old version: it adds version N+1 (immutable like the others) and moves "latest" to it. The browser has already matched the
-- new content to the old ids (hosted/pack-diff.js), so what I ticked or noted under the same ticket id + step key stays. p_dry = true only measures:
-- how many of my finished steps are kept and how many would no longer be in the tutorial; nothing is written.
CREATE OR REPLACE FUNCTION tt_update_tutorial(p_tutorial uuid, p_title text, p_description text, p_pack jsonb, p_hash text, p_dry boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  q tt_quota%ROWTYPE;
  t tt_tutorials%ROWTYPE;
  oldhash text; steps int; nv int; kept int; lost int; lostn int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM tt_tutorials WHERE id = p_tutorial AND owner_id = uid AND NOT builtin AND archived_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the owner can update this tutorial.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM tt_quota WHERE user_id = uid;
  IF NOT FOUND THEN q.max_pack_bytes := 4194304; q.max_steps_per_pack := 3000; END IF;
  IF p_pack IS NULL OR jsonb_typeof(p_pack) <> 'object' OR p_pack->>'schema' <> '1' THEN RAISE EXCEPTION 'This is not a tutorial pack.'; END IF;
  IF p_hash IS NULL OR length(p_hash) NOT BETWEEN 16 AND 128 THEN RAISE EXCEPTION 'Missing content hash.'; END IF;
  IF octet_length(p_pack::text) > q.max_pack_bytes THEN RAISE EXCEPTION 'This tutorial is too large (the limit is % MB).', q.max_pack_bytes / 1048576; END IF;
  SELECT COALESCE(sum(jsonb_array_length(x->'steps')), 0) INTO steps FROM jsonb_array_elements(p_pack->'tickets') x;
  IF steps > q.max_steps_per_pack THEN RAISE EXCEPTION 'This tutorial has % steps; the limit is %.', steps, q.max_steps_per_pack; END IF;

  -- my finished steps (and notes or my own edits) that are still in the new content, and those that would no longer be
  WITH np AS (SELECT x->>'id' AS tid, s->>'key' AS sk FROM jsonb_array_elements(p_pack->'tickets') x, jsonb_array_elements(x->'steps') s),
       mine AS (SELECT u.done, (u.note <> '' OR u.title IS NOT NULL OR u.body IS NOT NULL) AS personal, EXISTS (SELECT 1 FROM np WHERE np.tid = u.ticket_id AND np.sk = u.step_key) AS still
                FROM tt_user_steps u WHERE u.user_id = uid AND u.tutorial_id = p_tutorial)
  SELECT count(*) FILTER (WHERE done AND still), count(*) FILTER (WHERE done AND NOT still), count(*) FILTER (WHERE personal AND NOT still) INTO kept, lost, lostn FROM mine;

  SELECT content_hash INTO oldhash FROM tt_tutorial_versions WHERE tutorial_id = p_tutorial AND version = t.latest_version;
  IF oldhash = p_hash AND COALESCE(NULLIF(p_title, ''), t.title) = t.title AND COALESCE(p_description, t.description) = t.description THEN
    RETURN jsonb_build_object('changed', false, 'version', t.latest_version, 'kept_done', kept, 'lost_done', lost, 'lost_notes', lostn);
  END IF;
  nv := t.latest_version + 1;
  IF p_dry THEN RETURN jsonb_build_object('changed', true, 'dry', true, 'version', nv, 'kept_done', kept, 'lost_done', lost, 'lost_notes', lostn); END IF;

  IF oldhash IS DISTINCT FROM p_hash THEN
    INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash) VALUES (p_tutorial, nv, p_pack, p_hash);
  ELSE nv := t.latest_version; END IF;                                   -- only the title or description changed: no new content version
  UPDATE tt_tutorials SET latest_version = nv, title = COALESCE(NULLIF(p_title, ''), title), description = COALESCE(p_description, description) WHERE id = p_tutorial;
  UPDATE tt_enrollments SET pinned_version = NULL WHERE user_id = uid AND tutorial_id = p_tutorial;   -- the owner follows the newest version
  RETURN jsonb_build_object('changed', true, 'version', nv, 'kept_done', kept, 'lost_done', lost, 'lost_notes', lostn);
END $$;
REVOKE ALL ON FUNCTION tt_update_tutorial(uuid, text, text, jsonb, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_update_tutorial(uuid, text, text, jsonb, text, boolean) TO authenticated;
