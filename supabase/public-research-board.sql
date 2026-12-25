-- Bounded public projection. Private report, forecast, and ingestion tables retain their existing permissions.
create table if not exists public.market_research_board (
  singleton boolean primary key default true check (singleton),
  board jsonb not null
);
alter table public.market_research_board enable row level security;
revoke all on public.market_research_board from public, anon, authenticated;
grant select on public.market_research_board to anon, authenticated;
drop policy if exists read_public_research_board on public.market_research_board;
create policy read_public_research_board on public.market_research_board for select to anon, authenticated using (singleton);

-- Curated editions remain on Previous reports across scheduled refreshes.
create table if not exists deepsignal_ingestion.research_report_pins (
  slot smallint primary key check (slot between 1 and 4),
  report_id bigint not null unique references public.research_reports (id) on delete cascade
);
alter table deepsignal_ingestion.research_report_pins enable row level security;
revoke all on deepsignal_ingestion.research_report_pins from public, anon, authenticated;

create or replace function deepsignal_ingestion.refresh_research_board()
returns void
language sql
set search_path = ''
as $$
  with latest as (
    select distinct on (m.id) r.id, r.generated_at
    from public.research_reports r join public.markets m on m.id = r.market_id
    where m.provider = 'Polymarket'
    order by m.id, r.generated_at desc, r.id desc
  ), recent as (
    select report_id as id from deepsignal_ingestion.research_report_pins
    union all
    select id from (select id from latest order by generated_at desc, id desc limit 30) recent_default
    where not exists (select 1 from deepsignal_ingestion.research_report_pins)
  ), earliest as (
    -- Match the workspace scorecard's earliest eligible report per market.
    select distinct on (m.id) m.provider_market_id as "marketId", m.question, f.report_id::text as "reportId",
      coalesce(m.category, 'Other') as category, f.predicted_at as "predictedAt",
      f.information_cutoff as "informationCutoff", m.closes_at as "closesAt",
      f.model, r.report #>> '{market,observedAt}' as "marketObservedAt", f.market_probability as "marketProbability",
      f.ai_probability as "aiProbability", f.resolved_at as "resolvedAt", f.outcome
    from public.forecasts f join public.markets m on m.id = f.market_id
    left join public.research_reports r on r.id = f.report_id
    where m.provider = 'Polymarket' and f.predicted_at < m.closes_at and f.information_cutoff <= f.predicted_at
    order by m.id, f.predicted_at, f.id
  ), selected as (
    select * from earliest order by "predictedAt" desc, "marketId" limit 100
  ), report_ids as (
    select id from recent union select "reportId"::bigint from selected where "reportId" is not null
  ), reports as (
    select r.id, r.generated_at, jsonb_build_object(
      'reportId', r.id::text,
      'listed', exists (select 1 from recent where recent.id = r.id),
      'report', jsonb_build_object(
        'market', jsonb_build_object(
          'id', m.provider_market_id, 'provider', 'Polymarket',
          'question', r.report #> '{market,question}', 'slug', r.report #> '{market,slug}',
          'category', r.report #> '{market,category}', 'description', r.report #> '{market,description}',
          'probability', r.report #> '{market,probability}', 'observedAt', r.report #> '{market,observedAt}',
          'closes', r.report #> '{market,closes}', 'url', r.report #> '{market,url}'
        ),
        'generatedAt', r.generated_at, 'model', r.model, 'usage', r.report->'usage',
        'estimateMethod', r.report->'estimateMethod', 'content', r.report->'content',
        'analytics', r.report->'analytics', 'verificationNotes', r.report->'verificationNotes',
        'evidence', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', source->'id', 'title', source->'title', 'publisher', source->'publisher',
            'url', source->'url', 'publishedAt', source->'publishedAt', 'retrievedAt', source->'retrievedAt',
            'kind', source->'kind', 'excerpt', source->'excerpt'
          ) order by position)
          from jsonb_array_elements(r.report->'evidence') with ordinality as e(source, position)
        ), '[]'::jsonb)
      )
    ) as entry
    from report_ids i join public.research_reports r on r.id = i.id
    join public.markets m on m.id = r.market_id
    where m.provider = 'Polymarket'
  )
  insert into public.market_research_board as published (singleton, board)
  select true, jsonb_build_object(
    'reports', coalesce((select jsonb_agg(entry order by generated_at desc, id desc) from reports), '[]'::jsonb),
    'forecasts', coalesce((select jsonb_agg(to_jsonb(s) order by "predictedAt" desc, "marketId") from selected s), '[]'::jsonb)
  )
  on conflict (singleton) do update set board = excluded.board where published.board is distinct from excluded.board;
$$;

revoke all on function deepsignal_ingestion.refresh_research_board() from public, anon, authenticated;
