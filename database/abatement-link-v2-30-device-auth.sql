-- v2.30: Per-device ingest credentials. Apply only after the existing devices schema.
-- No raw credential is stored. This table cannot be queried from a public browser session.
create extension if not exists pgcrypto;

create table if not exists public.device_ingest_keys (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  rate_window_started_at timestamptz,
  rate_window_count int not null default 0,
  constraint device_ingest_keys_rate_count_nonnegative check (rate_window_count >= 0)
);
create index if not exists idx_device_ingest_keys_device on public.device_ingest_keys(device_id);
create index if not exists idx_device_ingest_keys_active on public.device_ingest_keys(device_id, expires_at) where revoked_at is null;

create table if not exists public.device_ingest_key_audit (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  key_id uuid references public.device_ingest_keys(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('created', 'revoked')),
  created_at timestamptz not null default now()
);
create index if not exists idx_device_ingest_key_audit_device on public.device_ingest_key_audit(device_id, created_at desc);

alter table public.device_ingest_keys enable row level security;
alter table public.device_ingest_key_audit enable row level security;
revoke all on public.device_ingest_keys from public, anon, authenticated;
revoke all on public.device_ingest_key_audit from public, anon, authenticated;
grant select, insert, update, delete on public.device_ingest_keys to service_role;
grant select, insert, update, delete on public.device_ingest_key_audit to service_role;

-- Atomic per-credential ingest limit. Only service_role may call it.
create or replace function public.consume_device_ingest_key(p_key_id uuid, p_limit integer default 90)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  consumed uuid;
begin
  if p_limit < 1 or p_limit > 1000 then return false; end if;
  update public.device_ingest_keys k
  set rate_window_started_at = case
        when k.rate_window_started_at is null or k.rate_window_started_at <= now() - interval '1 minute'
        then now() else k.rate_window_started_at end,
      rate_window_count = case
        when k.rate_window_started_at is null or k.rate_window_started_at <= now() - interval '1 minute'
        then 1 else k.rate_window_count + 1 end,
      last_used_at = now()
  where k.id = p_key_id
    and k.revoked_at is null
    and k.expires_at > now()
    and (
      k.rate_window_started_at is null
      or k.rate_window_started_at <= now() - interval '1 minute'
      or k.rate_window_count < p_limit
    )
  returning k.id into consumed;
  return consumed is not null;
end;
$$;
revoke all on function public.consume_device_ingest_key(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_device_ingest_key(uuid, integer) to service_role;

notify pgrst, 'reload schema';
