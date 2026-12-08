-- Abatement Link v2.34 — optional automatic incidents for sustained environmental excursions.
-- Apply only after v2.33. Default OFF; preserves device ALARM and INTERVAL semantics.
-- REVIEW BUILD: not executed in production.
BEGIN;
ALTER TABLE public.project_compliance_settings
 ADD COLUMN IF NOT EXISTS auto_incident_on_excursion boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS min_excursion_readings integer NOT NULL DEFAULT 2
  CHECK(min_excursion_readings BETWEEN 1 AND 60);
ALTER TABLE public.project_incidents
 ADD COLUMN IF NOT EXISTS condition_cleared_at timestamptz;

-- One row per project/device/measurement point; no duplicate incident from every reading.
CREATE TABLE IF NOT EXISTS public.project_excursion_states (
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 device_id uuid NOT NULL REFERENCES public.devices(id) ON DELETE CASCADE,
 metric text NOT NULL,room_no integer NOT NULL DEFAULT 1,sensor_no integer NOT NULL DEFAULT 1,
 status text NOT NULL DEFAULT 'normal' CHECK(status IN ('normal','outside')),
 consecutive_outside integer NOT NULL DEFAULT 0,
 first_outside_at timestamptz,last_observed_at timestamptz,
 last_value numeric,active_incident_id uuid REFERENCES public.project_incidents(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,device_id,metric,room_no,sensor_no)
);
CREATE INDEX IF NOT EXISTS project_excursion_states_incident_idx ON public.project_excursion_states(active_incident_id);
ALTER TABLE public.project_excursion_states ENABLE ROW LEVEL SECURITY;
CREATE POLICY project_excursion_states_read ON public.project_excursion_states FOR SELECT TO authenticated USING(public.can_access_project(project_id));
GRANT SELECT ON public.project_excursion_states TO authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.project_excursion_states FROM authenticated,anon;

CREATE OR REPLACE FUNCTION public.track_project_excursion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rec record; rule record; st record; flagged boolean; threshold integer; incident uuid;
 first_seen timestamptz; count_outside integer; gap_seconds numeric;
