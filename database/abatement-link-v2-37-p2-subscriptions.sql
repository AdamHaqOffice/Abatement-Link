-- Abatement Link v2.37 P2 (LOCAL ONLY)
-- Apply ONLY AFTER database/abatement-link-v2-37-p1-safety.sql on staging.
-- Adds explicit per-user subscriptions to project alarms without granting broad
-- device/reading access. Does not modify existing notification rules.
BEGIN;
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
COMMIT;
