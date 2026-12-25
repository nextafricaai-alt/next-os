-- NEXT OS: Handover packages (Communications > Handover packages).
-- Run once in the NEXT OS Supabase project (llxhvqkkgftqwefmrofn), SQL Editor.
-- It only ADDS three tables and three functions; nothing existing is changed.
-- Safe to run again.
--
-- Everything sensitive arrives already encrypted by the NEXT Worker. The key
-- (HANDOVER_KEY) lives only on the Worker, so this database never sees it.
-- No browser can read these tables: there are no RLS policies on purpose, and
-- the anon and authenticated roles have no permissions at all.
BEGIN;

CREATE TABLE IF NOT EXISTS public.handover_packages (
  id              uuid PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text NOT NULL,
  updated_by      text NOT NULL,
  revision        integer NOT NULL DEFAULT 1,      -- stops two people overwriting each other
  details_enc     text NOT NULL,                   -- client name, title, welcome note (encrypted)
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','revoked')),
  expires_at      timestamptz,
  token_hash      text UNIQUE,                     -- SHA-256 of the link token, never the token
  passcode_salt   text,
  passcode_hash   text,
  access_version  integer NOT NULL DEFAULT 1,      -- changes sign out anyone already inside
  failed_count    integer NOT NULL DEFAULT 0,
  lockouts        integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  frozen          boolean NOT NULL DEFAULT false,
  last_opened_at  timestamptz
);

CREATE TABLE IF NOT EXISTS public.handover_items (
  id          uuid PRIMARY KEY,
  package_id  uuid NOT NULL REFERENCES public.handover_packages(id) ON DELETE CASCADE,
  position    integer NOT NULL DEFAULT 0,
  data_enc    text NOT NULL,                       -- service, link, username, note (encrypted)
  secret_enc  text                                 -- password (encrypted separately)
);
CREATE INDEX IF NOT EXISTS handover_items_package_idx
  ON public.handover_items (package_id, position);

CREATE TABLE IF NOT EXISTS public.handover_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  package_id  uuid NOT NULL REFERENCES public.handover_packages(id) ON DELETE CASCADE,
  kind        text NOT NULL,                       -- e.g. opened, wrong_passcode, revealed
  actor       text NOT NULL,                       -- 'client' or a staff email
  item_id     uuid,
  ip          text,
  agent       text
);
CREATE INDEX IF NOT EXISTS handover_events_package_idx
  ON public.handover_events (package_id, at DESC);

ALTER TABLE public.handover_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handover_items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handover_events   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.handover_packages, public.handover_items, public.handover_events
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.handover_packages, public.handover_items, public.handover_events
  TO service_role;

-- Save a package and all its items together, or not at all.
-- An item with "keep_secret": true keeps its stored password.
CREATE OR REPLACE FUNCTION public.handover_save(
  p_id uuid, p_revision integer, p_details text, p_expires timestamptz, p_actor text, p_items jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_revision integer;
  v_item     jsonb;
  v_position integer := 0;
BEGIN
  IF p_revision = 0 THEN
    INSERT INTO public.handover_packages (id, created_by, updated_by, details_enc, expires_at)
    VALUES (p_id, p_actor, p_actor, p_details, p_expires)
    RETURNING revision INTO v_revision;
  ELSE
    UPDATE public.handover_packages
       SET details_enc = p_details, expires_at = p_expires, updated_by = p_actor,
           updated_at = now(), revision = revision + 1
     WHERE id = p_id AND revision = p_revision
    RETURNING revision INTO v_revision;
    IF v_revision IS NULL THEN RAISE EXCEPTION 'handover_conflict'; END IF;
  END IF;

  DELETE FROM public.handover_items i
   WHERE i.package_id = p_id
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE (x->>'id')::uuid = i.id);

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.handover_items AS i (id, package_id, position, data_enc, secret_enc)
    VALUES ((v_item->>'id')::uuid, p_id, v_position, v_item->>'data_enc', v_item->>'secret_enc')
    ON CONFLICT (id) DO UPDATE
       SET position = EXCLUDED.position, data_enc = EXCLUDED.data_enc,
           secret_enc = CASE WHEN coalesce((v_item->>'keep_secret')::boolean, false)
                             THEN i.secret_enc ELSE EXCLUDED.secret_enc END
     WHERE i.package_id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'handover_item_mismatch'; END IF;
    v_position := v_position + 1;
  END LOOP;
  RETURN v_revision;
END $$;

-- Count a passcode try BEFORE it is checked, so many tries sent at the same
-- moment cannot get past the limit. 5 tries = 15 minute lock; 3 locks = frozen.
CREATE OR REPLACE FUNCTION public.handover_attempt(p_id uuid, p_access_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v public.handover_packages;
BEGIN
  SELECT * INTO v FROM public.handover_packages WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v.status <> 'active' OR v.access_version <> p_access_version
     OR (v.expires_at IS NOT NULL AND v.expires_at <= now()) THEN
    RETURN jsonb_build_object('state', 'unavailable');
  END IF;
  IF v.frozen THEN RETURN jsonb_build_object('state', 'frozen'); END IF;
  IF v.locked_until > now() THEN
    RETURN jsonb_build_object('state', 'locked', 'until', v.locked_until);
  END IF;

  IF v.failed_count + 1 >= 5 THEN
    UPDATE public.handover_packages
       SET failed_count = 0, lockouts = v.lockouts + 1,
           locked_until = now() + interval '15 minutes', frozen = (v.lockouts + 1 >= 3)
     WHERE id = p_id;
    RETURN jsonb_build_object('state', 'try', 'left', 0,
      'until', now() + interval '15 minutes', 'frozen', v.lockouts + 1 >= 3);
  END IF;
  UPDATE public.handover_packages SET failed_count = v.failed_count + 1 WHERE id = p_id;
  RETURN jsonb_build_object('state', 'try', 'left', 5 - (v.failed_count + 1), 'frozen', false);
END $$;

-- The passcode was right: clear the counters. Returns false if the link was
-- revoked, replaced or expired while it was being checked.
CREATE OR REPLACE FUNCTION public.handover_unlocked(p_id uuid, p_access_version integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  UPDATE public.handover_packages
     SET failed_count = 0, lockouts = 0, locked_until = NULL, frozen = false, last_opened_at = now()
   WHERE id = p_id AND access_version = p_access_version AND status = 'active'
     AND (expires_at IS NULL OR expires_at > now());
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.handover_save(uuid, integer, text, timestamptz, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handover_attempt(uuid, integer)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handover_unlocked(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handover_save(uuid, integer, text, timestamptz, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.handover_attempt(uuid, integer)  TO service_role;
GRANT EXECUTE ON FUNCTION public.handover_unlocked(uuid, integer) TO service_role;

COMMIT;

-- Check: expect 3 rows, each with protected = true and public_access = false.
SELECT c.relname AS table_name,
       c.relrowsecurity AS protected,
       (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')) AS public_access
  FROM pg_class c
 WHERE c.oid IN ('public.handover_packages'::regclass, 'public.handover_items'::regclass, 'public.handover_events'::regclass)
 ORDER BY 1;