BEGIN
 -- Old readings may be uploaded after reconnection: retain them for reports, never
 -- create today's incident from historical backlog or a device with an invalid clock.
 IF NEW.value IS NULL OR NEW.device_ts IS NULL OR NEW.device_ts < now()-interval '15 minutes'
 OR NEW.device_ts > now()+interval '5 minutes' THEN RETURN NEW; END IF;
 FOR rec IN
  SELECT p.id AS project_id,co.expected_interval_seconds,co.gap_tolerance_factor,co.min_excursion_readings
  FROM public.project_asset_assignments a
  JOIN public.projects p ON p.id=a.project_id
  JOIN public.project_compliance_settings co ON co.project_id=p.id
  JOIN public.devices d ON d.id=NEW.device_id
  WHERE a.device_id=NEW.device_id AND a.assigned_at<=NEW.device_ts
   AND (a.removed_at IS NULL OR a.removed_at>NEW.device_ts)
   AND p.status='active' AND co.enabled AND co.auto_incident_on_excursion
   AND ((p.company_id IS NULL AND p.owner_id=d.owner_id)
    OR (p.company_id IS NOT NULL AND EXISTS(
     SELECT 1 FROM public.company_devices cd WHERE cd.company_id=p.company_id AND cd.device_id=d.id)))
  GROUP BY p.id,co.expected_interval_seconds,co.gap_tolerance_factor,co.min_excursion_readings
 LOOP
  SELECT lower_limit,upper_limit INTO rule FROM public.project_requirements
   WHERE project_id=rec.project_id AND requirement_type=NEW.metric AND effective_at<=NEW.device_ts
   ORDER BY effective_at DESC LIMIT 1;
  IF NOT FOUND OR (rule.lower_limit IS NULL AND rule.upper_limit IS NULL) THEN CONTINUE; END IF;
  flagged:=(rule.lower_limit IS NOT NULL AND NEW.value<rule.lower_limit)
       OR (rule.upper_limit IS NOT NULL AND NEW.value>rule.upper_limit);
  INSERT INTO public.project_excursion_states(project_id,device_id,metric,room_no,sensor_no)
   VALUES(rec.project_id,NEW.device_id,NEW.metric,COALESCE(NEW.room_no,1),COALESCE(NEW.sensor_no,1))
   ON CONFLICT DO NOTHING;
  SELECT * INTO st FROM public.project_excursion_states
   WHERE project_id=rec.project_id AND device_id=NEW.device_id AND metric=NEW.metric
    AND room_no=COALESCE(NEW.room_no,1) AND sensor_no=COALESCE(NEW.sensor_no,1)
   FOR UPDATE;
  IF st.last_observed_at IS NOT NULL AND NEW.device_ts<=st.last_observed_at THEN CONTINUE; END IF;
  IF flagged THEN
   gap_seconds:=CASE WHEN st.last_observed_at IS NULL THEN NULL
     ELSE EXTRACT(EPOCH FROM NEW.device_ts-st.last_observed_at) END;
   first_seen:=CASE WHEN st.status='outside'
     AND gap_seconds<=rec.expected_interval_seconds*rec.gap_tolerance_factor
     THEN st.first_outside_at ELSE NEW.device_ts END;
   count_outside:=CASE WHEN st.status='outside'
     AND gap_seconds<=rec.expected_interval_seconds*rec.gap_tolerance_factor
     THEN st.consecutive_outside+1 ELSE 1 END;
   threshold:=rec.min_excursion_readings;
   incident:=st.active_incident_id;
   IF count_outside>=threshold AND incident IS NULL THEN
    INSERT INTO public.project_incidents(project_id,device_id,category,severity,title,description,detected_at,status)
     VALUES(rec.project_id,NEW.device_id,'environmental_excursion','medium',
      initcap(NEW.metric)||' outside configured limits',
      format('Observed %s at R%sS%s. Project limits: %s to %s. This is an observed excursion, not necessarily a hardware alarm.',
       NEW.value,COALESCE(NEW.room_no,1),COALESCE(NEW.sensor_no,1),rule.lower_limit,rule.upper_limit),first_seen,'open')
     RETURNING id INTO incident;
    INSERT INTO public.project_activity_audit(project_id,action,entity_type,entity_id,detail)
     VALUES(rec.project_id,'excursion_incident_opened','project_incident',incident,
      jsonb_build_object('device_id',NEW.device_id,'reading_id',NEW.id,'point',NEW.metric));
   END IF;
   UPDATE public.project_excursion_states SET status='outside',consecutive_outside=count_outside,
    first_outside_at=first_seen,last_observed_at=NEW.device_ts,last_value=NEW.value,
    active_incident_id=incident,updated_at=now()
   WHERE project_id=rec.project_id AND device_id=NEW.device_id AND metric=NEW.metric
    AND room_no=COALESCE(NEW.room_no,1) AND sensor_no=COALESCE(NEW.sensor_no,1);
  ELSE
   IF st.status='outside' AND st.active_incident_id IS NOT NULL THEN
    UPDATE public.project_incidents SET condition_cleared_at=NEW.device_ts
     WHERE id=st.active_incident_id AND condition_cleared_at IS NULL;
   END IF;
   UPDATE public.project_excursion_states SET status='normal',consecutive_outside=0,
    first_outside_at=NULL,last_observed_at=NEW.device_ts,last_value=NEW.value,
    active_incident_id=NULL,updated_at=now()
   WHERE project_id=rec.project_id AND device_id=NEW.device_id AND metric=NEW.metric
    AND room_no=COALESCE(NEW.room_no,1) AND sensor_no=COALESCE(NEW.sensor_no,1);
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS track_project_excursion ON public.device_readings;
CREATE TRIGGER track_project_excursion AFTER INSERT ON public.device_readings
FOR EACH ROW EXECUTE FUNCTION public.track_project_excursion();

NOTIFY pgrst,'reload schema';
COMMIT;
