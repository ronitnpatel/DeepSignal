begin;

create schema if not exists cross_market;
revoke all on schema cross_market from public, anon, authenticated;

create table if not exists cross_market.snapshots (
  bucket bigint primary key,
  observed_at timestamptz not null,
  payload jsonb not null
);
alter table cross_market.snapshots enable row level security;
revoke all on table cross_market.snapshots from public, anon, authenticated;

create or replace function cross_market.authorize(credential text)
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if credential is null or octet_length(credential) <> 64 or credential !~ '^[a-f0-9]{64}$' or not exists (
    select 1 from research_quota.daily_budget
    where singleton and credential_hash = sha256(convert_to(credential, 'UTF8'))
  ) then
    raise insufficient_privilege using message = 'Invalid Cross-Market credential';
  end if;
end;
$$;

create or replace function cross_market.capture(credential text, board jsonb)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  observed timestamptz;
  slot bigint;
begin
  perform cross_market.authorize(credential);
  if board is null or pg_column_size(board) > 200000
     or jsonb_typeof(board->'rows') is distinct from 'array'
     or jsonb_typeof(board->'warnings') is distinct from 'object'
     or jsonb_typeof(board->'asOf') is distinct from 'string' then
    raise invalid_parameter_value using message = 'Invalid Cross-Market snapshot';
  end if;

  observed := (board->>'asOf')::timestamptz;
  if observed < now() - interval '5 minutes' or observed > now() + interval '1 minute' then
    raise invalid_parameter_value using message = 'Cross-Market snapshot outside capture window';
  end if;
  slot := floor(extract(epoch from observed) / 900)::bigint;
  insert into cross_market.snapshots as saved (bucket, observed_at, payload)
  values (slot, observed, board)
  on conflict (bucket) do update set observed_at = excluded.observed_at, payload = excluded.payload
  where saved.payload->'warnings' <> '{}'::jsonb and excluded.payload->'warnings' = '{}'::jsonb;
  delete from cross_market.snapshots where bucket < floor(extract(epoch from now() - interval '14 days') / 900);
  return true;
end;
$$;

create or replace function cross_market.latest(credential text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform cross_market.authorize(credential);
  return (select payload from cross_market.snapshots order by bucket desc limit 1);
end;
$$;

create or replace function cross_market.history(credential text, market_id text, as_of timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  start_at timestamptz := as_of - interval '24 hours 30 minutes';
  result jsonb;
begin
  perform cross_market.authorize(credential);
  if market_id is null or market_id !~ '^(NFL|NBA):[A-Z0-9-]{1,55}$' or as_of is null then
    raise invalid_parameter_value using message = 'Invalid Cross-Market history request';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('observedAt', s.observed_at, 'market', m.market)
    order by s.bucket desc), '[]'::jsonb)
  into result
  from cross_market.snapshots s
  cross join lateral jsonb_array_elements(s.payload->'rows') as m(market)
  where s.bucket between floor(extract(epoch from start_at) / 900) and floor(extract(epoch from as_of) / 900)
    and s.observed_at >= start_at and s.observed_at < as_of and m.market->>'id' = market_id;
  return result;
end;
$$;

revoke all on function cross_market.authorize(text), cross_market.capture(text, jsonb),
  cross_market.latest(text), cross_market.history(text, text, timestamptz) from public, anon, authenticated;
grant execute on function cross_market.capture(text, jsonb), cross_market.latest(text),
  cross_market.history(text, text, timestamptz) to anon;

create or replace function public.cross_market_capture(credential text, board jsonb)
returns boolean language sql set search_path = ''
begin atomic
  select cross_market.capture(credential, board);
end;
create or replace function public.cross_market_latest(credential text)
returns jsonb language sql stable set search_path = ''
begin atomic
  select cross_market.latest(credential);
end;
create or replace function public.cross_market_history(credential text, market_id text, as_of timestamptz)
returns jsonb language sql stable set search_path = ''
begin atomic
  select cross_market.history(credential, market_id, as_of);
end;

revoke all on function public.cross_market_capture(text, jsonb), public.cross_market_latest(text),
  public.cross_market_history(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.cross_market_capture(text, jsonb), public.cross_market_latest(text),
  public.cross_market_history(text, text, timestamptz) to anon;

notify pgrst, 'reload schema';
commit;
