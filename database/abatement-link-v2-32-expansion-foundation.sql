-- Abatement Link v2.32 EXPANSION FOUNDATION — REVIEW ONLY, NOT APPLIED.
-- Apply after v2.31 only after staging review / backups.
-- Reuses projects, project_asset_assignments, project_requirements, devices,
-- device_readings, project_corrective_actions, alarm_events and companies.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Persistent facility hierarchy is optional. Existing text facility fields remain intact.
CREATE TABLE IF NOT EXISTS public.facilities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES auth.users(id), name text NOT NULL,
 address text, timezone text NOT NULL DEFAULT 'America/Toronto', notes text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT facility_name_nonempty CHECK (length(trim(name)) BETWEEN 1 AND 180)
);
CREATE INDEX IF NOT EXISTS facilities_company_idx ON public.facilities(company_id);
CREATE TABLE IF NOT EXISTS public.facility_buildings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
 name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.facility_floors (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), building_id uuid NOT NULL REFERENCES public.facility_buildings(id) ON DELETE CASCADE,
 name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS facility_id uuid REFERENCES public.facilities(id) ON DELETE SET NULL;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS facility_building_id uuid REFERENCES public.facility_buildings(id) ON DELETE SET NULL;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS facility_floor_id uuid REFERENCES public.facility_floors(id) ON DELETE SET NULL;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS facility_timezone text DEFAULT 'America/Toronto';
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS customer_name text;

-- Keep the project's existing status enum/check intact in this migration. Existing
-- draft/active/paused/completed/archived statuses continue to work as before.
CREATE TABLE IF NOT EXISTS public.project_phases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 name text NOT NULL, position integer NOT NULL DEFAULT 0, start_at timestamptz,
 end_at timestamptz, notes text, created_by uuid REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (end_at IS NULL OR start_at IS NULL OR end_at >= start_at)
);
CREATE INDEX IF NOT EXISTS project_phases_project_idx ON public.project_phases(project_id, position);
CREATE TABLE IF NOT EXISTS public.project_phase_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phase_id uuid NOT NULL REFERENCES public.project_phases(id) ON DELETE CASCADE,
 project_asset_assignment_id uuid NOT NULL REFERENCES public.project_asset_assignments(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (phase_id, project_asset_assignment_id)
);
CREATE OR REPLACE FUNCTION public.validate_project_phase_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT p.project_id FROM public.project_phases p WHERE p.id = NEW.phase_id) IS DISTINCT FROM
    (SELECT a.project_id FROM public.project_asset_assignments a WHERE a.id = NEW.project_asset_assignment_id)
 THEN RAISE EXCEPTION 'Phase and equipment assignment must belong to the same project'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS project_phase_assignment_check ON public.project_phase_assignments;
CREATE TRIGGER project_phase_assignment_check BEFORE INSERT OR UPDATE ON public.project_phase_assignments
 FOR EACH ROW EXECUTE FUNCTION public.validate_project_phase_assignment();
-- Preserve historical context even if a device is renamed or reassigned later.
ALTER TABLE public.project_asset_assignments ADD COLUMN IF NOT EXISTS device_snapshot jsonb;
CREATE OR REPLACE FUNCTION public.snapshot_project_device() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE d record; p record; approved boolean := false;
BEGIN
 SELECT id, owner_id, serial_number, nickname, model INTO d FROM public.devices WHERE id = NEW.device_id;
 SELECT id, owner_id, company_id INTO p FROM public.projects WHERE id = NEW.project_id;
 IF d.id IS NULL OR p.id IS NULL THEN RAISE EXCEPTION 'Device or project unavailable'; END IF;
 IF p.company_id IS NULL THEN
  approved := (d.owner_id = p.owner_id);
 ELSE
  SELECT EXISTS(SELECT 1 FROM public.company_devices cd WHERE cd.company_id=p.company_id AND cd.device_id=d.id) INTO approved;
 END IF;
 IF NOT approved THEN RAISE EXCEPTION 'Device does not belong to this project organization'; END IF;
 IF NEW.assigned_at < now()-interval '5 minutes' THEN RAISE EXCEPTION 'Backdated equipment assignments require administrator migration review'; END IF;
  NEW.device_snapshot := jsonb_build_object('device_id',d.id,'serial_number',d.serial_number,
   'name',d.nickname,'model',d.model,'captured_at',now(),
   'authorization_verified',true,'authorized_company_id',p.company_id);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS snapshot_project_device ON public.project_asset_assignments;
