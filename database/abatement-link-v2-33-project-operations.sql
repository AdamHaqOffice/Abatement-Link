-- Abatement Link v2.33 — project operations. ADDITIVE migration after v2.32.
-- LOCAL REVIEW ONLY. This migration has NOT been run against a live database.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Explicit project-level sharing for already-registered Abatement Link users.
-- This does not make the user a member of the owning company.
CREATE TABLE IF NOT EXISTS public.project_access_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('viewer','inspector','project_manager')),
 created_by uuid NOT NULL REFERENCES auth.users(id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,user_id)
);
CREATE INDEX IF NOT EXISTS project_access_grants_user_idx ON public.project_access_grants(user_id,project_id) WHERE active;
CREATE INDEX IF NOT EXISTS project_access_grants_project_idx ON public.project_access_grants(project_id);
ALTER TABLE public.project_access_grants ENABLE ROW LEVEL SECURITY;
-- The server alone may add/remove grants after rechecking permissions; clients can read their own grants.
CREATE POLICY project_access_grants_read ON public.project_access_grants FOR SELECT TO authenticated
 USING(user_id=auth.uid() OR public.can_manage_project(project_id));
REVOKE INSERT,UPDATE,DELETE ON public.project_access_grants FROM authenticated,anon;
GRANT SELECT ON public.project_access_grants TO authenticated;

-- Expand existing project authorization; permissions are still scoped to one project.
-- Do not expand company membership or broad device ownership based on project grants.
CREATE OR REPLACE FUNCTION public.can_access_project(target_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.projects p WHERE p.id=target_project_id
  AND (p.owner_id=auth.uid()
    OR (p.company_id IS NOT NULL AND EXISTS(
      SELECT 1 FROM public.company_members cm
      WHERE cm.company_id=p.company_id AND cm.user_id=auth.uid() AND cm.accepted_at IS NOT NULL))
    OR EXISTS(SELECT 1 FROM public.project_access_grants g
      WHERE g.project_id=p.id AND g.user_id=auth.uid() AND g.active)
  )
 );
$$;
CREATE OR REPLACE FUNCTION public.can_manage_project(target_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.projects p WHERE p.id=target_project_id
  AND (p.owner_id=auth.uid()
    OR (p.company_id IS NOT NULL AND EXISTS(
      SELECT 1 FROM public.company_members cm
      WHERE cm.company_id=p.company_id AND cm.user_id=auth.uid()
      AND cm.accepted_at IS NOT NULL AND cm.role IN ('owner','admin')))
    OR EXISTS(SELECT 1 FROM public.project_access_grants g
      WHERE g.project_id=p.id AND g.user_id=auth.uid() AND g.active AND g.role='project_manager')
  )
 );
$$;

-- Document metadata only. Bytes are stored in a PRIVATE Supabase Storage bucket.
-- The server issues short-lived signed URLs after checking project permission.
CREATE TABLE IF NOT EXISTS public.project_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
 category text NOT NULL DEFAULT 'other' CHECK(category IN
 ('permit','risk_assessment','policy','floorplan','calibration','maintenance','photo','corrective_action','inspection','report','other')),
 mime_type text NOT NULL,
 size_bytes bigint NOT NULL DEFAULT 0 CHECK(size_bytes >= 0 AND size_bytes <= 15728640),
 storage_path text NOT NULL UNIQUE,
 version integer NOT NULL DEFAULT 1 CHECK(version > 0),
 replaces_id uuid REFERENCES public.project_documents(id) ON DELETE SET NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','archived')),
 uploaded_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 finalized_at timestamptz,
 expires_at timestamptz,
 notes text,
 CONSTRAINT document_storage_path_project CHECK(storage_path LIKE project_id::text || '/%')
);
CREATE INDEX IF NOT EXISTS project_documents_project_idx ON public.project_documents(project_id,created_at DESC);
ALTER TABLE public.project_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY project_documents_read ON public.project_documents FOR SELECT TO authenticated
 USING(public.can_access_project(project_id) AND status <> 'pending');
GRANT SELECT ON public.project_documents TO authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.project_documents FROM authenticated,anon;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('abatement-project-documents','abatement-project-documents',false,15728640,
 ARRAY['application/pdf','image/png','image/jpeg','text/plain','text/csv'])
ON CONFLICT(id) DO UPDATE SET public=false,file_size_limit=15728640;

