-- Abatement Link v2.31: physical PPM4/RPM login and secure verification
-- Apply AFTER v2.30-device-auth.sql. Idempotent on reruns.
-- Device login is authorized by Supabase Auth in the Netlify function; the
-- database function below is service-role-only and never receives a password.

create extension if not exists pgcrypto;

create table if not exists public.device_login_rate_limits (
  bucket_hash text primary key check (bucket_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0)
);
create index if not exists idx_device_login_rate_window on public.device_login_rate_limits(window_started_at);
alter table public.device_login_rate_limits enable row level security;
revoke all on public.device_login_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.device_login_rate_limits to service_role;

-- Count attempts BEFORE checking a password, atomically across Netlify instances.
create or replace function public.consume_device_login_attempt(
  p_bucket_hash text, p_limit integer default 8, p_window_seconds integer default 900
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_attempts integer;
begin
  if p_bucket_hash !~ '^[0-9a-f]{64}$' or p_limit < 1 or p_limit > 1000
     or p_window_seconds < 60 or p_window_seconds > 86400 then return false; end if;
  insert into public.device_login_rate_limits(bucket_hash, window_started_at, attempts)
  values (p_bucket_hash, now(), 1)
  on conflict(bucket_hash) do update set
    window_started_at = case
      when device_login_rate_limits.window_started_at <= now() - (p_window_seconds * interval '1 second')
      then now() else device_login_rate_limits.window_started_at end,
    attempts = case
      when device_login_rate_limits.window_started_at <= now() - (p_window_seconds * interval '1 second')
      then 1 else device_login_rate_limits.attempts + 1 end
  returning attempts into v_attempts;
  return v_attempts <= p_limit;
end;
$$;
revoke all on function public.consume_device_login_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_device_login_attempt(text, integer, integer) to service_role;

create table if not exists public.device_verification_events (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  method text not null check (method in ('physical_login','physical_login_pending_takeover')),
  created_at timestamptz not null default now()
);
create index if not exists idx_device_verification_events_device on public.device_verification_events(device_id, created_at desc);
alter table public.device_verification_events enable row level security;
revoke all on public.device_verification_events from public, anon, authenticated;
grant select, insert on public.device_verification_events to service_role;

-- Deny forged browser-side verification. Only service-role ingestion/login
-- or trusted SQL administrator operations may change proof/security fields.
create or replace function public.enforce_server_device_verification()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres','supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.verified_at is not null or new.pending_takeover = true or new.takeover_finalized_at is not null then
      raise exception 'Device verification must happen on the physical monitor';
    end if;
  elsif new.verified_at is distinct from old.verified_at
      or new.pending_takeover is distinct from old.pending_takeover
      or new.takeover_finalized_at is distinct from old.takeover_finalized_at
      or new.serial_number is distinct from old.serial_number
      or new.owner_id is distinct from old.owner_id
      or new.validation_code is distinct from old.validation_code
      or new.last_seen_at is distinct from old.last_seen_at
      or new.latest_metrics is distinct from old.latest_metrics then
    raise exception 'Device identity and verification fields are server-managed';
  end if;
  return new;
end;
$$;
drop trigger if exists enforce_server_device_verification on public.devices;
create trigger enforce_server_device_verification
before insert or update on public.devices
for each row execute function public.enforce_server_device_verification();

-- Signed-in account may verify its own registered device. A different user
-- may verify a device assigned to a company of which they are an accepted member.
-- No one can verify a claim that would displace a verified registration outside
-- their organization. The entire activation/rotation is one SQL transaction.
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
  where d.serial_number = trim(p_serial) and (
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
  where d.serial_number = trim(p_serial) and d.id <> v_device.id
    and d.verified_at is not null and (not d.pending_takeover or d.takeover_finalized_at is not null);
  if v_conflict_count > 0 then
    -- A legitimate current registration can be reauthenticated, but if there
    -- are multiple verified registrations the conflict must be resolved.
    if v_device.verified_at is not null and not v_device.pending_takeover then
      return jsonb_build_object('status','conflict');
    end if;

    select count(*) into v_foreign_count from public.devices d
    where d.serial_number = trim(p_serial) and d.id <> v_device.id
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
    -- explicitly chooses keep/delete history in the web app.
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
    where d.serial_number = trim(p_serial) and d.id <> v_device.id and d.owner_id <> p_user_id;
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
revoke all on function public.complete_physical_device_login(uuid,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.complete_physical_device_login(uuid,text,text,text,timestamptz) to service_role;

notify pgrst, 'reload schema';