CREATE TRIGGER snapshot_project_device BEFORE INSERT ON public.project_asset_assignments FOR EACH ROW EXECUTE FUNCTION public.snapshot_project_device();
UPDATE public.project_asset_assignments a SET device_snapshot = jsonb_build_object(
 'device_id', d.id,'serial_number',d.serial_number,'name',d.nickname,'model',d.model,'captured_at',a.assigned_at, 'authorization_verified',false)
FROM public.devices d WHERE a.device_id=d.id AND a.device_snapshot IS NULL;

-- Preserve assignment identity and historical security snapshot after initial creation.
CREATE OR REPLACE FUNCTION public.prevent_project_assignment_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.device_id IS DISTINCT FROM OLD.device_id
 OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR NEW.device_snapshot IS DISTINCT FROM OLD.device_snapshot
 THEN RAISE EXCEPTION 'Historical assignment identity and snapshot cannot be rewritten'; END IF;
 IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS DISTINCT FROM OLD.removed_at
 THEN RAISE EXCEPTION 'Equipment removal time cannot be changed; make a new assignment'; END IF;
 IF NEW.removed_at IS NOT NULL AND NEW.removed_at < NEW.assigned_at
 THEN RAISE EXCEPTION 'Removal cannot precede assignment'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prevent_project_assignment_rewrite ON public.project_asset_assignments;
CREATE TRIGGER prevent_project_assignment_rewrite BEFORE UPDATE ON public.project_asset_assignments
 FOR EACH ROW EXECUTE FUNCTION public.prevent_project_assignment_rewrite();


-- Compliance settings are separate from monitoring infrastructure. Template content
-- is a customer-reviewed versioned snapshot; never impose universal thresholds.
CREATE TABLE IF NOT EXISTS public.compliance_profiles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES auth.users(id), name text NOT NULL,
 category text NOT NULL DEFAULT 'custom', version integer NOT NULL DEFAULT 1,
 definition jsonb NOT NULL DEFAULT '{}'::jsonb, approval_status text NOT NULL DEFAULT 'draft'
  CHECK(approval_status IN ('draft','approved','retired')),
 approved_by uuid REFERENCES auth.users(id), approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(version >= 1)
);
CREATE TABLE IF NOT EXISTS public.project_compliance_settings (
 project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, title text NOT NULL DEFAULT 'Easy Compliance',
 profile_snapshots jsonb NOT NULL DEFAULT '[]'::jsonb,
 expected_interval_seconds integer NOT NULL DEFAULT 60 CHECK(expected_interval_seconds BETWEEN 10 AND 86400),
 gap_tolerance_factor numeric NOT NULL DEFAULT 1.5 CHECK(gap_tolerance_factor BETWEEN 1 AND 10),
 monitoring_schedule jsonb NOT NULL DEFAULT '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"24:00"}'::jsonb,
 approved_by uuid REFERENCES auth.users(id), approved_at timestamptz,
 updated_by uuid REFERENCES auth.users(id), updated_at timestamptz NOT NULL DEFAULT now()
);
-- Existing project_requirements.effective_at remains the authoritative threshold timeline.

