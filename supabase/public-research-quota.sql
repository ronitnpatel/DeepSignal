begin;

create schema if not exists research_quota;
revoke all on schema research_quota from public, anon, authenticated;

create table if not exists research_quota.daily_budget (
  singleton boolean primary key default true check (singleton),
  credential_hash bytea not null check (octet_length(credential_hash) = 32),
  budget_day date not null default (now() at time zone 'UTC')::date,
  used integer not null default 0 check (used between 0 and 20)
);

-- Only the server that holds the dedicated capability can consume a slot.
create or replace function research_quota.take_slot(credential text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'UTC')::date;
begin
  if credential is null or octet_length(credential) <> 64 or credential !~ '^[a-f0-9]{64}$' then
    raise insufficient_privilege using message = 'Invalid research quota credential';
  end if;

  if not exists (
    select 1 from research_quota.daily_budget
    where singleton and credential_hash = sha256(convert_to(credential, 'UTF8'))
  ) then
    raise insufficient_privilege using message = 'Invalid research quota credential';
  end if;

  update research_quota.daily_budget
  set used = case when budget_day = today then used + 1 else 1 end,
      budget_day = today
  where singleton and credential_hash = sha256(convert_to(credential, 'UTF8'))
    and (budget_day <> today or used < 20);
  return found;
end;
$$;

revoke all on function research_quota.take_slot(text) from public, anon, authenticated;
grant execute on function research_quota.take_slot(text) to anon;

-- This invoker wrapper resolves the private function when created.
create or replace function public.take_public_research_slot(credential text)
returns boolean
language sql
set search_path = ''
begin atomic
  select research_quota.take_slot(credential);
end;

revoke all on function public.take_public_research_slot(text) from public, anon, authenticated;
grant execute on function public.take_public_research_slot(text) to anon;

notify pgrst, 'reload schema';
commit;
