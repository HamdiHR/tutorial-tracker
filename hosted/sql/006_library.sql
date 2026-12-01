-- v1.0 phase 2: reading calls the app needs for several tutorials. Idempotent. Run with 001, 004, 005 in one transaction.
-- tt_get_pack: the content of one tutorial I follow (the version I pinned, else the latest). tt_library: the tutorials I follow, with how many steps I finished in each.
CREATE OR REPLACE FUNCTION tt_get_pack(p_tutorial uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v int; r jsonb;
BEGIN
  IF NOT tt_follows(p_tutorial) THEN RAISE EXCEPTION 'You are not following this tutorial.' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(e.pinned_version, t.latest_version) INTO v FROM tt_tutorials t LEFT JOIN tt_enrollments e ON e.tutorial_id = t.id AND e.user_id = auth.uid() WHERE t.id = p_tutorial;
  IF v IS NULL OR v < 1 THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('version', tv.version, 'hash', tv.content_hash, 'pack', tv.pack) INTO r FROM tt_tutorial_versions tv WHERE tv.tutorial_id = p_tutorial AND tv.version = v;
  RETURN r;
END $$;
CREATE OR REPLACE FUNCTION tt_library() RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', t.id, 'slug', t.slug, 'title', t.title, 'description', t.description, 'builtin', t.builtin, 'owned', t.owner_id = auth.uid(),
      'visibility', t.visibility, 'latest_version', t.latest_version, 'pinned_version', e.pinned_version, 'status', e.status, 'position', e.position,
      'steps_done', (SELECT count(*) FROM tt_user_steps s WHERE s.user_id = auth.uid() AND s.tutorial_id = t.id AND s.done)
    ) ORDER BY e.position, e.started_at, t.title), '[]'::jsonb)
  FROM tt_enrollments e JOIN tt_tutorials t ON t.id = e.tutorial_id
  WHERE e.user_id = auth.uid() AND t.archived_at IS NULL
$$;
REVOKE ALL ON FUNCTION tt_get_pack(uuid), tt_library() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_get_pack(uuid), tt_library() TO authenticated;