-- Closeout is explicit, audited and non-destructive. No cascade cleanup of evidence.
CREATE TABLE IF NOT EXISTS public.project_closeouts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL UNIQUE REFERENCES public.projects(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','closed','reopened')),
 summary jsonb NOT NULL DEFAULT '{}'::jsonb,
 archived_at timestamptz,
 closed_at timestamptz,
 closed_by uuid REFERENCES auth.users(id),
 reopened_at timestamptz,
 reopened_by uuid REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.project_closeouts ENABLE ROW LEVEL SECURITY;
CREATE POLICY project_closeouts_read ON public.project_closeouts FOR SELECT TO authenticated USING(public.can_access_project(project_id));
REVOKE INSERT,UPDATE,DELETE ON public.project_closeouts FROM authenticated,anon;
GRANT SELECT ON public.project_closeouts TO authenticated;

-- Optional organization branding for generated reports. No custom domain support.
CREATE TABLE IF NOT EXISTS public.organization_report_branding (
 company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
 display_name text, report_header text, report_footer text,
 accent_hex text NOT NULL DEFAULT '#0B6FC6' CHECK(accent_hex ~ '^#[0-9a-fA-F]{6}$'),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES auth.users(id)
);
ALTER TABLE public.organization_report_branding ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_report_branding_read ON public.organization_report_branding FOR SELECT TO authenticated USING(public.is_company_member(company_id));
CREATE POLICY org_report_branding_insert ON public.organization_report_branding FOR INSERT TO authenticated WITH CHECK(public.user_can_manage_company(company_id) AND updated_by=auth.uid());
CREATE POLICY org_report_branding_update ON public.organization_report_branding FOR UPDATE TO authenticated USING(public.user_can_manage_company(company_id)) WITH CHECK(public.user_can_manage_company(company_id) AND updated_by=auth.uid());
GRANT SELECT,INSERT,UPDATE ON public.organization_report_branding TO authenticated;

-- Closeout must be performed by an authorized manager and never silently overwrite history.
-- Call RPC after previewing checklist. Open items block closeout, no override in this version.
CREATE OR REPLACE FUNCTION public.finish_project_closeout(p_project_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n_inspections integer; n_incidents integer; result_id uuid; who uuid:=auth.uid();
BEGIN
 IF who IS NULL OR NOT public.can_manage_project(p_project_id) THEN RAISE EXCEPTION 'You cannot close this project'; END IF;
 SELECT count(*) INTO n_inspections FROM public.inspections
  WHERE project_id=p_project_id AND status NOT IN ('submitted','approved');
 SELECT count(*) INTO n_incidents FROM public.project_incidents
  WHERE project_id=p_project_id AND status NOT IN ('resolved','closed');
 IF n_inspections>0 OR n_incidents>0 THEN
  RAISE EXCEPTION 'Closeout blocked: % incomplete inspections and % unresolved incidents',n_inspections,n_incidents;
 END IF;
 INSERT INTO public.project_closeouts(project_id,status,summary,closed_by,closed_at,archived_at)
 VALUES (p_project_id,'closed',jsonb_build_object('inspections_unfinished',n_inspections,
  'incidents_unresolved',n_incidents,'checked_at',now()),who,now(),now())
 ON CONFLICT(project_id) DO UPDATE SET status='closed',summary=EXCLUDED.summary,
 closed_by=EXCLUDED.closed_by,closed_at=EXCLUDED.closed_at,archived_at=EXCLUDED.archived_at,updated_at=now()
 RETURNING id INTO result_id;
 UPDATE public.projects SET status='archived' WHERE id=p_project_id;
 UPDATE public.monitoring_report_schedules SET active=false,updated_at=now() WHERE project_id=p_project_id;
 UPDATE public.inspection_schedules SET active=false WHERE project_id=p_project_id;
 INSERT INTO public.project_activity_audit(project_id,actor_id,action,entity_type,entity_id,detail)
 VALUES(p_project_id,who,'project_closed','project_closeout',result_id,
  jsonb_build_object('incomplete_inspections',n_inspections,'unresolved_incidents',n_incidents));
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION public.finish_project_closeout(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.finish_project_closeout(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reopen_project_closeout(p_project_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result_id uuid; who uuid:=auth.uid();
BEGIN
 IF who IS NULL OR NOT public.can_manage_project(p_project_id) THEN RAISE EXCEPTION 'No permission'; END IF;
 UPDATE public.project_closeouts SET status='reopened',reopened_at=now(),reopened_by=who,updated_at=now()
 WHERE project_id=p_project_id AND status='closed' RETURNING id INTO result_id;
 IF result_id IS NULL THEN RAISE EXCEPTION 'No closed project to reopen'; END IF;
 UPDATE public.projects SET status='active' WHERE id=p_project_id;
 INSERT INTO public.project_activity_audit(project_id,actor_id,action,entity_type,entity_id)
 VALUES(p_project_id,who,'project_reopened','project_closeout',result_id);
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION public.reopen_project_closeout(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reopen_project_closeout(uuid) TO authenticated;


-- Publish inspection templates in a single transaction. Earlier published versions remain immutable.
CREATE OR REPLACE FUNCTION public.publish_inspection_template(
 p_template_id uuid,p_company_id uuid,p_name text,p_questions jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target_id uuid; next_version integer; question jsonb; keys text[]:='{}'; who uuid:=auth.uid();
BEGIN
 IF who IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
 IF length(trim(COALESCE(p_name,''))) NOT BETWEEN 1 AND 150 THEN RAISE EXCEPTION 'Template name is required'; END IF;
 IF jsonb_typeof(p_questions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_questions)<1 OR jsonb_array_length(p_questions)>50
 THEN RAISE EXCEPTION 'Use between 1 and 50 questions'; END IF;
 FOR question IN SELECT value FROM jsonb_array_elements(p_questions) LOOP
  IF length(trim(COALESCE(question->>'text','')))<2 OR length(COALESCE(question->>'id',''))<1 OR
    COALESCE(question->>'type','') NOT IN ('pass_fail','yes_no','text','number','date','multiple_choice','checkboxes','photo','document','signature')
  THEN RAISE EXCEPTION 'Invalid question definition'; END IF;
  IF (question->>'id')=ANY(keys) THEN RAISE EXCEPTION 'Question IDs must be unique'; END IF;
  keys:=array_append(keys,question->>'id');
  IF question->>'type' IN ('multiple_choice','checkboxes') AND
    (jsonb_typeof(question->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(question->'options') NOT BETWEEN 2 AND 20)
  THEN RAISE EXCEPTION 'Choice questions require 2 to 20 options'; END IF;
 END LOOP;
 IF p_template_id IS NULL THEN
  IF p_company_id IS NOT NULL AND NOT public.user_can_manage_company(p_company_id) THEN RAISE EXCEPTION 'No company permission'; END IF;
  INSERT INTO public.inspection_templates(company_id,created_by,name,current_version)
  VALUES(p_company_id,who,trim(p_name),1) RETURNING id INTO target_id;
  next_version:=1;
 ELSE
  IF NOT public.can_manage_expansion_template(p_template_id) THEN RAISE EXCEPTION 'No template permission'; END IF;
  UPDATE public.inspection_templates SET name=trim(p_name),current_version=current_version+1
  WHERE id=p_template_id RETURNING id,current_version INTO target_id,next_version;
 END IF;
 INSERT INTO public.inspection_template_versions(template_id,version,questions,published_by)
 VALUES(target_id,next_version,p_questions,who);
 RETURN target_id;
END $$;
REVOKE ALL ON FUNCTION public.publish_inspection_template(uuid,uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.publish_inspection_template(uuid,uuid,text,jsonb) TO authenticated;

-- Validate submitted inspection responses on the server; a missing mandatory answer
-- cannot be bypassed by submitting JSON directly via the Supabase API.
CREATE OR REPLACE FUNCTION public.validate_submitted_inspection() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE q jsonb; v jsonb; answer text; linked_doc uuid;
BEGIN
 IF NEW.status NOT IN ('submitted','approved') THEN RETURN NEW; END IF;
 IF NEW.completed_by IS NULL OR length(trim(COALESCE(NEW.signature_name,'')))<2 THEN
  RAISE EXCEPTION 'A completed inspection must contain an inspector and typed signature'; END IF;
 FOR q IN SELECT value FROM jsonb_array_elements(NEW.question_snapshot) LOOP
  v:=NEW.responses -> (q->>'id');
  IF COALESCE((q->>'required')::boolean,false) AND
    (v IS NULL OR v='null'::jsonb OR v='""'::jsonb OR v='[]'::jsonb)
  THEN RAISE EXCEPTION 'Required inspection answer missing: %',q->>'text'; END IF;
  IF v IS NULL OR v='null'::jsonb THEN CONTINUE; END IF;
  IF q->>'type' IN ('document','photo') THEN
   answer:=NEW.responses->>(q->>'id');
   IF answer !~* '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'Attach an existing authorized project document'; END IF;
   linked_doc:=answer::uuid;
   IF NOT EXISTS(SELECT 1 FROM public.project_documents d
     WHERE d.id=linked_doc AND d.project_id=NEW.project_id AND d.status='ready'
     AND (q->>'type'='document' OR d.mime_type LIKE 'image/%'))
   THEN RAISE EXCEPTION 'Attachment must be an available document in this project'; END IF;
  END IF;
  IF NEW.responses->>(q->>'id')='Fail' AND length(trim(COALESCE(NEW.responses->>((q->>'id')||'_note'),'')))<2 THEN
   RAISE EXCEPTION 'A failed inspection answer requires a corrective-action note'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS validate_submitted_inspection ON public.inspections;
CREATE TRIGGER validate_submitted_inspection BEFORE INSERT OR UPDATE ON public.inspections
FOR EACH ROW EXECUTE FUNCTION public.validate_submitted_inspection();

NOTIFY pgrst, 'reload schema';
COMMIT;
