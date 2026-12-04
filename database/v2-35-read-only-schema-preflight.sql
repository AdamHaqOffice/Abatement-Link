-- Abatement Link — READ ONLY preflight for an existing Supabase database.
-- Run before applying the cumulative migrations. It changes nothing.
WITH required(name,minimum_version) AS (
 VALUES
 ('public.projects','v2.19'),
 ('public.device_readings','initial'),
 ('public.project_asset_assignments','v2.19'),
 ('public.floorplans','v2.21'),
 ('public.floorplan_assets','v2.21'),
 ('public.alarm_escalation_policies','v2.28'),
 ('public.erp_integrations','v2.29'),
 ('public.device_ingest_keys','v2.30'),
 ('public.project_compliance_settings','v2.32'),
 ('public.inspections','v2.32'),
 ('public.monitoring_report_runs','v2.32'),
 ('public.project_documents','v2.33'),
 ('public.project_excursion_states','v2.34')
)
SELECT name AS relation, minimum_version,
 CASE WHEN to_regclass(name) IS NOT NULL THEN 'EXISTS' ELSE 'NOT FOUND / patch not applied' END AS status
FROM required ORDER BY minimum_version,name;

-- Check for dangerously broad legacy map policies that v2.35 removes.
SELECT tablename,policyname,cmd,qual,with_check
FROM pg_policies WHERE schemaname='public' AND tablename IN ('floorplans','floorplan_assets')
ORDER BY tablename,policyname;

-- Look for invalid existing map scopes before v2.35 makes them private.
SELECT f.id,f.name,f.company_id,f.project_id,f.area_id,
 CASE WHEN p.id IS NOT NULL AND f.company_id IS NOT NULL AND p.company_id IS DISTINCT FROM f.company_id
   THEN 'PROJECT COMPANY MISMATCH' ELSE 'OK' END AS project_scope,
 CASE WHEN a.id IS NOT NULL AND f.company_id IS NOT NULL AND a.company_id IS DISTINCT FROM f.company_id
   THEN 'AREA COMPANY MISMATCH' ELSE 'OK' END AS area_scope
FROM public.floorplans f
LEFT JOIN public.projects p ON p.id=f.project_id
LEFT JOIN public.areas a ON a.id=f.area_id
ORDER BY f.created_at DESC LIMIT 100;