-- Versioned inspections; the completed instance freezes question and answer records.
CREATE TABLE IF NOT EXISTS public.inspection_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
 created_by uuid NOT NULL REFERENCES auth.users(id), name text NOT NULL,
 category text NOT NULL DEFAULT 'custom', active boolean NOT NULL DEFAULT true,
 current_version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.inspection_template_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), template_id uuid NOT NULL REFERENCES public.inspection_templates(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK(version > 0), questions jsonb NOT NULL DEFAULT '[]'::jsonb,
 published_at timestamptz NOT NULL DEFAULT now(), published_by uuid REFERENCES auth.users(id),
 UNIQUE(template_id,version), CHECK(jsonb_typeof(questions)='array')
);
CREATE TABLE IF NOT EXISTS public.inspections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 phase_id uuid REFERENCES public.project_phases(id) ON DELETE SET NULL,
 template_version_id uuid REFERENCES public.inspection_template_versions(id) ON DELETE SET NULL,
 title text NOT NULL, question_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
 responses jsonb NOT NULL DEFAULT '{}'::jsonb, status text NOT NULL DEFAULT 'draft'
  CHECK(status IN ('draft','submitted','approved','rejected')),
 assigned_to uuid REFERENCES auth.users(id), due_at timestamptz, completed_by uuid REFERENCES auth.users(id),
 completed_at timestamptz, approved_by uuid REFERENCES auth.users(id), approved_at timestamptz,
 signature_name text, created_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(jsonb_typeof(question_snapshot)='array')
);
CREATE INDEX IF NOT EXISTS inspections_project_idx ON public.inspections(project_id, due_at);
CREATE TABLE IF NOT EXISTS public.inspection_amendments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), inspection_id uuid NOT NULL REFERENCES public.inspections(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES auth.users(id), reason text NOT NULL,
 correction jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.lock_completed_inspection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status IN ('submitted','approved','rejected') AND
    (NEW.question_snapshot IS DISTINCT FROM OLD.question_snapshot OR NEW.responses IS DISTINCT FROM OLD.responses
    OR NEW.title IS DISTINCT FROM OLD.title OR NEW.template_version_id IS DISTINCT FROM OLD.template_version_id
    OR NEW.signature_name IS DISTINCT FROM OLD.signature_name OR NEW.completed_at IS DISTINCT FROM OLD.completed_at)
 THEN RAISE EXCEPTION 'Submitted inspection is immutable. Record an amendment instead.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lock_completed_inspection ON public.inspections;
CREATE TRIGGER lock_completed_inspection BEFORE UPDATE ON public.inspections FOR EACH ROW EXECUTE FUNCTION public.lock_completed_inspection();
CREATE TABLE IF NOT EXISTS public.inspection_schedules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 template_version_id uuid NOT NULL REFERENCES public.inspection_template_versions(id),
 assigned_to uuid REFERENCES auth.users(id), frequency text NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
 next_due_at timestamptz NOT NULL, active boolean NOT NULL DEFAULT true,
 created_by uuid REFERENCES auth.users(id), last_created_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);

-- Alarm events stay authoritative for environmental alarms; incidents are an action workflow.
CREATE TABLE IF NOT EXISTS public.project_incidents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 phase_id uuid REFERENCES public.project_phases(id) ON DELETE SET NULL,
 area_id uuid REFERENCES public.areas(id) ON DELETE SET NULL,
 device_id uuid REFERENCES public.devices(id) ON DELETE SET NULL,
 source_alarm_id uuid UNIQUE REFERENCES public.alarm_events(id) ON DELETE SET NULL,
 source_inspection_id uuid REFERENCES public.inspections(id) ON DELETE SET NULL,
 category text NOT NULL DEFAULT 'manual', severity text NOT NULL DEFAULT 'medium',
 title text NOT NULL, description text, status text NOT NULL DEFAULT 'open'
  CHECK(status IN ('open','acknowledged','in_progress','resolved','closed')),
 detected_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz,
 resolution_note text, assigned_to uuid REFERENCES auth.users(id),
 created_by uuid REFERENCES auth.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.project_corrective_actions ADD COLUMN IF NOT EXISTS incident_id uuid REFERENCES public.project_incidents(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS public.project_activity_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 actor_id uuid REFERENCES auth.users(id), action text NOT NULL, entity_type text NOT NULL,
 entity_id uuid, detail jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_activity_audit_idx ON public.project_activity_audit(project_id,created_at DESC);

-- Reporting: locked snapshots, idempotent schedule slots and versioned artifacts.
CREATE TABLE IF NOT EXISTS public.monitoring_report_schedules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 title text NOT NULL DEFAULT 'Daily monitoring report', cadence text NOT NULL CHECK(cadence IN ('daily','weekly','monthly')),
 next_due_at timestamptz NOT NULL, recipients text[] NOT NULL DEFAULT '{}',
 include_metrics text[] NOT NULL DEFAULT ARRAY['pressure']::text[],
 active boolean NOT NULL DEFAULT false, -- opt-in, never automatically email anyone
 created_by uuid REFERENCES auth.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(cardinality(recipients) <= 20)
);
CREATE TABLE IF NOT EXISTS public.monitoring_report_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 schedule_id uuid REFERENCES public.monitoring_report_schedules(id) ON DELETE SET NULL,
 slot_at timestamptz, status text NOT NULL DEFAULT 'queued'
  CHECK(status IN ('queued','generating','complete','sent','failed')),
 period_start timestamptz NOT NULL, period_end timestamptz NOT NULL,
 report_snapshot jsonb, artifact_path text, delivered_to text[] NOT NULL DEFAULT '{}',
 error_summary text, generated_by uuid REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 UNIQUE(schedule_id,slot_at), CHECK(period_end > period_start)
);
CREATE INDEX IF NOT EXISTS monitoring_report_runs_idx ON public.monitoring_report_runs(project_id,created_at DESC);

