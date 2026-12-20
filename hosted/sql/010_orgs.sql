-- v2.0 phase B1: organizations, centers, members, roles, permissions, invitations, audit. Idempotent.
-- Run with 001 and 004..009 in one transaction. ADDITIVE ONLY: nothing existing is changed or moved, so personal data and the app keep working exactly as before.
-- Rules: every table has row-level security and NO write grant: all writes go through the functions below, which check tt_can() first and write an audit row.
-- Permissions are allow-only. A role holds permission strings like 'workshop:approve', 'workshop:*' (a whole group) or '*' (everything, only the Owner role).

CREATE TABLE IF NOT EXISTS tt_permissions (code text PRIMARY KEY, grp text NOT NULL, label text NOT NULL);
INSERT INTO tt_permissions (code, grp, label) VALUES
  ('member:view','member','See the member list'), ('member:invite','member','Invite people'), ('member:manage','member','Suspend or remove members'),
  ('role:manage','role','Create and edit roles'), ('role:assign','role','Give roles to people'),
  ('team:manage','team','Create and edit teams'), ('center:manage','center','Create and edit training centers'),
  ('org:settings','org','Change organization settings'), ('audit:view','audit','Read the audit log'),
  ('workshop:view','workshop','Open published workshops'), ('workshop:create','workshop','Write in the Studio'), ('workshop:submit','workshop','Send a version for review'),
  ('workshop:approve','workshop','Approve or send back'), ('workshop:publish','workshop','Make a version live'),
  ('cohort:view','cohort','See a cohort and its students'), ('cohort:manage','cohort','Create cohorts, add students'),
  ('progress:view','progress','See step progress of students'),
  ('schedule:view','schedule','See the calendar'), ('schedule:manage','schedule','Create and edit lessons'),
  ('live:host','live','Start the live room'), ('attendance:mark','attendance','Mark attendance'),
  ('assessment:write','assessment','Give a score and comment'), ('assessment:view-all','assessment','See every score'),
  ('catalog:manage','catalog','Edit the public catalog')
ON CONFLICT (code) DO UPDATE SET grp = EXCLUDED.grp, label = EXCLUDED.label;

CREATE TABLE IF NOT EXISTS tt_orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tt_centers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES tt_orgs(id) ON DELETE CASCADE,
  name text NOT NULL, address text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tt_org_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES tt_orgs(id) ON DELETE CASCADE, user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id));
CREATE TABLE IF NOT EXISTS tt_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES tt_orgs(id) ON DELETE CASCADE,
  name text NOT NULL, description text NOT NULL DEFAULT '', permissions text[] NOT NULL DEFAULT '{}', is_owner boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, name));
