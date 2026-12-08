-- Abatement Link v2.35 RELEASE HARDENING
-- Run once AFTER v2.28–v2.34 in the same Supabase database.
-- Restores tenant-isolated map policies if earlier troubleshooting enabled broad RLS.
-- Corrects ownership defaults, project-device map scope, inspection sign-off and report indexes.
-- Does not delete maps, readings, devices, or project history.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_device_readings_report_cursor
  ON public.device_readings(device_id,device_ts,id);

-- The physical monitor is not required to know about any of these map policies.
CREATE OR REPLACE FUNCTION public.floorplan_scope_allowed(
  p_company_id uuid,p_project_id uuid,p_area_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL
 AND (p_company_id IS NULL OR public.user_can_manage_company(p_company_id))
 AND (p_project_id IS NULL OR public.can_manage_project(p_project_id))
 AND (p_area_id IS NULL OR public.can_manage_area(p_area_id))
 AND (p_company_id IS NULL OR p_project_id IS NULL OR EXISTS (
   SELECT 1 FROM public.projects p
   WHERE p.id=p_project_id AND p.company_id=p_company_id))
 AND (p_company_id IS NULL OR p_area_id IS NULL OR EXISTS (
   SELECT 1 FROM public.areas a WHERE a.id=p_area_id AND a.company_id=p_company_id))
 AND (p_project_id IS NULL OR p_area_id IS NULL OR EXISTS (
   SELECT 1 FROM public.areas a WHERE a.id=p_area_id
   AND (a.project_id IS NULL OR a.project_id=p_project_id)));
$$;

CREATE OR REPLACE FUNCTION public.can_access_floorplan(target_floorplan_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.floorplans f
  WHERE f.id=target_floorplan_id
    AND (f.project_id IS NULL OR f.company_id IS NULL OR EXISTS (
      SELECT 1 FROM public.projects p WHERE p.id=f.project_id AND p.company_id=f.company_id))
    AND (f.area_id IS NULL OR f.company_id IS NULL OR EXISTS (
      SELECT 1 FROM public.areas a WHERE a.id=f.area_id AND a.company_id=f.company_id))
    AND (
      f.created_by=auth.uid()
      OR (f.company_id IS NOT NULL AND (
         public.is_company_member(f.company_id)
         OR EXISTS(SELECT 1 FROM public.companies c WHERE c.id=f.company_id AND c.created_by=auth.uid())))
      OR (f.project_id IS NOT NULL AND public.can_access_project(f.project_id))
      OR (f.area_id IS NOT NULL AND public.can_access_area(f.area_id))
    )
 );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_floorplan(target_floorplan_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.floorplans f
  WHERE f.id=target_floorplan_id
    AND (f.created_by=auth.uid()
      OR (f.company_id IS NOT NULL AND public.user_can_manage_company(f.company_id))
      OR (f.project_id IS NOT NULL AND public.can_manage_project(f.project_id))
      OR (f.area_id IS NOT NULL AND public.can_manage_area(f.area_id)))
 );
$$;

CREATE OR REPLACE FUNCTION public.floorplan_device_allowed(p_floorplan_id uuid,p_device_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT p_device_id IS NULL OR (
  public.user_can_access_device(p_device_id) AND EXISTS (
   SELECT 1 FROM public.floorplans f WHERE f.id=p_floorplan_id
    AND (f.company_id IS NULL OR EXISTS(
     SELECT 1 FROM public.company_devices d
     WHERE d.company_id=f.company_id AND d.device_id=p_device_id))
    AND (f.project_id IS NULL OR EXISTS(
     SELECT 1 FROM public.project_asset_assignments a
     WHERE a.project_id=f.project_id AND a.device_id=p_device_id
       AND a.removed_at IS NULL))
  )
 );
$$;

-- Assign the signed-in user as creator irrespective of the submitted JSON.
-- This is evaluated before WITH CHECK, including with return=representation.
CREATE OR REPLACE FUNCTION public.set_floorplan_owner_defaults()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.created_by := auth.uid();
 ELSIF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
  RAISE EXCEPTION 'Map owner cannot be changed';
 END IF;
 IF NEW.name IS NULL OR btrim(NEW.name)='' THEN NEW.name:='Live map'; END IF;
 IF NEW.layout_json IS NULL THEN
  NEW.layout_json:='{"walls":[],"zones":[],"labels":[],"arrows":[]}'::jsonb;
 END IF;
 NEW.updated_at:=now();
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS floorplans_owner_defaults ON public.floorplans;
CREATE TRIGGER floorplans_owner_defaults BEFORE INSERT OR UPDATE ON public.floorplans
 FOR EACH ROW EXECUTE FUNCTION public.set_floorplan_owner_defaults();

-- Remove every old policy from both map tables, including the overly broad
-- authenticated-using-(true) temporary repairs used during early map testing.
DO $$ DECLARE p record; BEGIN
 FOR p IN SELECT tablename,policyname FROM pg_policies
  WHERE schemaname='public' AND tablename IN ('floorplans','floorplan_assets') LOOP
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',p.policyname,p.tablename);
 END LOOP;
END $$;
ALTER TABLE public.floorplans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.floorplan_assets ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.floorplans,public.floorplan_assets TO authenticated;

CREATE POLICY floorplans_private_read ON public.floorplans
 FOR SELECT TO authenticated USING(public.can_access_floorplan(id));
CREATE POLICY floorplans_private_create ON public.floorplans
 FOR INSERT TO authenticated WITH CHECK(
   created_by=auth.uid() AND public.floorplan_scope_allowed(company_id,project_id,area_id));
CREATE POLICY floorplans_private_update ON public.floorplans
 FOR UPDATE TO authenticated USING(public.can_manage_floorplan(id))
 WITH CHECK(public.can_manage_floorplan(id) AND public.floorplan_scope_allowed(company_id,project_id,area_id));
CREATE POLICY floorplans_private_delete ON public.floorplans
 FOR DELETE TO authenticated USING(public.can_manage_floorplan(id));

CREATE POLICY floorplan_assets_private_read ON public.floorplan_assets
 FOR SELECT TO authenticated USING(public.can_access_floorplan(floorplan_id));
CREATE POLICY floorplan_assets_private_create ON public.floorplan_assets
 FOR INSERT TO authenticated WITH CHECK(
   public.can_manage_floorplan(floorplan_id) AND public.floorplan_device_allowed(floorplan_id,device_id));
CREATE POLICY floorplan_assets_private_update ON public.floorplan_assets
 FOR UPDATE TO authenticated USING(public.can_manage_floorplan(floorplan_id))
 WITH CHECK(public.can_manage_floorplan(floorplan_id) AND public.floorplan_device_allowed(floorplan_id,device_id));
CREATE POLICY floorplan_assets_private_delete ON public.floorplan_assets
 FOR DELETE TO authenticated USING(public.can_manage_floorplan(floorplan_id));

-- Inspection approval is a project-manager action; being the assigned inspector
-- alone does not authorize approving the completed inspection.
CREATE OR REPLACE FUNCTION public.guard_inspection_state_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF OLD.status='approved' AND NEW.status IS DISTINCT FROM OLD.status THEN
  RAISE EXCEPTION 'An approved inspection is final; use a timestamped amendment';
 END IF;
 IF NEW.status='rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
  IF OLD.status<>'submitted' OR auth.uid() IS NULL OR NOT public.can_manage_project(NEW.project_id) THEN
   RAISE EXCEPTION 'Only a project manager can reject a submitted inspection';
  END IF;
 END IF;
 IF NEW.status='submitted' AND OLD.status IS DISTINCT FROM 'submitted' THEN
  IF auth.uid() IS NULL OR NEW.completed_by IS DISTINCT FROM auth.uid() THEN
   RAISE EXCEPTION 'Only the signed-in inspector may submit their own inspection';
  END IF;
 END IF;
 IF NEW.status='approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
  IF OLD.status <> 'submitted' THEN
   RAISE EXCEPTION 'Only a submitted inspection can be approved';
  END IF;
  IF auth.uid() IS NULL OR NOT public.can_manage_project(NEW.project_id) THEN
   RAISE EXCEPTION 'Project manager permission required to approve an inspection';
  END IF;
  NEW.approved_by:=auth.uid();NEW.approved_at:=now();
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_inspection_state_change ON public.inspections;
CREATE TRIGGER guard_inspection_state_change BEFORE UPDATE ON public.inspections
 FOR EACH ROW EXECUTE FUNCTION public.guard_inspection_state_change();

-- Claim due escalations atomically. A short lease releases a claimed alarm if the
-- worker is interrupted; escalation may be retried, so notification delivery is
-- at-least-once, not guaranteed exactly-once.
CREATE OR REPLACE FUNCTION public.claim_due_alarm_escalations(max_alarms integer DEFAULT 20)
RETURNS SETOF public.alarm_events LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 RETURN QUERY
 WITH picked AS (
  SELECT a.id FROM public.alarm_events a
   WHERE a.resolved_at IS NULL AND a.acknowledged_at IS NULL
    AND a.next_escalation_at IS NOT NULL AND a.next_escalation_at<=now()
    AND (a.snoozed_until IS NULL OR a.snoozed_until<=now())
   ORDER BY a.next_escalation_at ASC
   FOR UPDATE SKIP LOCKED
   LIMIT LEAST(GREATEST(max_alarms,1),100)
 )
 UPDATE public.alarm_events e SET next_escalation_at=now()+interval '2 minutes',updated_at=now()
 FROM picked WHERE e.id=picked.id RETURNING e.*;
END $$;
REVOKE ALL ON FUNCTION public.claim_due_alarm_escalations(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_alarm_escalations(integer) TO service_role;

-- The report cursor must be index-backed even when there are many readings per timestamp.
NOTIFY pgrst,'reload schema';
COMMIT;