-- Strict RLS for all NEW tables; inherit existing project/organization authorization.
CREATE OR REPLACE FUNCTION public.can_manage_facility(target_facility_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.facilities f WHERE f.id=target_facility_id AND
 (f.created_by=auth.uid() OR (f.company_id IS NOT NULL AND public.user_can_manage_company(f.company_id))));
$$;
CREATE OR REPLACE FUNCTION public.can_access_facility(target_facility_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.facilities f WHERE f.id=target_facility_id AND
 (f.created_by=auth.uid() OR (f.company_id IS NOT NULL AND public.is_company_member(f.company_id))));
$$;
CREATE OR REPLACE FUNCTION public.can_access_expansion_template(target_template_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.inspection_templates t WHERE t.id=target_template_id AND
 (t.created_by=auth.uid() OR (t.company_id IS NOT NULL AND public.is_company_member(t.company_id))));
$$;
CREATE OR REPLACE FUNCTION public.can_manage_expansion_template(target_template_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.inspection_templates t WHERE t.id=target_template_id AND
 (t.created_by=auth.uid() OR (t.company_id IS NOT NULL AND public.user_can_manage_company(t.company_id))));
$$;

ALTER TABLE public.facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facility_buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facility_floors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_phases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_phase_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_compliance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspection_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspection_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspection_amendments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspection_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_activity_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_report_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_report_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY facilities_read ON public.facilities FOR SELECT TO authenticated USING(public.can_access_facility(id));
CREATE POLICY facilities_add ON public.facilities FOR INSERT TO authenticated WITH CHECK(created_by=auth.uid() AND (company_id IS NULL OR public.user_can_manage_company(company_id)));
CREATE POLICY facilities_edit ON public.facilities FOR UPDATE TO authenticated USING(public.can_manage_facility(id)) WITH CHECK(public.can_manage_facility(id));
CREATE POLICY buildings_read ON public.facility_buildings FOR SELECT TO authenticated USING(public.can_access_facility(facility_id));
CREATE POLICY buildings_manage ON public.facility_buildings FOR ALL TO authenticated USING(public.can_manage_facility(facility_id)) WITH CHECK(public.can_manage_facility(facility_id));
CREATE POLICY floors_read ON public.facility_floors FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.facility_buildings b WHERE b.id=building_id AND public.can_access_facility(b.facility_id)));
CREATE POLICY floors_manage ON public.facility_floors FOR ALL TO authenticated USING(EXISTS(SELECT 1 FROM public.facility_buildings b WHERE b.id=building_id AND public.can_manage_facility(b.facility_id))) WITH CHECK(EXISTS(SELECT 1 FROM public.facility_buildings b WHERE b.id=building_id AND public.can_manage_facility(b.facility_id)));
CREATE POLICY phases_read ON public.project_phases FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY phases_manage ON public.project_phases FOR ALL TO authenticated USING(public.can_manage_project(project_id)) WITH CHECK(public.can_manage_project(project_id));
CREATE POLICY phase_devices_read ON public.project_phase_assignments FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.project_phases p WHERE p.id=phase_id AND public.can_access_project(p.project_id)));
CREATE POLICY phase_devices_manage ON public.project_phase_assignments FOR ALL TO authenticated USING(EXISTS(SELECT 1 FROM public.project_phases p WHERE p.id=phase_id AND public.can_manage_project(p.project_id))) WITH CHECK(EXISTS(SELECT 1 FROM public.project_phases p WHERE p.id=phase_id AND public.can_manage_project(p.project_id)));
CREATE POLICY profiles_read ON public.compliance_profiles FOR SELECT TO authenticated USING(created_by=auth.uid() OR (company_id IS NOT NULL AND public.is_company_member(company_id)));
CREATE POLICY profiles_manage ON public.compliance_profiles FOR ALL TO authenticated USING(created_by=auth.uid() OR (company_id IS NOT NULL AND public.user_can_manage_company(company_id))) WITH CHECK(created_by=auth.uid() OR (company_id IS NOT NULL AND public.user_can_manage_company(company_id)));
CREATE POLICY compliance_read ON public.project_compliance_settings FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY compliance_manage ON public.project_compliance_settings FOR ALL TO authenticated USING(public.can_manage_project(project_id)) WITH CHECK(public.can_manage_project(project_id));
CREATE POLICY inspection_templates_read ON public.inspection_templates FOR SELECT TO authenticated USING(public.can_access_expansion_template(id));
CREATE POLICY inspection_templates_add ON public.inspection_templates FOR INSERT TO authenticated WITH CHECK(created_by=auth.uid() AND (company_id IS NULL OR public.user_can_manage_company(company_id)));
CREATE POLICY inspection_templates_edit ON public.inspection_templates FOR UPDATE TO authenticated USING(public.can_manage_expansion_template(id)) WITH CHECK(public.can_manage_expansion_template(id));
CREATE POLICY inspection_template_versions_read ON public.inspection_template_versions FOR SELECT TO authenticated USING(public.can_access_expansion_template(template_id));
CREATE POLICY inspection_template_versions_add ON public.inspection_template_versions FOR INSERT TO authenticated WITH CHECK(public.can_manage_expansion_template(template_id));
CREATE POLICY inspections_read ON public.inspections FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY inspections_add ON public.inspections FOR INSERT TO authenticated WITH CHECK(public.can_access_project(project_id) AND created_by=auth.uid());
CREATE POLICY inspections_edit ON public.inspections FOR UPDATE TO authenticated USING(public.can_manage_project(project_id) OR assigned_to=auth.uid() OR created_by=auth.uid()) WITH CHECK(public.can_manage_project(project_id) OR assigned_to=auth.uid() OR created_by=auth.uid());
CREATE POLICY amendments_read ON public.inspection_amendments FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.inspections i WHERE i.id=inspection_id AND public.can_access_project(i.project_id)));
CREATE POLICY amendments_add ON public.inspection_amendments FOR INSERT TO authenticated WITH CHECK(actor_id=auth.uid() AND EXISTS(SELECT 1 FROM public.inspections i WHERE i.id=inspection_id AND public.can_access_project(i.project_id)));
CREATE POLICY inspection_schedules_read ON public.inspection_schedules FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY inspection_schedules_manage ON public.inspection_schedules FOR ALL TO authenticated USING(public.can_manage_project(project_id)) WITH CHECK(public.can_manage_project(project_id));
CREATE POLICY incidents_read ON public.project_incidents FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY incidents_add ON public.project_incidents FOR INSERT TO authenticated WITH CHECK(public.can_access_project(project_id) AND created_by=auth.uid());
CREATE POLICY incidents_edit ON public.project_incidents FOR UPDATE TO authenticated USING(public.can_manage_project(project_id) OR assigned_to=auth.uid() OR created_by=auth.uid()) WITH CHECK(public.can_manage_project(project_id) OR assigned_to=auth.uid() OR created_by=auth.uid());
CREATE POLICY audit_read ON public.project_activity_audit FOR SELECT TO authenticated USING(public.can_access_project(project_id));
-- No authenticated INSERT/UPDATE/DELETE on audit; audit events must be server-authored.
CREATE POLICY report_schedules_read ON public.monitoring_report_schedules FOR SELECT TO authenticated USING(public.can_access_project(project_id));
CREATE POLICY report_schedules_manage ON public.monitoring_report_schedules FOR ALL TO authenticated USING(public.can_manage_project(project_id)) WITH CHECK(public.can_manage_project(project_id));
CREATE POLICY report_runs_read ON public.monitoring_report_runs FOR SELECT TO authenticated USING(public.can_access_project(project_id));
-- No authenticated INSERT/UPDATE/DELETE for report artifacts; server only.

