-- Abatement Link v2.37.0 — ONE-PASTE P1 + P2 Supabase migration
-- Source: database/abatement-link-v2-37-p1-safety.sql (first), then
--         database/abatement-link-v2-37-p2-subscriptions.sql (second).
-- P3 is client/Netlify code only and needs NO database migration.
--
-- APPLY ONLY to a database already upgraded through v2.35, after taking a backup.
-- DO NOT replay historical v2.28–v2.35 migrations.
-- Prefer a staging database first. A single transaction rolls back both changes
-- if any statement fails. Run ONCE in Supabase SQL Editor after review.
-- The script changes DEVICE and PROJECT auth semantics; running it does NOT deploy code.
-- IMPORTANT: deploying the matching v2.37 code is a separate, later action.
BEGIN;

-- Refuse silently running against an older/incomplete schema.
DO $combined_preflight$
BEGIN
  IF to_regclass('public.devices') IS NULL
     OR to_regclass('public.device_readings') IS NULL
     OR to_regclass('public.device_ingest_keys') IS NULL
     OR to_regclass('public.project_closeouts') IS NULL
     OR to_regclass('public.alarm_events') IS NULL
     OR to_regclass('public.projects') IS NULL
     OR to_regclass('public.alarm_escalation_policies') IS NULL
     OR to_regprocedure('public.can_access_project(uuid)') IS NULL
  THEN
    RAISE EXCEPTION 'v2.37 requires the v2.35 database baseline. Backup and verify prerequisites before applying.';
  END IF;
END;
$combined_preflight$;

-- ================================================================
-- PART 1: P1 SAFETY & DEVICE HISTORY (source retained below)
-- ================================================================
-- Abatement Link v2.37 P1 — LOCAL-ONLY candidate; DO NOT reapply v2.28–v2.35.
-- Review on a staging database and back up Supabase before deploying.
-- Preserves device readings, alarms, project assignments and notification history.
-- Transaction BEGIN supplied by combined runner.

ALTER TABLE public.devices ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE public.devices ADD COLUMN IF NOT EXISTS retired_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS devices_active_serial_idx ON public.devices(serial_number) WHERE retired_at IS NULL;

-- Retiring is reversible; deleting a registered monitor is not allowed to cascade
-- and destroy compliance evidence. Explicit admin retention workflows need a
-- separately reviewed migration and policy, never a browser DELETE.
CREATE OR REPLACE FUNCTION public.block_device_delete_with_history()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  RAISE EXCEPTION 'Device deletion is disabled to preserve monitoring history. Retire the device instead.';
END $$;
DROP TRIGGER IF EXISTS block_device_delete_with_history ON public.devices;
CREATE TRIGGER block_device_delete_with_history BEFORE DELETE ON public.devices
FOR EACH ROW EXECUTE FUNCTION public.block_device_delete_with_history();
REVOKE DELETE ON public.devices FROM authenticated;
DROP POLICY IF EXISTS devices_delete_owner ON public.devices;

-- The server can still revoke device keys, but old readings cannot be reassigned
-- to a different registration during a takeover.
CREATE OR REPLACE FUNCTION public.block_device_history_reassignment()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.device_id IS DISTINCT FROM OLD.device_id THEN
    RAISE EXCEPTION 'Historical readings and alarms cannot be reassigned to another registration';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lock_reading_device_identity ON public.device_readings;
CREATE TRIGGER lock_reading_device_identity BEFORE UPDATE OF device_id ON public.device_readings
FOR EACH ROW EXECUTE FUNCTION public.block_device_history_reassignment();
DROP TRIGGER IF EXISTS lock_alarm_device_identity ON public.alarm_events;
CREATE TRIGGER lock_alarm_device_identity BEFORE UPDATE OF device_id ON public.alarm_events
FOR EACH ROW EXECUTE FUNCTION public.block_device_history_reassignment();

-- Retry-safe per-event identifier; NULL on older historical data (not rewritten).
ALTER TABLE public.device_readings ADD COLUMN IF NOT EXISTS source_event_key text;
ALTER TABLE public.device_readings ADD COLUMN IF NOT EXISTS timestamp_quality text NOT NULL DEFAULT 'legacy_unknown';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conname='device_readings_unique_source_event' AND conrelid='public.device_readings'::regclass) THEN
    ALTER TABLE public.device_readings ADD CONSTRAINT device_readings_unique_source_event
      UNIQUE(device_id,source_event_key);
  END IF;
END $$;

