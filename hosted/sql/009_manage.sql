-- v1.0 phase 5a: pause, archive or restore a tutorial in MY library. Idempotent. Run with 001, 004..008 in one transaction.
-- Only my own enrolment changes; the tutorial, its versions and my progress are untouched, so restoring brings everything back.
CREATE OR REPLACE FUNCTION tt_set_enrollment(p_tutorial uuid, p_status text) RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); n int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'paused', 'archived') THEN RAISE EXCEPTION 'Unknown status.'; END IF;
  UPDATE tt_enrollments SET status = p_status WHERE user_id = uid AND tutorial_id = p_tutorial;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'You are not following this tutorial.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('id', p_tutorial, 'status', p_status);
END $$;
REVOKE ALL ON FUNCTION tt_set_enrollment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_set_enrollment(uuid, text) TO authenticated;