-- Stop cross-project facility assignment. Uses the current project organization.
CREATE OR REPLACE FUNCTION public.validate_project_facility() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f record;
BEGIN
 IF NEW.facility_id IS NULL THEN RETURN NEW; END IF;
 SELECT id,company_id,created_by INTO f FROM public.facilities WHERE id=NEW.facility_id;
 IF NOT FOUND OR (NEW.company_id IS DISTINCT FROM f.company_id AND NOT (NEW.company_id IS NULL AND f.created_by=NEW.owner_id))
 THEN RAISE EXCEPTION 'Facility does not belong to the project organization or owner'; END IF;
 IF NEW.facility_building_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.facility_buildings WHERE id=NEW.facility_building_id AND facility_id=NEW.facility_id) THEN
 RAISE EXCEPTION 'Building is not part of facility'; END IF;
 IF NEW.facility_floor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.facility_floors fl JOIN public.facility_buildings b ON b.id=fl.building_id WHERE fl.id=NEW.facility_floor_id AND b.facility_id=NEW.facility_id AND (NEW.facility_building_id IS NULL OR b.id=NEW.facility_building_id)) THEN
 RAISE EXCEPTION 'Floor does not belong to facility/building'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS validate_project_facility ON public.projects;
CREATE TRIGGER validate_project_facility BEFORE INSERT OR UPDATE OF facility_id,facility_building_id,facility_floor_id,company_id ON public.projects FOR EACH ROW EXECUTE FUNCTION public.validate_project_facility();

