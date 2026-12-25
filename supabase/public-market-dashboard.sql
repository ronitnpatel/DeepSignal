-- The public API serves one precomputed row of Polymarket fields.
create table if not exists public.market_dashboard (
  singleton boolean primary key default true check (singleton),
  dashboard jsonb not null
);

alter table public.market_dashboard enable row level security;
revoke all on public.market_dashboard from public, anon, authenticated;
grant select on public.market_dashboard to anon, authenticated;
drop policy if exists read_public_market_dashboard on public.market_dashboard;
create policy read_public_market_dashboard on public.market_dashboard
  for select to anon, authenticated using (singleton);

create index if not exists market_snapshots_hosted_capture_time
  on public.market_snapshots (observed_at)
  where payload->>'ingestionSource' = 'supabase-hosted';

create or replace function deepsignal_ingestion.refresh_market_dashboard()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  captured_at timestamptz;
  comparison_hours integer;
  visible_count integer;
begin
  select max(observed_at) into captured_at from public.market_snapshots
  where payload->>'ingestionSource' = 'supabase-hosted';
  if captured_at is null then return 0; end if;

  -- Compare like-for-like using one horizon for the whole board.
  comparison_hours := case when exists (
    select 1 from public.market_snapshots
    where payload->>'ingestionSource' = 'supabase-hosted'
      and observed_at between captured_at - interval '24 hours 20 minutes'
                          and captured_at - interval '23 hours 40 minutes'
  ) then 24 else 1 end;

  with current_markets as materialized (
    select s.market_id, m.provider_market_id, m.question, s.payload->>'category' as category, m.closes_at,
      s.payload->>'slug' as slug, s.probability, s.volume_24h
    from public.market_snapshots s join public.markets m on m.id = s.market_id
    where s.observed_at = captured_at and s.payload->>'ingestionSource' = 'supabase-hosted'
      and s.provider = 'Polymarket' and s.probability is not null
      and (m.closes_at is null or m.closes_at > clock_timestamp())
      and not exists (
        select 1 from public.market_outcomes o where o.market_id = m.id and o.resolved_at is not null
      )
    order by s.volume_24h desc nulls last, m.provider_market_id
    limit 85
  ), matched as (
    select m.*, b.observed_at as comparison_at, round((m.probability - b.probability)::numeric, 6) as change
    from current_markets m
    left join lateral (
      select s.observed_at, s.probability from public.market_snapshots s
      where s.market_id = m.market_id
        and s.payload->>'ingestionSource' = 'supabase-hosted' and s.probability is not null
        and s.observed_at between captured_at - make_interval(hours => comparison_hours, mins => 20)
                              and captured_at - make_interval(hours => comparison_hours, mins => -20)
      order by abs(extract(epoch from (s.observed_at - (captured_at - make_interval(hours => comparison_hours))))),
        s.observed_at
      limit 1
    ) b on true
  ), featured as (
    select market_id, provider_market_id from matched
    order by (case when comparison_hours = 24 then abs(change) end) desc nulls last,
      volume_24h desc nulls last, provider_market_id
    limit 1
  )
  insert into public.market_dashboard as published(singleton, dashboard)
  select true, jsonb_build_object(
    'capturedAt', captured_at, 'comparisonHours', comparison_hours,
    'markets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', provider_market_id, 'slug', slug, 'question', question, 'category', category, 'closes', closes_at,
        'probability', probability, 'volume24h', volume_24h, 'change', change, 'comparisonAt', comparison_at
      ) order by volume_24h desc nulls last, provider_market_id) from matched
    ), '[]'::jsonb),
    'featuredId', (select provider_market_id from featured),
    'featuredHistory', coalesce((
      select jsonb_agg(jsonb_build_object('timestamp', s.observed_at, 'value', s.probability) order by s.observed_at)
      from public.market_snapshots s join featured f on f.market_id = s.market_id
      where s.observed_at between captured_at - interval '24 hours' and captured_at
        and s.payload->>'ingestionSource' = 'supabase-hosted' and s.probability is not null
    ), '[]'::jsonb)
  )
  on conflict (singleton) do update set dashboard = excluded.dashboard
  where (published.dashboard->>'capturedAt')::timestamptz <= captured_at;
  select jsonb_array_length(dashboard->'markets') into visible_count from public.market_dashboard where singleton;
  return visible_count;
end;
$$;

revoke all on function deepsignal_ingestion.refresh_market_dashboard() from public, anon, authenticated;
