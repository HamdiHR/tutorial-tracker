-- Phase 1 parity, step 1: runs on a database that has ONLY 001 + 004 (the schema live today). Fills realistic progress for two people
-- and stores what tt_state() returns for each (sorted so row order does not matter). parity-after.sql compares after 005 ran.
INSERT INTO tt_allowed_emails VALUES ('p1@x.com','owner'),('p2@x.com','member');
INSERT INTO auth.users(id,email) VALUES ('00000000-0000-0000-0000-0000000000a1','p1@x.com'),('00000000-0000-0000-0000-0000000000a2','p2@x.com');
CREATE FUNCTION pnorm(s jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_object_agg(k, CASE WHEN jsonb_typeof(v)='array' THEN (SELECT COALESCE(jsonb_agg(e ORDER BY e::text),'[]') FROM jsonb_array_elements(v) e) ELSE v END) FROM jsonb_each(s) AS x(k,v)
$$;
DO $$ DECLARE u uuid; i int; BEGIN
  FOR u IN SELECT unnest(ARRAY['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2']::uuid[]) LOOP
    FOR i IN 1..300 LOOP
      INSERT INTO tt_user_steps (user_id,ticket_id,step_key,done,done_at,note,title,body)
        VALUES (u, 'S'||(i%11)||'-T'||(i%7), 'k'||i, i%3=0, CASE WHEN i%3=0 THEN '2026-11-20T10:00:00Z'::timestamptz END, CASE WHEN i%5=0 THEN 'note '||i ELSE '' END, CASE WHEN i%13=0 THEN 'my title '||i END, CASE WHEN i%17=0 THEN 'my body '||i END);
    END LOOP;
    INSERT INTO tt_user_tickets SELECT u, 'S'||g||'-T1', CASE WHEN g%2=0 THEN 'doing' END, 'tn'||g FROM generate_series(0,10) g;
    INSERT INTO tt_drift (user_id,ticket_id,step_key,hash,state,note) VALUES (u,'S1-T1','k1','h1','open',''),(u,'S1-T1','k1','h2','fixed','x');
    INSERT INTO tt_step_versions (user_id,ticket_id,step_key,ts,title,body,label) VALUES (u,'S1-T1','k1','2026-11-01T00:00:00Z','a','b','edit'),(u,'S1-T1','k1','2026-11-02T00:00:00Z','c','d','restore');
    INSERT INTO tt_activity (user_id,ts,type,ticket_id,step_key,info) SELECT u, now() - (g||' hours')::interval, 'done', 'S1-T1', 'k'||g, NULL FROM generate_series(1,50) g;
    INSERT INTO tt_badges (user_id,key,family,tier) VALUES (u,'first','steps',1),(u,'week','streak',2);
    INSERT INTO tt_meta (user_id,key,value) VALUES (u,'plan','{"start":"2026-11-23"}'),(u,'resume','S2-T3'),(u,'tk:S1-T1','{"p":2}'),(u,'ui:views','[1]');
  END LOOP;
END $$;
CREATE TABLE parity_snap (u uuid PRIMARY KEY, s jsonb);
DO $$ DECLARE u uuid; BEGIN
  FOR u IN SELECT user_id FROM tt_profiles LOOP
    PERFORM set_config('request.jwt.claim.sub', u::text, false);
    INSERT INTO parity_snap VALUES (u, pnorm(tt_state(400)));
  END LOOP;
END $$;
SELECT 'snapshots stored', count(*), sum(jsonb_array_length(s->'steps')) steps FROM parity_snap;