-- Lock template versions from changes. New versions must be inserted instead.
CREATE OR REPLACE FUNCTION public.immutable_inspection_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published inspection template versions cannot be updated/deleted'; END $$;
DROP TRIGGER IF EXISTS immutable_inspection_version ON public.inspection_template_versions;
CREATE TRIGGER immutable_inspection_version BEFORE UPDATE OR DELETE ON public.inspection_template_versions FOR EACH ROW EXECUTE FUNCTION public.immutable_inspection_version();

-- Phase/incident references may not point across projects.
CREATE OR REPLACE FUNCTION public.validate_expansion_project_refs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.phase_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.project_phases p WHERE p.id=NEW.phase_id AND p.project_id=NEW.project_id) THEN
  RAISE EXCEPTION 'Phase belongs to another project'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inspection_phase_project_check ON public.inspections;
CREATE TRIGGER inspection_phase_project_check BEFORE INSERT OR UPDATE ON public.inspections FOR EACH ROW EXECUTE FUNCTION public.validate_expansion_project_refs();
DROP TRIGGER IF EXISTS incident_phase_project_check ON public.project_incidents;
CREATE TRIGGER incident_phase_project_check BEFORE INSERT OR UPDATE ON public.project_incidents FOR EACH ROW EXECUTE FUNCTION public.validate_expansion_project_refs();

-- Report data must remain private; only the backend service role uploads PDFs.
INSERT INTO storage.buckets(id,name,public,allowed_mime_types)
VALUES ('abatement-project-reports','abatement-project-reports',false,ARRAY['application/pdf'])
ON CONFLICT(id) DO NOTHING;
ALTER TABLE public.monitoring_report_runs ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.monitoring_report_runs ADD COLUMN IF NOT EXISTS next_retry_at timestamptz;
ALTER TABLE public.monitoring_report_runs ADD COLUMN IF NOT EXISTS lease_until timestamptz;