-- Transactional, authorized transfer. Old registration and history remain
-- attributed to the old owner, inactive, with all credentials revoked.
CREATE OR REPLACE FUNCTION public.complete_safe_device_transfer(p_device_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_device public.devices%ROWTYPE; v_old public.devices%ROWTYPE; n integer:=0; v_now timestamptz:=now();
BEGIN
 SELECT * INTO v_device FROM public.devices WHERE id=p_device_id FOR UPDATE;
 IF NOT FOUND OR v_device.owner_id IS DISTINCT FROM p_actor_id OR v_device.verified_at IS NULL
    OR NOT v_device.pending_takeover OR v_device.takeover_finalized_at IS NOT NULL
 THEN RAISE EXCEPTION 'Verified pending takeover owned by the caller is required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(v_device.serial_number,827310));
 FOR v_old IN SELECT * FROM public.devices
   WHERE serial_number=v_device.serial_number AND id<>v_device.id AND retired_at IS NULL FOR UPDATE
 LOOP
   IF v_old.owner_id IS DISTINCT FROM p_actor_id AND NOT EXISTS (
     SELECT 1 FROM public.company_devices cd JOIN public.company_members cm
       ON cm.company_id=cd.company_id
     WHERE cd.device_id=v_old.id AND cm.user_id=p_actor_id
       AND cm.accepted_at IS NOT NULL AND cm.role IN ('owner','admin'))
   THEN RAISE EXCEPTION 'Previous organization administrator approval required'; END IF;
   UPDATE public.devices SET retired_at=v_now, retired_by=p_actor_id, updated_at=v_now WHERE id=v_old.id;
   UPDATE public.device_ingest_keys SET revoked_at=v_now
     WHERE device_id=v_old.id AND revoked_at IS NULL;
   n:=n+1;
 END LOOP;
 UPDATE public.devices SET pending_takeover=false, takeover_finalized_at=v_now, updated_at=v_now
   WHERE id=v_device.id;
 RETURN jsonb_build_object('ok',true,'previous_registrations_retired',n);
END $$;
REVOKE ALL ON FUNCTION public.complete_safe_device_transfer(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_safe_device_transfer(uuid,uuid) TO service_role;

-- The legacy Project page may not bypass the formal project closeout.
-- The legitimate reopen RPC changes project_closeouts.status first.
CREATE OR REPLACE FUNCTION public.guard_archived_project_status()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF OLD.status='archived' AND NEW.status IS DISTINCT FROM 'archived'
    AND NOT EXISTS (SELECT 1 FROM public.project_closeouts c
      WHERE c.project_id=OLD.id AND c.status='reopened')
  THEN RAISE EXCEPTION 'Use the audited project closeout/reopen workflow'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_archived_project_status ON public.projects;
CREATE TRIGGER guard_archived_project_status BEFORE UPDATE OF status ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.guard_archived_project_status();

-- An archived registration must not prevent the actual monitor from logging in.
create or replace function public.complete_physical_device_login(
  p_user_id uuid, p_serial text, p_token_hash text, p_token_hint text,
  p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_device record;
  v_foreign_count integer;
  v_conflict_count integer;
  v_new_key_id uuid;
  v_now timestamptz := now();
  v_replaced_ids uuid[] := '{}'::uuid[];
begin
  if p_user_id is null or p_serial is null or length(trim(p_serial)) < 1 or length(p_serial) > 128
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_token_hint is null or length(p_token_hint) < 6 or p_expires_at is null
    or p_expires_at <= v_now or p_expires_at > v_now + interval '366 days' then
    return jsonb_build_object('status','invalid_request');
  end if;

  -- Serial-scoped transaction lock serializes concurrent pairing attempts.
  perform pg_advisory_xact_lock(hashtextextended(trim(p_serial), 827310));

  select d.* into v_device from public.devices d
  where d.serial_number = trim(p_serial) and d.retired_at is null and (
    d.owner_id = p_user_id
    or exists (
      select 1 from public.company_devices cd
      join public.company_members cm on cm.company_id = cd.company_id
      where cd.device_id = d.id and cm.user_id = p_user_id and cm.accepted_at is not null
    )
  )
  order by (d.owner_id = p_user_id) desc,
           (d.verified_at is null) desc,
           d.created_at desc
  limit 1 for update of d;

  if not found then return jsonb_build_object('status','not_registered'); end if;

  -- If another VERIFIED registration has the serial, first require an
  -- authorized takeover. No cross-company takeover just by knowing a serial.
  select count(*) into v_conflict_count from public.devices d
  where d.serial_number = trim(p_serial) and d.retired_at is null and d.id <> v_device.id
    and d.verified_at is not null and (not d.pending_takeover or d.takeover_finalized_at is not null);
  if v_conflict_count > 0 then
    -- A legitimate current registration can be reauthenticated, but if there
    -- are multiple verified registrations the conflict must be resolved.
    if v_device.verified_at is not null and not v_device.pending_takeover then
      return jsonb_build_object('status','conflict');
    end if;

    select count(*) into v_foreign_count from public.devices d
    where d.serial_number = trim(p_serial) and d.retired_at is null and d.id <> v_device.id
      and d.verified_at is not null and (not d.pending_takeover or d.takeover_finalized_at is not null)
      and not (
        d.owner_id = p_user_id
        or exists (
          select 1 from public.company_devices cd
          join public.company_members cm on cm.company_id = cd.company_id
          where cd.device_id = d.id and cm.user_id = p_user_id
            and cm.accepted_at is not null and cm.role in ('owner','admin')
        )
      );
    if v_foreign_count > 0 then return jsonb_build_object('status','conflict'); end if;
    -- Verification succeeds but ingestion cannot start until the owner
    -- explicitly approves a history-preserving transfer in the web app.
    update public.devices set verified_at = coalesce(verified_at, v_now),
      pending_takeover = true, updated_at = v_now where id = v_device.id;
    insert into public.device_verification_events(device_id, user_id, method)
      values(v_device.id, p_user_id, 'physical_login_pending_takeover');
    return jsonb_build_object('status','pending_takeover','device_id',v_device.id);
  end if;

  if v_device.pending_takeover then
    -- Duplicates without any verified previous registration do not confer
    -- rights over unverified records owned by somebody else.
    select count(*) into v_foreign_count from public.devices d
    where d.serial_number = trim(p_serial) and d.retired_at is null and d.id <> v_device.id and d.owner_id <> p_user_id;
    if v_foreign_count > 0 then return jsonb_build_object('status','conflict'); end if;
  end if;

  update public.devices set verified_at = coalesce(verified_at, v_now),
    pending_takeover = false, updated_at = v_now where id = v_device.id;

  -- Previous key no longer works after a fresh credential login, including
  -- a re-login after a credential leak. No more than one active key needed.
  with replaced as (
    update public.device_ingest_keys set revoked_at = v_now
    where device_id = v_device.id and revoked_at is null
    returning id
  ) select coalesce(array_agg(id), '{}'::uuid[]) into v_replaced_ids from replaced;

  insert into public.device_ingest_keys(device_id, token_hash, token_hint, created_by, expires_at)
  values(v_device.id, p_token_hash, p_token_hint, p_user_id, p_expires_at)
  returning id into v_new_key_id;

  insert into public.device_ingest_key_audit(device_id, key_id, actor_id, action)
    select v_device.id, old_key.id, p_user_id, 'revoked'
    from unnest(v_replaced_ids) as old_key(id);
  insert into public.device_ingest_key_audit(device_id, key_id, actor_id, action)
    values(v_device.id, v_new_key_id, p_user_id, 'created');
  insert into public.device_verification_events(device_id, user_id, method)
    values(v_device.id, p_user_id, 'physical_login');
  return jsonb_build_object('status','verified','device_id',v_device.id,
    'serial',v_device.serial_number, 'key_id',v_new_key_id,
    'expires_at',p_expires_at);
end;
$$;

NOTIFY pgrst, 'reload schema';
-- Transaction COMMIT supplied by combined runner.

-- ================================================================
-- PART 2: P2 PROJECT NOTIFICATION SUBSCRIPTIONS (source retained below)
-- ================================================================
-- Abatement Link v2.37 P2 (LOCAL ONLY)
-- Apply ONLY AFTER database/abatement-link-v2-37-p1-safety.sql on staging.
-- Adds explicit per-user subscriptions to project alarms without granting broad
-- device/reading access. Does not modify existing notification rules.
-- Transaction BEGIN supplied by combined runner.
CREATE TABLE IF NOT EXISTS public.project_notification_subscriptions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 push_high boolean NOT NULL DEFAULT true,
 push_low boolean NOT NULL DEFAULT true,
 push_ok boolean NOT NULL DEFAULT true,
 email_high boolean NOT NULL DEFAULT false,
 email_low boolean NOT NULL DEFAULT false,
 email_ok boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,user_id)
);
CREATE INDEX IF NOT EXISTS project_notif_subscriptions_user_idx ON public.project_notification_subscriptions(user_id,project_id);
CREATE INDEX IF NOT EXISTS project_notif_subscriptions_project_idx ON public.project_notification_subscriptions(project_id);
ALTER TABLE public.project_notification_subscriptions ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.project_notification_subscriptions TO authenticated;
REVOKE ALL ON public.project_notification_subscriptions FROM anon;
DROP POLICY IF EXISTS project_notif_own_read ON public.project_notification_subscriptions;
CREATE POLICY project_notif_own_read ON public.project_notification_subscriptions FOR SELECT TO authenticated
 USING (user_id=auth.uid() AND public.can_access_project(project_id));
DROP POLICY IF EXISTS project_notif_own_create ON public.project_notification_subscriptions;
CREATE POLICY project_notif_own_create ON public.project_notification_subscriptions FOR INSERT TO authenticated
 WITH CHECK (user_id=auth.uid() AND public.can_access_project(project_id));
DROP POLICY IF EXISTS project_notif_own_update ON public.project_notification_subscriptions;
CREATE POLICY project_notif_own_update ON public.project_notification_subscriptions FOR UPDATE TO authenticated
 USING (user_id=auth.uid() AND public.can_access_project(project_id))
 WITH CHECK (user_id=auth.uid() AND public.can_access_project(project_id));
DROP POLICY IF EXISTS project_notif_own_delete ON public.project_notification_subscriptions;
CREATE POLICY project_notif_own_delete ON public.project_notification_subscriptions FOR DELETE TO authenticated
 USING (user_id=auth.uid());
-- Transaction COMMIT supplied by combined runner.

-- Keep PostgREST schema metadata fresh after adding the subscription table.
NOTIFY pgrst, 'reload schema';
COMMIT;