CREATE TABLE IF NOT EXISTS tt_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES tt_orgs(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES tt_org_members(id) ON DELETE CASCADE, role_id uuid NOT NULL REFERENCES tt_roles(id) ON DELETE CASCADE,
  scope_type text NOT NULL DEFAULT 'org' CHECK (scope_type IN ('org','center','cohort','workshop')), scope_id uuid,
  granted_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_type = 'org' AND scope_id IS NULL) OR (scope_type <> 'org' AND scope_id IS NOT NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS tt_role_assign_uq ON tt_role_assignments (member_id, role_id, scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE TABLE IF NOT EXISTS tt_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES tt_orgs(id) ON DELETE CASCADE, email text NOT NULL,
  role_ids uuid[] NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
  invited_by uuid, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now() + interval '14 days');
CREATE UNIQUE INDEX IF NOT EXISTS tt_invites_pending_uq ON tt_invites (org_id, email) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS tt_audit (
  id bigserial PRIMARY KEY, org_id uuid REFERENCES tt_orgs(id) ON DELETE CASCADE, actor uuid, action text NOT NULL,
  target_type text NOT NULL DEFAULT '', target_id text NOT NULL DEFAULT '', detail jsonb NOT NULL DEFAULT '{}',
  result text NOT NULL DEFAULT 'done' CHECK (result IN ('done','refused')), at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS tt_audit_org_at ON tt_audit (org_id, at DESC);

-- ---------- helpers (internal) ----------
CREATE OR REPLACE FUNCTION tt_perm_has(held text[], need text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT '*' = ANY (held) OR need = ANY (held) OR split_part(need, ':', 1) || ':*' = ANY (held) $$;

-- the real decision: may I (auth.uid()) do p_perm in org p_org, optionally on one scope (center / cohort / workshop)?
CREATE OR REPLACE FUNCTION tt_can(p_org uuid, p_perm text, p_scope_type text DEFAULT 'org', p_scope_id uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM tt_org_members m
    JOIN tt_orgs o ON o.id = m.org_id AND o.status = 'active'
    JOIN tt_role_assignments a ON a.member_id = m.id AND a.org_id = m.org_id
    JOIN tt_roles r ON r.id = a.role_id AND r.org_id = m.org_id
    WHERE m.org_id = p_org AND m.user_id = auth.uid() AND m.status = 'active'
      AND tt_perm_has(r.permissions, p_perm)
      AND (a.scope_type = 'org' OR (p_scope_id IS NOT NULL AND a.scope_type = p_scope_type AND a.scope_id = p_scope_id))) $$;

CREATE OR REPLACE FUNCTION tt_is_member(p_org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM tt_org_members m JOIN tt_orgs o ON o.id = m.org_id AND o.status = 'active'
                 WHERE m.org_id = p_org AND m.user_id = auth.uid() AND m.status = 'active') $$;

-- permissions I hold for the whole organization (used by the anti-escalation rule and by the app to hide buttons)
CREATE OR REPLACE FUNCTION tt_org_perms(p_org uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(DISTINCT p), '{}') FROM (
    SELECT unnest(r.permissions) p FROM tt_org_members m
    JOIN tt_orgs o ON o.id = m.org_id AND o.status = 'active'
    JOIN tt_role_assignments a ON a.member_id = m.id AND a.org_id = m.org_id AND a.scope_type = 'org'
    JOIN tt_roles r ON r.id = a.role_id AND r.org_id = m.org_id
    WHERE m.org_id = p_org AND m.user_id = auth.uid() AND m.status = 'active') x $$;

CREATE OR REPLACE FUNCTION tt_holds_all(p_org uuid, p_perms text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM unnest(p_perms) n WHERE NOT tt_perm_has(tt_org_perms(p_org), n)) $$;

CREATE OR REPLACE FUNCTION tt_require(p_org uuid, p_perm text) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  IF NOT tt_can(p_org, p_perm) THEN RAISE EXCEPTION 'You do not have permission (%).', p_perm USING ERRCODE = '42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION tt_audit_add(p_org uuid, p_action text, p_ttype text, p_tid text, p_detail jsonb, p_result text DEFAULT 'done') RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO tt_audit (org_id, actor, action, target_type, target_id, detail, result) VALUES (p_org, auth.uid(), p_action, p_ttype, p_tid, coalesce(p_detail, '{}'), p_result) $$;

CREATE OR REPLACE FUNCTION tt_is_platform_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM tt_profiles WHERE user_id = auth.uid() AND role = 'owner') $$;

-- how many active Owners an organization has (the last one can never be removed)
CREATE OR REPLACE FUNCTION tt_owner_count(p_org uuid) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(DISTINCT m.id)::int FROM tt_org_members m
  JOIN tt_role_assignments a ON a.member_id = m.id AND a.scope_type = 'org'
  JOIN tt_roles r ON r.id = a.role_id AND r.is_owner
  WHERE m.org_id = p_org AND m.status = 'active' $$;

-- starter roles copied into each new organization; the admin can edit or delete them, except Owner
CREATE OR REPLACE FUNCTION tt_seed_roles(p_org uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner_id uuid;
BEGIN
  INSERT INTO tt_roles (org_id, name, description, permissions, is_owner) VALUES (p_org, 'Owner', 'Everything in this organization. Cannot be edited.', ARRAY['*'], true) RETURNING id INTO owner_id;
  INSERT INTO tt_roles (org_id, name, description, permissions) VALUES
    (p_org, 'Admin', 'People, roles, centers and settings', ARRAY['member:view','member:invite','member:manage','role:manage','role:assign','team:manage','center:manage','org:settings','audit:view','workshop:view','cohort:view','schedule:view','progress:view']),
    (p_org, 'Chief instructor', 'Reviews and publishes workshops, manages cohorts', ARRAY['workshop:*','cohort:*','progress:view','schedule:*','live:host','attendance:mark','assessment:*','member:view']),
    (p_org, 'Instructor', 'Runs assigned cohorts, attendance and scores', ARRAY['workshop:view','cohort:view','progress:view','schedule:view','schedule:manage','live:host','attendance:mark','assessment:write']),
    (p_org, 'Tutorial manager', 'Writes workshops in the Studio', ARRAY['workshop:view','workshop:create','workshop:submit']),
    (p_org, 'Reviewer', 'Approves workshop versions', ARRAY['workshop:view','workshop:approve']),
    (p_org, 'Marketing', 'Public catalog', ARRAY['workshop:view','catalog:manage']),
    (p_org, 'Student', 'Learns in a cohort', ARRAY['workshop:view','schedule:view'])
  ON CONFLICT (org_id, name) DO NOTHING;
  RETURN owner_id;
END $$;

-- ---------- row-level security: read only; no one writes a table directly ----------
ALTER TABLE tt_permissions ENABLE ROW LEVEL SECURITY; ALTER TABLE tt_orgs ENABLE ROW LEVEL SECURITY; ALTER TABLE tt_centers ENABLE ROW LEVEL SECURITY;
ALTER TABLE tt_org_members ENABLE ROW LEVEL SECURITY; ALTER TABLE tt_roles ENABLE ROW LEVEL SECURITY; ALTER TABLE tt_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tt_invites ENABLE ROW LEVEL SECURITY; ALTER TABLE tt_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tt_permissions, tt_orgs, tt_centers, tt_org_members, tt_roles, tt_role_assignments, tt_invites, tt_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON tt_permissions, tt_orgs, tt_centers, tt_org_members, tt_roles, tt_role_assignments, tt_invites, tt_audit TO authenticated;
DROP POLICY IF EXISTS read_all ON tt_permissions;       CREATE POLICY read_all ON tt_permissions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS read_member ON tt_orgs;           CREATE POLICY read_member ON tt_orgs FOR SELECT TO authenticated USING (tt_is_member(id));
DROP POLICY IF EXISTS read_member ON tt_centers;        CREATE POLICY read_member ON tt_centers FOR SELECT TO authenticated USING (tt_is_member(org_id));
DROP POLICY IF EXISTS read_members ON tt_org_members;   CREATE POLICY read_members ON tt_org_members FOR SELECT TO authenticated USING (user_id = auth.uid() OR tt_can(org_id, 'member:view'));
DROP POLICY IF EXISTS read_roles ON tt_roles;           CREATE POLICY read_roles ON tt_roles FOR SELECT TO authenticated USING (tt_can(org_id, 'role:manage') OR tt_can(org_id, 'member:view'));
DROP POLICY IF EXISTS read_assign ON tt_role_assignments; CREATE POLICY read_assign ON tt_role_assignments FOR SELECT TO authenticated
  USING (tt_can(org_id, 'member:view') OR tt_can(org_id, 'role:manage') OR member_id IN (SELECT id FROM tt_org_members WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS read_invites ON tt_invites;       CREATE POLICY read_invites ON tt_invites FOR SELECT TO authenticated USING (tt_can(org_id, 'member:invite'));
DROP POLICY IF EXISTS read_audit ON tt_audit;           CREATE POLICY read_audit ON tt_audit FOR SELECT TO authenticated USING (org_id IS NOT NULL AND tt_can(org_id, 'audit:view'));

-- ---------- functions the app calls ----------
-- Platform owner only: create an organization and invite its first admin (who gets the Owner role when they sign in).
CREATE OR REPLACE FUNCTION tt_create_org(p_name text, p_admin_email text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); oid uuid; owner_role uuid; em text := lower(trim(coalesce(p_admin_email, ''))); nm text := trim(coalesce(p_name, '')); slug text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  IF NOT tt_is_platform_owner() THEN RAISE EXCEPTION 'Only the platform owner can create organizations.' USING ERRCODE = '42501'; END IF;
  IF length(nm) < 2 OR length(nm) > 80 THEN RAISE EXCEPTION 'The name must be 2 to 80 characters.'; END IF;
  IF em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email for the first admin.'; END IF;
  slug := trim(both '-' from lower(regexp_replace(nm, '[^a-zA-Z0-9]+', '-', 'g'))) || '-' || substr(md5(random()::text), 1, 5);
  INSERT INTO tt_orgs (name, slug, created_by) VALUES (nm, slug, uid) RETURNING id INTO oid;
  owner_role := tt_seed_roles(oid);
  INSERT INTO tt_invites (org_id, email, role_ids, invited_by) VALUES (oid, em, ARRAY[owner_role], uid);
  INSERT INTO tt_allowed_emails (email, role) VALUES (em, 'member') ON CONFLICT (email) DO NOTHING;
  PERFORM tt_audit_add(oid, 'org.create', 'org', oid::text, jsonb_build_object('name', nm, 'first_admin', em));
  RETURN jsonb_build_object('id', oid, 'slug', slug);
END $$;

-- Claim the invitations waiting for my email (call after sign in). Returns the organizations I joined.
CREATE OR REPLACE FUNCTION tt_accept_invites() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); em text; inv record; mid uuid; rid uuid; joined jsonb := '[]'::jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  SELECT lower(email) INTO em FROM tt_profiles WHERE user_id = uid;
  IF em IS NULL THEN RETURN joined; END IF;
  FOR inv IN SELECT i.* FROM tt_invites i JOIN tt_orgs o ON o.id = i.org_id AND o.status = 'active'
             WHERE lower(i.email) = em AND i.status = 'pending' AND i.expires_at > now() ORDER BY i.created_at LOOP
    INSERT INTO tt_org_members (org_id, user_id) VALUES (inv.org_id, uid)
      ON CONFLICT (org_id, user_id) DO UPDATE SET status = tt_org_members.status RETURNING id INTO mid;
    FOREACH rid IN ARRAY inv.role_ids LOOP
      INSERT INTO tt_role_assignments (org_id, member_id, role_id, granted_by) SELECT inv.org_id, mid, r.id, inv.invited_by FROM tt_roles r WHERE r.id = rid AND r.org_id = inv.org_id
        ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE tt_invites SET status = 'accepted' WHERE id = inv.id;
    PERFORM tt_audit_add(inv.org_id, 'member.join', 'member', mid::text, jsonb_build_object('email', em));
    joined := joined || jsonb_build_array(jsonb_build_object('org_id', inv.org_id));
  END LOOP;
  RETURN joined;
END $$;

-- The organizations I belong to, with my permissions (the app uses this to build menus; the database still checks every action itself).
CREATE OR REPLACE FUNCTION tt_my_orgs() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'member_id', m.id,
    'roles', (SELECT coalesce(jsonb_agg(DISTINCT r.name), '[]'::jsonb) FROM tt_role_assignments a JOIN tt_roles r ON r.id = a.role_id WHERE a.member_id = m.id),
    'permissions', to_jsonb(tt_org_perms(o.id))) ORDER BY o.name), '[]'::jsonb)
  FROM tt_org_members m JOIN tt_orgs o ON o.id = m.org_id AND o.status = 'active'
  WHERE m.user_id = auth.uid() AND m.status = 'active' $$;

CREATE OR REPLACE FUNCTION tt_invite_member(p_org uuid, p_email text, p_role_ids uuid[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE em text := lower(trim(coalesce(p_email, ''))); rid uuid; r tt_roles; iid uuid;
BEGIN
  PERFORM tt_require(p_org, 'member:invite');
  IF em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email.'; END IF;
  IF p_role_ids IS NULL OR cardinality(p_role_ids) = 0 THEN RAISE EXCEPTION 'Choose at least one role.'; END IF;
  FOREACH rid IN ARRAY p_role_ids LOOP
    SELECT * INTO r FROM tt_roles WHERE id = rid AND org_id = p_org;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown role.'; END IF;
    IF NOT tt_holds_all(p_org, r.permissions) THEN RAISE EXCEPTION 'You can only give roles that are not stronger than your own.' USING ERRCODE = '42501'; END IF;
  END LOOP;
  UPDATE tt_invites SET status = 'revoked' WHERE org_id = p_org AND lower(email) = em AND status = 'pending';
  INSERT INTO tt_invites (org_id, email, role_ids, invited_by) VALUES (p_org, em, p_role_ids, auth.uid()) RETURNING id INTO iid;
  INSERT INTO tt_allowed_emails (email, role) VALUES (em, 'member') ON CONFLICT (email) DO NOTHING;
  PERFORM tt_audit_add(p_org, 'member.invite', 'invite', iid::text, jsonb_build_object('email', em, 'roles', to_jsonb(p_role_ids)));
  RETURN jsonb_build_object('id', iid);
END $$;

CREATE OR REPLACE FUNCTION tt_revoke_invite(p_org uuid, p_invite uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM tt_require(p_org, 'member:invite');
  UPDATE tt_invites SET status = 'revoked' WHERE id = p_invite AND org_id = p_org AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending invitation found.'; END IF;
  PERFORM tt_audit_add(p_org, 'member.invite.revoke', 'invite', p_invite::text, '{}');
  RETURN jsonb_build_object('id', p_invite);
END $$;

-- Create or edit a role. You can only put permissions into a role that you hold yourself, and only edit roles no stronger than you.
CREATE OR REPLACE FUNCTION tt_save_role(p_org uuid, p_role uuid, p_name text, p_desc text, p_perms text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE nm text := trim(coalesce(p_name, '')); p text; old tt_roles; rid uuid;
BEGIN
  PERFORM tt_require(p_org, 'role:manage');
  IF length(nm) < 2 OR length(nm) > 60 THEN RAISE EXCEPTION 'The role name must be 2 to 60 characters.'; END IF;
  IF p_perms IS NULL THEN p_perms := '{}'; END IF;
  FOREACH p IN ARRAY p_perms LOOP
    IF NOT (EXISTS (SELECT 1 FROM tt_permissions WHERE code = p) OR (p ~ '^[a-z]+:\*$' AND EXISTS (SELECT 1 FROM tt_permissions WHERE grp = split_part(p, ':', 1)))) THEN
      RAISE EXCEPTION 'Unknown permission: %', p; END IF;
  END LOOP;
  IF NOT tt_holds_all(p_org, p_perms) THEN RAISE EXCEPTION 'You can only give permissions you hold yourself.' USING ERRCODE = '42501'; END IF;
  IF p_role IS NULL THEN
    INSERT INTO tt_roles (org_id, name, description, permissions) VALUES (p_org, nm, coalesce(p_desc, ''), (SELECT array_agg(DISTINCT x) FROM unnest(p_perms) x)) RETURNING id INTO rid;
    PERFORM tt_audit_add(p_org, 'role.create', 'role', rid::text, jsonb_build_object('name', nm, 'permissions', to_jsonb(p_perms)));
  ELSE
    SELECT * INTO old FROM tt_roles WHERE id = p_role AND org_id = p_org FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown role.'; END IF;
    IF old.is_owner THEN RAISE EXCEPTION 'The Owner role cannot be edited.' USING ERRCODE = '42501'; END IF;
    IF NOT tt_holds_all(p_org, old.permissions) THEN RAISE EXCEPTION 'You cannot edit a role that is stronger than yours.' USING ERRCODE = '42501'; END IF;
    UPDATE tt_roles SET name = nm, description = coalesce(p_desc, ''), permissions = (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(p_perms) x) WHERE id = p_role;
    rid := p_role;
    PERFORM tt_audit_add(p_org, 'role.update', 'role', rid::text, jsonb_build_object('name', nm, 'before', to_jsonb(old.permissions), 'after', to_jsonb(p_perms)));
  END IF;
  RETURN jsonb_build_object('id', rid);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A role with this name already exists.';
END $$;

CREATE OR REPLACE FUNCTION tt_delete_role(p_org uuid, p_role uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE old tt_roles;
BEGIN
  PERFORM tt_require(p_org, 'role:manage');
  SELECT * INTO old FROM tt_roles WHERE id = p_role AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown role.'; END IF;
  IF old.is_owner THEN RAISE EXCEPTION 'The Owner role cannot be deleted.' USING ERRCODE = '42501'; END IF;
  IF NOT tt_holds_all(p_org, old.permissions) THEN RAISE EXCEPTION 'You cannot delete a role that is stronger than yours.' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM tt_role_assignments WHERE role_id = p_role) THEN RAISE EXCEPTION 'This role is still given to people. Remove it from them first.'; END IF;
  DELETE FROM tt_roles WHERE id = p_role;
  PERFORM tt_audit_add(p_org, 'role.delete', 'role', p_role::text, jsonb_build_object('name', old.name));
  RETURN jsonb_build_object('id', p_role);
END $$;

CREATE OR REPLACE FUNCTION tt_assign_role(p_org uuid, p_member uuid, p_role uuid, p_scope_type text DEFAULT 'org', p_scope_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r tt_roles; aid uuid;
BEGIN
  PERFORM tt_require(p_org, 'role:assign');
  SELECT * INTO r FROM tt_roles WHERE id = p_role AND org_id = p_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown role.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tt_org_members WHERE id = p_member AND org_id = p_org) THEN RAISE EXCEPTION 'Unknown member.'; END IF;
  IF p_scope_type IS NULL OR p_scope_type NOT IN ('org','center','cohort','workshop') THEN RAISE EXCEPTION 'Unknown scope.'; END IF;
  IF p_scope_type = 'org' THEN p_scope_id := NULL; ELSIF p_scope_id IS NULL THEN RAISE EXCEPTION 'Choose where this role applies.'; END IF;
  IF r.is_owner AND p_scope_type <> 'org' THEN RAISE EXCEPTION 'The Owner role applies to the whole organization.'; END IF;
  IF NOT tt_holds_all(p_org, r.permissions) THEN RAISE EXCEPTION 'You can only give roles that are not stronger than your own.' USING ERRCODE = '42501'; END IF;
  INSERT INTO tt_role_assignments (org_id, member_id, role_id, scope_type, scope_id, granted_by) VALUES (p_org, p_member, p_role, p_scope_type, p_scope_id, auth.uid())
    ON CONFLICT DO NOTHING RETURNING id INTO aid;
  IF aid IS NOT NULL THEN PERFORM tt_audit_add(p_org, 'role.assign', 'member', p_member::text, jsonb_build_object('role', r.name, 'scope_type', p_scope_type, 'scope_id', p_scope_id)); END IF;
  RETURN jsonb_build_object('id', aid);
END $$;

CREATE OR REPLACE FUNCTION tt_unassign_role(p_org uuid, p_assignment uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a tt_role_assignments; r tt_roles;
BEGIN
  PERFORM tt_require(p_org, 'role:assign');
  SELECT * INTO a FROM tt_role_assignments WHERE id = p_assignment AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown assignment.'; END IF;
  SELECT * INTO r FROM tt_roles WHERE id = a.role_id;
  IF NOT tt_holds_all(p_org, r.permissions) THEN RAISE EXCEPTION 'You cannot remove a role that is stronger than yours.' USING ERRCODE = '42501'; END IF;
  IF r.is_owner AND tt_owner_count(p_org) <= 1 THEN RAISE EXCEPTION 'An organization must keep at least one Owner.'; END IF;
  DELETE FROM tt_role_assignments WHERE id = p_assignment;
  PERFORM tt_audit_add(p_org, 'role.unassign', 'member', a.member_id::text, jsonb_build_object('role', r.name));
  RETURN jsonb_build_object('id', p_assignment);
END $$;

-- Suspend, reactivate or remove a member. Nobody can touch someone stronger than themselves, and the last Owner is protected.
CREATE OR REPLACE FUNCTION tt_set_member_status(p_org uuid, p_member uuid, p_status text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m tt_org_members; perms text[];
BEGIN
  PERFORM tt_require(p_org, 'member:manage');
  IF p_status IS NULL OR p_status NOT IN ('active','suspended','removed') THEN RAISE EXCEPTION 'Unknown status.'; END IF;
  SELECT * INTO m FROM tt_org_members WHERE id = p_member AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown member.'; END IF;
  IF m.user_id = auth.uid() AND p_status <> 'active' THEN RAISE EXCEPTION 'You cannot suspend or remove yourself.'; END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO perms FROM (SELECT unnest(r.permissions) x FROM tt_role_assignments a JOIN tt_roles r ON r.id = a.role_id WHERE a.member_id = p_member) q;
  IF NOT tt_holds_all(p_org, perms) THEN RAISE EXCEPTION 'You cannot change someone who is stronger than you.' USING ERRCODE = '42501'; END IF;
  IF p_status <> 'active' AND EXISTS (SELECT 1 FROM tt_role_assignments a JOIN tt_roles r ON r.id = a.role_id AND r.is_owner WHERE a.member_id = p_member AND a.scope_type = 'org')
     AND m.status = 'active' AND tt_owner_count(p_org) <= 1 THEN RAISE EXCEPTION 'An organization must keep at least one Owner.'; END IF;
  IF p_status = 'removed' THEN DELETE FROM tt_org_members WHERE id = p_member; ELSE UPDATE tt_org_members SET status = p_status WHERE id = p_member; END IF;
  PERFORM tt_audit_add(p_org, 'member.' || p_status, 'member', p_member::text, '{}');
  RETURN jsonb_build_object('id', p_member, 'status', p_status);
END $$;

-- "What can this person do?" for admins
CREATE OR REPLACE FUNCTION tt_effective_permissions(p_org uuid, p_member uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501'; END IF;
  IF NOT (tt_can(p_org, 'member:view') OR tt_can(p_org, 'role:manage')) THEN RAISE EXCEPTION 'You do not have permission (member:view).' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('permission', p, 'role', rn, 'scope_type', st, 'scope_id', si) ORDER BY p, rn), '[]'::jsonb) FROM (
    SELECT unnest(r.permissions) p, r.name rn, a.scope_type st, a.scope_id si FROM tt_role_assignments a JOIN tt_roles r ON r.id = a.role_id
    WHERE a.member_id = p_member AND a.org_id = p_org) x);
END $$;

CREATE OR REPLACE FUNCTION tt_save_center(p_org uuid, p_center uuid, p_name text, p_address text, p_email text, p_status text DEFAULT 'active') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE nm text := trim(coalesce(p_name, '')); cid uuid;
BEGIN
  PERFORM tt_require(p_org, 'center:manage');
  IF length(nm) < 2 OR length(nm) > 80 THEN RAISE EXCEPTION 'The name must be 2 to 80 characters.'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active','inactive') THEN RAISE EXCEPTION 'Unknown status.'; END IF;
  IF p_center IS NULL THEN
    INSERT INTO tt_centers (org_id, name, address, email, status) VALUES (p_org, nm, coalesce(p_address, ''), coalesce(p_email, ''), p_status) RETURNING id INTO cid;
    PERFORM tt_audit_add(p_org, 'center.create', 'center', cid::text, jsonb_build_object('name', nm));
  ELSE
    UPDATE tt_centers SET name = nm, address = coalesce(p_address, ''), email = coalesce(p_email, ''), status = p_status WHERE id = p_center AND org_id = p_org RETURNING id INTO cid;
    IF cid IS NULL THEN RAISE EXCEPTION 'Unknown center.'; END IF;
    PERFORM tt_audit_add(p_org, 'center.update', 'center', cid::text, jsonb_build_object('name', nm, 'status', p_status));
  END IF;
  RETURN jsonb_build_object('id', cid);
END $$;

-- The server calls this after it refused a request, because a refused call rolls its own audit row back. Only members of the organization can write it.
CREATE OR REPLACE FUNCTION tt_log_refused(p_org uuid, p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT tt_is_member(p_org) THEN RETURN; END IF;
  PERFORM tt_audit_add(p_org, left(coalesce(p_action, 'unknown'), 80), '', '', '{}', 'refused');
END $$;

REVOKE ALL ON FUNCTION tt_perm_has(text[], text), tt_can(uuid, text, text, uuid), tt_is_member(uuid), tt_org_perms(uuid), tt_holds_all(uuid, text[]), tt_require(uuid, text),
  tt_audit_add(uuid, text, text, text, jsonb, text), tt_is_platform_owner(), tt_owner_count(uuid), tt_seed_roles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_perm_has(text[], text), tt_can(uuid, text, text, uuid), tt_is_member(uuid), tt_org_perms(uuid), tt_is_platform_owner() TO authenticated;
REVOKE ALL ON FUNCTION tt_create_org(text, text), tt_accept_invites(), tt_my_orgs(), tt_invite_member(uuid, text, uuid[]), tt_revoke_invite(uuid, uuid), tt_save_role(uuid, uuid, text, text, text[]),
  tt_delete_role(uuid, uuid), tt_assign_role(uuid, uuid, uuid, text, uuid), tt_unassign_role(uuid, uuid), tt_set_member_status(uuid, uuid, text),
  tt_effective_permissions(uuid, uuid), tt_save_center(uuid, uuid, text, text, text, text), tt_log_refused(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tt_create_org(text, text), tt_accept_invites(), tt_my_orgs(), tt_invite_member(uuid, text, uuid[]), tt_revoke_invite(uuid, uuid), tt_save_role(uuid, uuid, text, text, text[]),
  tt_delete_role(uuid, uuid), tt_assign_role(uuid, uuid, uuid, text, uuid), tt_unassign_role(uuid, uuid), tt_set_member_status(uuid, uuid, text),
  tt_effective_permissions(uuid, uuid), tt_save_center(uuid, uuid, text, text, text, text), tt_log_refused(uuid, text) TO authenticated;