-- Atomic schedule claiming with facility-local daily/weekly/monthly windows and DST.
CREATE OR REPLACE FUNCTION public.claim_due_compliance_schedules(max_jobs integer DEFAULT 8)
RETURNS TABLE(run_id uuid, project_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s record; tz text; local_slot timestamp; local_end timestamp; local_start timestamp; new_run uuid;
BEGIN
 FOR s IN SELECT sch.* FROM public.monitoring_report_schedules sch
  WHERE sch.active AND sch.next_due_at<=now() ORDER BY sch.next_due_at
  FOR UPDATE SKIP LOCKED LIMIT LEAST(greatest(max_jobs,1),20) LOOP
  SELECT COALESCE(NULLIF(p.facility_timezone,''),'UTC') INTO tz FROM public.projects p WHERE p.id=s.project_id;
  local_slot:=s.next_due_at AT TIME ZONE tz;
  local_end:=date_trunc(CASE s.cadence WHEN 'daily' THEN 'day' WHEN 'weekly' THEN 'week' ELSE 'month' END,local_slot);
  local_start:=local_end-(CASE s.cadence WHEN 'daily' THEN interval '1 day' WHEN 'weekly' THEN interval '1 week' ELSE interval '1 month' END);
  INSERT INTO public.monitoring_report_runs(schedule_id,slot_at,project_id,period_start,period_end,status)
  VALUES(s.id,s.next_due_at,s.project_id,local_start AT TIME ZONE tz,local_end AT TIME ZONE tz,'queued')
  ON CONFLICT(schedule_id,slot_at) DO NOTHING RETURNING id INTO new_run;
  UPDATE public.monitoring_report_schedules SET next_due_at=(local_slot +
    CASE s.cadence WHEN 'daily' THEN interval '1 day' WHEN 'weekly' THEN interval '1 week' ELSE interval '1 month' END) AT TIME ZONE tz,
    updated_at=now() WHERE id=s.id;
  IF new_run IS NOT NULL THEN run_id:=new_run;project_id:=s.project_id;RETURN NEXT;END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.claim_due_compliance_schedules(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_compliance_schedules(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_compliance_report_runs(max_jobs integer DEFAULT 4)
RETURNS TABLE(run_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j record;
BEGIN
 FOR j IN SELECT r.id FROM public.monitoring_report_runs r
 WHERE (r.status='queued' OR r.status='failed' AND r.attempts<4 AND r.next_retry_at<=now()
 OR r.status='generating' AND r.lease_until<now() AND r.attempts<4)
 ORDER BY r.created_at FOR UPDATE SKIP LOCKED LIMIT LEAST(greatest(max_jobs,1),10) LOOP
  UPDATE public.monitoring_report_runs SET status='generating',attempts=attempts+1,
    lease_until=now()+interval '3 minutes',error_summary=NULL WHERE id=j.id;
  run_id:=j.id;RETURN NEXT;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.claim_compliance_report_runs(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_compliance_report_runs(integer) TO service_role;

-- Explicit grants prevent privilege defaults from causing a 403 before RLS evaluation.
GRANT SELECT,INSERT,UPDATE,DELETE ON public.facilities,public.facility_buildings,public.facility_floors,
 public.project_phases,public.project_phase_assignments,public.compliance_profiles,
 public.project_compliance_settings,public.inspection_templates,public.inspection_template_versions,
 public.inspections,public.inspection_amendments,public.inspection_schedules,public.project_incidents,
 public.monitoring_report_schedules TO authenticated;
GRANT SELECT ON public.project_activity_audit,public.monitoring_report_runs TO authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS incidents_one_per_failed_inspection ON public.project_incidents(source_inspection_id) WHERE source_inspection_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validate_facility_timezone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone) THEN RAISE EXCEPTION 'Invalid IANA time zone: %',NEW.timezone; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS validate_facility_timezone ON public.facilities;
CREATE TRIGGER validate_facility_timezone BEFORE INSERT OR UPDATE OF timezone ON public.facilities FOR EACH ROW EXECUTE FUNCTION public.validate_facility_timezone();

-- User enters an IANA facility-local clock time; database converts it to UTC.
CREATE OR REPLACE FUNCTION public.create_project_report_schedule(p_project_id uuid,p_cadence text,p_recipient text,p_local_due timestamp)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tz text; result uuid;
BEGIN
 IF NOT public.can_manage_project(p_project_id) THEN RAISE EXCEPTION 'Project management access required'; END IF;
 IF p_cadence NOT IN ('daily','weekly','monthly') THEN RAISE EXCEPTION 'Invalid cadence'; END IF;
 IF p_recipient !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter a valid recipient email'; END IF;
 SELECT COALESCE(NULLIF(facility_timezone,''),'UTC') INTO tz FROM public.projects WHERE id=p_project_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project not found'; END IF;
 INSERT INTO public.monitoring_report_schedules(project_id,title,cadence,recipients,next_due_at,created_by,active)
 VALUES(p_project_id,initcap(p_cadence)||' monitoring report',p_cadence,ARRAY[p_recipient],p_local_due AT TIME ZONE tz,auth.uid(),false)
 RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_project_report_schedule(uuid,text,text,timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_project_report_schedule(uuid,text,text,timestamp) TO authenticated;

-- Scheduled inspections create real immutable-versioned tasks, not browser timers.
ALTER TABLE public.inspections ADD COLUMN IF NOT EXISTS schedule_id uuid REFERENCES public.inspection_schedules(id) ON DELETE SET NULL;
ALTER TABLE public.inspections ADD COLUMN IF NOT EXISTS due_slot_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS inspection_schedule_slots_unique ON public.inspections(schedule_id,due_slot_at) WHERE schedule_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public.create_project_inspection_schedule(p_project_id uuid,p_template_version_id uuid,p_cadence text,p_local_due timestamp)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tz text; new_id uuid;
BEGIN
 IF NOT public.can_manage_project(p_project_id) THEN RAISE EXCEPTION 'Project management access required'; END IF;
 IF p_cadence NOT IN ('daily','weekly','monthly') THEN RAISE EXCEPTION 'Invalid inspection cadence'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.inspection_template_versions v JOIN public.inspection_templates t ON t.id=v.template_id
 WHERE v.id=p_template_version_id AND public.can_access_expansion_template(t.id)) THEN RAISE EXCEPTION 'Inspection template not available'; END IF;
 SELECT COALESCE(NULLIF(facility_timezone,''),'UTC') INTO tz FROM public.projects WHERE id=p_project_id;
 INSERT INTO public.inspection_schedules(project_id,template_version_id,frequency,next_due_at,created_by,active)
 VALUES(p_project_id,p_template_version_id,p_cadence,p_local_due AT TIME ZONE tz,auth.uid(),true) RETURNING id INTO new_id;
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.create_project_inspection_schedule(uuid,uuid,text,timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_project_inspection_schedule(uuid,uuid,text,timestamp) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_due_project_inspections(max_schedules integer DEFAULT 25)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sch record; timezone_name text; local_due timestamp; info record; added integer := 0;
BEGIN
 FOR sch IN SELECT s.* FROM public.inspection_schedules s
 WHERE s.active AND s.next_due_at<=now() ORDER BY s.next_due_at FOR UPDATE SKIP LOCKED LIMIT LEAST(greatest(max_schedules,1),100) LOOP
  SELECT COALESCE(NULLIF(facility_timezone,''),'UTC') INTO timezone_name FROM public.projects WHERE id=sch.project_id;
  SELECT v.questions,t.name INTO info FROM public.inspection_template_versions v JOIN public.inspection_templates t ON t.id=v.template_id WHERE v.id=sch.template_version_id;
  IF NOT FOUND THEN CONTINUE; END IF;
  INSERT INTO public.inspections(project_id,schedule_id,due_slot_at,template_version_id,title,question_snapshot,
    assigned_to,due_at,created_by,status)
  VALUES(sch.project_id,sch.id,sch.next_due_at,sch.template_version_id,info.name,info.questions,
   sch.assigned_to,sch.next_due_at,COALESCE(sch.created_by,(SELECT owner_id FROM public.projects WHERE id=sch.project_id)),'draft')
  ON CONFLICT DO NOTHING;
  local_due:=sch.next_due_at AT TIME ZONE timezone_name;
  UPDATE public.inspection_schedules SET next_due_at=(local_due +
    CASE sch.frequency WHEN 'daily' THEN interval '1 day' WHEN 'weekly' THEN interval '1 week' ELSE interval '1 month' END) AT TIME ZONE timezone_name,
    last_created_at=now() WHERE id=sch.id;
  added:=added+1;
 END LOOP;
 RETURN added;
END $$;
REVOKE ALL ON FUNCTION public.create_due_project_inspections(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_due_project_inspections(integer) TO service_role;

-- Append-only change history; never write raw inspection answers or secrets into logs.
CREATE OR REPLACE FUNCTION public.audit_expansion_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE project_ref uuid; identity uuid; detail_data jsonb; resource uuid;
BEGIN
 IF TG_OP='DELETE' THEN
  project_ref:=OLD.project_id;resource:=CASE WHEN TG_TABLE_NAME='project_compliance_settings' THEN OLD.project_id ELSE OLD.id END;
 ELSE
  project_ref:=NEW.project_id;
  IF TG_TABLE_NAME='project_compliance_settings' THEN resource:=NEW.project_id; ELSE resource:=NEW.id; END IF;
 END IF;
 IF project_ref IS NULL THEN RETURN COALESCE(NEW,OLD); END IF;
 identity:=auth.uid();
 detail_data:=jsonb_build_object('operation',TG_OP,'status',CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW)->>'status' END);
 INSERT INTO public.project_activity_audit(project_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(project_ref,identity,lower(TG_OP),TG_TABLE_NAME,resource,detail_data);
 RETURN COALESCE(NEW,OLD);
END $$;
DROP TRIGGER IF EXISTS audit_project_phases ON public.project_phases;
CREATE TRIGGER audit_project_phases AFTER INSERT OR UPDATE OR DELETE ON public.project_phases FOR EACH ROW EXECUTE FUNCTION public.audit_expansion_change();
DROP TRIGGER IF EXISTS audit_compliance_settings ON public.project_compliance_settings;
CREATE TRIGGER audit_compliance_settings AFTER INSERT OR UPDATE OR DELETE ON public.project_compliance_settings FOR EACH ROW EXECUTE FUNCTION public.audit_expansion_change();
DROP TRIGGER IF EXISTS audit_inspections ON public.inspections;
CREATE TRIGGER audit_inspections AFTER INSERT OR UPDATE OR DELETE ON public.inspections FOR EACH ROW EXECUTE FUNCTION public.audit_expansion_change();
DROP TRIGGER IF EXISTS audit_incidents ON public.project_incidents;
CREATE TRIGGER audit_incidents AFTER INSERT OR UPDATE OR DELETE ON public.project_incidents FOR EACH ROW EXECUTE FUNCTION public.audit_expansion_change();
DROP TRIGGER IF EXISTS audit_monitoring_report_schedules ON public.monitoring_report_schedules;
CREATE TRIGGER audit_monitoring_report_schedules AFTER INSERT OR UPDATE OR DELETE ON public.monitoring_report_schedules FOR EACH ROW EXECUTE FUNCTION public.audit_expansion_change();

COMMIT;