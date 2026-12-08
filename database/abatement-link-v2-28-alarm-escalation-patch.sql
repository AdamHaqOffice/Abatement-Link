-- Abatement Link v2.28 alarm escalation + map/device cross-link patch
-- Adds 5-level escalation policies, contacts, acknowledgements, snooze, and map/device membership support.

create extension if not exists pgcrypto;

alter table public.alarm_events
  add column if not exists acknowledged_at timestamptz,
  add column if not exists acknowledged_by uuid references auth.users(id) on delete set null,
  add column if not exists acknowledgement_note text,
  add column if not exists snoozed_until timestamptz,
  add column if not exists escalation_policy_id uuid,
  add column if not exists current_escalation_level int not null default 0,
  add column if not exists last_escalated_at timestamptz,
  add column if not exists next_escalation_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.notification_logs
  add column if not exists escalation_level int,
  add column if not exists escalation_event_type text;

create table if not exists public.alarm_escalation_policies (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Default 5-level escalation',
  company_id uuid references public.companies(id) on delete cascade,
  device_id uuid references public.devices(id) on delete cascade,
  enabled boolean not null default true,
  require_ack_note boolean not null default false,
  pause_on_ack boolean not null default true,
  repeat_minutes int not null default 30,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.alarm_escalation_levels (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.alarm_escalation_policies(id) on delete cascade,
  level_number int not null check (level_number between 1 and 5),
  label text not null,
  delay_minutes int not null default 0,
  channels jsonb not null default '{"push":true,"email":false,"sms":false}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(policy_id, level_number)
);

create table if not exists public.alarm_escalation_contacts (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.alarm_escalation_policies(id) on delete cascade,
  level_number int not null check (level_number between 1 and 5),
  user_id uuid references auth.users(id) on delete set null,
  name text,
  email text,
  phone text,
  channels jsonb not null default '{"push":false,"email":true,"sms":false}'::jsonb,
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.alarm_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  alarm_id uuid not null references public.alarm_events(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  action_type text not null check (action_type in ('acknowledge','snooze','note','resolve')),
  note text,
  snooze_until timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_alarm_events_next_escalation on public.alarm_events(next_escalation_at) where resolved_at is null;
create index if not exists idx_alarm_events_ack on public.alarm_events(acknowledged_at);
create index if not exists idx_alarm_escalation_policies_device on public.alarm_escalation_policies(device_id);
create index if not exists idx_alarm_escalation_policies_company on public.alarm_escalation_policies(company_id);
create index if not exists idx_alarm_escalation_levels_policy on public.alarm_escalation_levels(policy_id, level_number);
create index if not exists idx_alarm_escalation_contacts_policy on public.alarm_escalation_contacts(policy_id, level_number);
create index if not exists idx_alarm_ack_alarm on public.alarm_acknowledgements(alarm_id, created_at desc);

-- Useful helper for policies that need to check an alarm through its device.
create or replace function public.user_can_access_alarm(target_alarm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.alarm_events a
    where a.id = target_alarm_id
      and public.user_can_access_device(a.device_id)
  );
$$;

create or replace function public.user_can_manage_escalation_policy(target_policy_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.alarm_escalation_policies p
    where p.id = target_policy_id
      and (
        p.created_by = auth.uid()
        or (p.device_id is not null and exists (select 1 from public.devices d where d.id = p.device_id and d.owner_id = auth.uid()))
        or (p.company_id is not null and public.user_can_manage_company(p.company_id))
      )
  );
$$;

create or replace function public.user_can_access_escalation_policy(target_policy_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.alarm_escalation_policies p
    where p.id = target_policy_id
      and (
        p.created_by = auth.uid()
        or (p.device_id is not null and public.user_can_access_device(p.device_id))
        or (p.company_id is not null and public.is_company_member(p.company_id))
      )
  );
$$;

alter table public.alarm_escalation_policies enable row level security;
alter table public.alarm_escalation_levels enable row level security;
alter table public.alarm_escalation_contacts enable row level security;
alter table public.alarm_acknowledgements enable row level security;

-- Alarm action update permissions. Users who can see the device can acknowledge/snooze.
drop policy if exists alarms_update_ack_accessible on public.alarm_events;
create policy alarms_update_ack_accessible
on public.alarm_events
for update
to authenticated
using (public.user_can_access_device(device_id))
with check (public.user_can_access_device(device_id));

-- Keep these broad enough for the working MVP and tighten later if needed.
drop policy if exists escalation_policies_select_accessible on public.alarm_escalation_policies;
create policy escalation_policies_select_accessible on public.alarm_escalation_policies for select to authenticated using (public.user_can_access_escalation_policy(id) or created_by = auth.uid() or (device_id is null and company_id is null));
drop policy if exists escalation_policies_insert_own on public.alarm_escalation_policies;
create policy escalation_policies_insert_own on public.alarm_escalation_policies for insert to authenticated with check (created_by = auth.uid());
drop policy if exists escalation_policies_update_manage on public.alarm_escalation_policies;
create policy escalation_policies_update_manage on public.alarm_escalation_policies for update to authenticated using (public.user_can_manage_escalation_policy(id) or created_by = auth.uid()) with check (public.user_can_manage_escalation_policy(id) or created_by = auth.uid());
drop policy if exists escalation_policies_delete_manage on public.alarm_escalation_policies;
create policy escalation_policies_delete_manage on public.alarm_escalation_policies for delete to authenticated using (public.user_can_manage_escalation_policy(id) or created_by = auth.uid());

drop policy if exists escalation_levels_select_accessible on public.alarm_escalation_levels;
create policy escalation_levels_select_accessible on public.alarm_escalation_levels for select to authenticated using (public.user_can_access_escalation_policy(policy_id));
drop policy if exists escalation_levels_insert_manage on public.alarm_escalation_levels;
create policy escalation_levels_insert_manage on public.alarm_escalation_levels for insert to authenticated with check (public.user_can_manage_escalation_policy(policy_id));
drop policy if exists escalation_levels_update_manage on public.alarm_escalation_levels;
create policy escalation_levels_update_manage on public.alarm_escalation_levels for update to authenticated using (public.user_can_manage_escalation_policy(policy_id)) with check (public.user_can_manage_escalation_policy(policy_id));
drop policy if exists escalation_levels_delete_manage on public.alarm_escalation_levels;
create policy escalation_levels_delete_manage on public.alarm_escalation_levels for delete to authenticated using (public.user_can_manage_escalation_policy(policy_id));

drop policy if exists escalation_contacts_select_accessible on public.alarm_escalation_contacts;
create policy escalation_contacts_select_accessible on public.alarm_escalation_contacts for select to authenticated using (public.user_can_access_escalation_policy(policy_id));
drop policy if exists escalation_contacts_insert_manage on public.alarm_escalation_contacts;
create policy escalation_contacts_insert_manage on public.alarm_escalation_contacts for insert to authenticated with check (public.user_can_manage_escalation_policy(policy_id));
drop policy if exists escalation_contacts_update_manage on public.alarm_escalation_contacts;
create policy escalation_contacts_update_manage on public.alarm_escalation_contacts for update to authenticated using (public.user_can_manage_escalation_policy(policy_id)) with check (public.user_can_manage_escalation_policy(policy_id));
drop policy if exists escalation_contacts_delete_manage on public.alarm_escalation_contacts;
create policy escalation_contacts_delete_manage on public.alarm_escalation_contacts for delete to authenticated using (public.user_can_manage_escalation_policy(policy_id));

drop policy if exists alarm_ack_select_accessible on public.alarm_acknowledgements;
create policy alarm_ack_select_accessible on public.alarm_acknowledgements for select to authenticated using (public.user_can_access_alarm(alarm_id));
drop policy if exists alarm_ack_insert_accessible on public.alarm_acknowledgements;
create policy alarm_ack_insert_accessible on public.alarm_acknowledgements for insert to authenticated with check (public.user_can_access_alarm(alarm_id) and user_id = auth.uid());

-- Create a default policy for every user who owns devices and does not already have one.
with owners as (
  select distinct owner_id as user_id
  from public.devices
  where owner_id is not null
), inserted as (
  insert into public.alarm_escalation_policies (name, enabled, require_ack_note, pause_on_ack, repeat_minutes, created_by)
  select 'Default 5-level escalation', true, false, true, 30, o.user_id
  from owners o
  where not exists (
    select 1 from public.alarm_escalation_policies p
    where p.created_by = o.user_id
      and p.device_id is null
      and p.company_id is null
  )
  returning id
)
insert into public.alarm_escalation_levels (policy_id, level_number, label, delay_minutes, channels)
select p.id, v.level_number, v.label, v.delay_minutes, v.channels::jsonb
from public.alarm_escalation_policies p
cross join (values
  (1, 'Device owner / job tech', 0, '{"push":true,"email":false,"sms":false}'),
  (2, 'Company admins', 5, '{"push":true,"email":false,"sms":false}'),
  (3, 'Project / site lead', 15, '{"push":true,"email":true,"sms":false}'),
  (4, 'Safety / infection control', 30, '{"push":true,"email":true,"sms":false}'),
  (5, 'Emergency contact', 60, '{"push":true,"email":true,"sms":true}')
) as v(level_number, label, delay_minutes, channels)
on conflict (policy_id, level_number) do nothing;

notify pgrst, 'reload schema';
