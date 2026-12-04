-- v2.29 ERP / external system integrations. Run AFTER v2.19 Projects and v2.28 patches.
-- Backend mutations use a service-role-only API; browser clients cannot query integration tables directly.
create extension if not exists pgcrypto;

create table if not exists public.erp_integrations (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects(id) on delete cascade,
 created_by uuid not null references auth.users(id) on delete cascade,
 name text not null,
 destination_system text not null default 'Other system',
 method text not null check (method in ('push','pull')),
 device_scope text not null check (device_scope in ('one','all')),
 device_id uuid references public.devices(id) on delete cascade,
 fields jsonb not null default '["device_info","pressure","active_alarms"]'::jsonb,
 status text not null default 'active' check (status in ('active','paused','error')),
 frequency text not null default 'manual' check (frequency in ('manual','m15','hourly','daily')),
 destination_url text,
 auth_type text not null default 'none' check (auth_type in ('none','api_key','bearer')),
 auth_header text not null default 'x-api-key',
 -- AES-256-GCM ciphertext. NEVER grant clients SELECT on this column/table.
 encrypted_auth text,
 next_due_at timestamptz,
 locked_until timestamptz,
 retry_count int not null default 0,
 delivery_id uuid,
 last_success_at timestamptz,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint erp_device_scope_check check ((device_scope='one' and device_id is not null) or device_scope='all')
);
create index if not exists erp_integrations_due_idx on public.erp_integrations(next_due_at) where status='active' and method='push';
create index if not exists erp_integrations_project_idx on public.erp_integrations(project_id);

create table if not exists public.erp_api_credentials (
 id uuid primary key default gen_random_uuid(),
 integration_id uuid not null references public.erp_integrations(id) on delete cascade,
 token_hash text not null unique,
 token_prefix text not null,
 label text not null default 'ERP API key',
 expires_at timestamptz,
 revoked_at timestamptz,
 last_used_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists erp_api_credentials_integration_idx on public.erp_api_credentials(integration_id);

create table if not exists public.erp_activity (
 id uuid primary key default gen_random_uuid(),
 integration_id uuid not null references public.erp_integrations(id) on delete cascade,
 action text not null,
 method text,
 delivery_id uuid,
 device_count int,
 http_status int,
 success boolean not null default false,
 detail text,
 next_due_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists erp_activity_recent_idx on public.erp_activity(integration_id,created_at desc);

create table if not exists public.erp_audit (
 id uuid primary key default gen_random_uuid(),
 integration_id uuid references public.erp_integrations(id) on delete set null,
 actor_id uuid references auth.users(id) on delete set null,
 action text not null,
 summary text,
 created_at timestamptz not null default now()
);

-- A persistent rate-limit ledger. Protected from customer reading.
create table if not exists public.erp_api_usage (
 id bigserial primary key,
 credential_id uuid not null references public.erp_api_credentials(id) on delete cascade,
 requested_at timestamptz not null default now(),
 resource text not null,
 http_status int not null default 200
);
create index if not exists erp_api_usage_window_idx on public.erp_api_usage(credential_id,requested_at desc);

alter table public.erp_integrations enable row level security;
alter table public.erp_api_credentials enable row level security;
alter table public.erp_activity enable row level security;
alter table public.erp_audit enable row level security;
alter table public.erp_api_usage enable row level security;
revoke all on public.erp_integrations, public.erp_api_credentials, public.erp_activity, public.erp_audit, public.erp_api_usage from anon, authenticated;
revoke all on sequence public.erp_api_usage_id_seq from anon, authenticated;
grant select,insert,update,delete on public.erp_integrations, public.erp_api_credentials, public.erp_activity, public.erp_audit, public.erp_api_usage to service_role;
grant usage,select on sequence public.erp_api_usage_id_seq to service_role;

-- Atomic job claim avoids concurrent scheduler and manual deliveries.
create or replace function public.erp_claim_due_jobs(max_count int default 8)
returns setof public.erp_integrations
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required'; end if;
  return query
  with due as (
    select id from public.erp_integrations
    where status='active' and method='push' and frequency <> 'manual'
      and next_due_at <= now() and (locked_until is null or locked_until < now())
    order by next_due_at asc
    limit least(greatest(max_count,1),12) for update skip locked
  )
  update public.erp_integrations i
  set locked_until = now() + interval '2 minutes',
      delivery_id = coalesce(i.delivery_id,gen_random_uuid()), updated_at=now()
  from due where i.id=due.id returning i.*;
end; $$;

create or replace function public.erp_claim_one_job(target_id uuid)
returns setof public.erp_integrations
language plpgsql security definer set search_path = public as $$
begin
  if auth.role() <> 'service_role' then raise exception 'Service role required'; end if;
  return query
  with available as (
    select id from public.erp_integrations where id=target_id
    and method='push' and status='active'
    and (locked_until is null or locked_until < now())
    for update skip locked
  )
  update public.erp_integrations i set locked_until=now()+interval '2 minutes',
    delivery_id=coalesce(i.delivery_id,gen_random_uuid()),updated_at=now()
  from available where available.id=i.id returning i.*;
end; $$;
revoke all on function public.erp_claim_due_jobs(int) from public, anon, authenticated;
revoke all on function public.erp_claim_one_job(uuid) from public, anon, authenticated;
grant execute on function public.erp_claim_due_jobs(int) to service_role;
grant execute on function public.erp_claim_one_job(uuid) to service_role;

-- If a single-device scope is removed from its project, immediately pause the integration.
create or replace function public.erp_assignment_removed()
returns trigger language plpgsql security definer set search_path=public as $$
declare should_pause boolean := false;
begin
  if tg_op = 'DELETE' then
    should_pause := true;
  else
    should_pause := new.removed_at is not null and old.removed_at is null;
  end if;
  if should_pause then
    with changed as (
      update public.erp_integrations i
      set status='paused', next_due_at=null, locked_until=null,
        last_error='The selected device was removed from this project. Select another device to resume.', updated_at=now()
      where i.project_id=old.project_id and i.device_scope='one' and i.device_id=old.device_id
        and not exists(select 1 from public.project_asset_assignments a
          where a.project_id=old.project_id and a.device_id=old.device_id
            and a.id <> old.id and a.removed_at is null)
      returning i.id, i.method
    )
    insert into public.erp_activity(integration_id,action,method,success,detail)
    select id,'auto_pause_device_removed',method,true,
      'Integration paused because its selected device was removed from the project.' from changed;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end; $$;
drop trigger if exists erp_assignment_remove_trigger on public.project_asset_assignments;
create trigger erp_assignment_remove_trigger after update of removed_at or delete on public.project_asset_assignments
for each row execute function public.erp_assignment_removed();
notify pgrst, 'reload schema';

-- Atomic per-credential quota, including concurrent requests.
create or replace function public.erp_consume_api_quota(target_credential uuid,target_resource text)
returns bigint language plpgsql security definer set search_path=public as $$
declare usage_id bigint;
begin
 if auth.role() <> 'service_role' then raise exception 'Service role required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_credential::text,1987));
 if (select count(*) from public.erp_api_usage where credential_id=target_credential
      and requested_at>now()-interval '1 minute') >=60 then return null; end if;
 insert into public.erp_api_usage(credential_id,resource) values(target_credential,left(target_resource,40)) returning id into usage_id;
 return usage_id;
end; $$;
revoke all on function public.erp_consume_api_quota(uuid,text) from public, anon, authenticated;
grant execute on function public.erp_consume_api_quota(uuid,text) to service_role;

notify pgrst, 'reload schema';
