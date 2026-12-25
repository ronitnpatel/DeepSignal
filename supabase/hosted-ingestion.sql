-- Operational setup for Supabase Cron. Apply explicitly to a hosted project.
create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create schema if not exists deepsignal_ingestion;
revoke all on schema deepsignal_ingestion from public, anon, authenticated;

create or replace function deepsignal_ingestion.feed_number(value text)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select case
    when trim(value) ~* '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)(e[+-]?[0-9]+)?$'
      and pg_input_is_valid(value, 'double precision') then value::double precision
  end;
$$;

create or replace function deepsignal_ingestion.capture()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  response_status integer;
  response_content text;
  feed jsonb;
  captured_at timestamptz;
  observed text;
  inserted integer;
begin
  if not pg_try_advisory_xact_lock(74291032) then
    raise exception 'A hosted market capture is already running' using errcode = '55P03';
  end if;

  perform set_config('http.curlopt_timeout_ms', '16000', true);
  perform set_config('http.curlopt_connecttimeout_ms', '3000', true);
  select status, content into response_status, response_content
  from extensions.http_get('https://deepsignal-portfolio.vercel.app/api/markets?limit=85');
  if response_status is distinct from 200 then
    raise exception 'DeepSignal market selection returned HTTP %', response_status;
  end if;
  feed := response_content::jsonb->'data';
  if response_content::jsonb->>'selection' is distinct from 'focused'
    or response_content::jsonb->>'status' is distinct from 'live'
    or jsonb_typeof(feed) is distinct from 'array'
    or jsonb_array_length(feed) not between 1 and 85 then
    raise exception 'Expected a fresh focused market selection';
  end if;

  captured_at := date_trunc('milliseconds', clock_timestamp());
  observed := to_char(captured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  with normalized as materialized (
    select raw.item || jsonb_build_object('observedAt', observed, 'ingestionSource', 'supabase-hosted') as payload,
      raw.feed_order
    from jsonb_array_elements(feed) with ordinality as raw(item, feed_order)
    where raw.item->>'id' ~ '^[0-9]{1,30}$'
      and raw.item->>'provider' = 'Polymarket'
      and raw.item->'focused' = 'true'::jsonb
      and raw.item->>'category' in ('Sports', 'Economics', 'Financial Markets', 'Cryptocurrency')
      and nullif(trim(raw.item->>'question'), '') is not null
      and deepsignal_ingestion.feed_number(raw.item->>'probability') between 0 and 1
      and case when pg_input_is_valid(raw.item->>'closes', 'timestamptz')
        then (raw.item->>'closes')::timestamptz > captured_at else false end
      and case when pg_input_is_valid(raw.item->>'observedAt', 'timestamptz')
        then (raw.item->>'observedAt')::timestamptz between captured_at - interval '3 minutes' and captured_at + interval '30 seconds'
        else false end
  ), markets as materialized (
    select distinct on (payload->>'id') payload
    from normalized
    order by payload->>'id', feed_order
  ), saved as (
    insert into public.markets(provider, provider_market_id, question, description, category, closes_at)
    select 'Polymarket', payload->>'id', payload->>'question', payload->>'description', payload->>'category',
      (payload->>'closes')::timestamptz
    from markets
    on conflict (provider, provider_market_id) do update
      set question = excluded.question, description = excluded.description,
        category = excluded.category, closes_at = excluded.closes_at
    returning id, provider_market_id
  )
  insert into public.market_snapshots(market_id, observed_at, provider, probability, volume_24h, liquidity, status, payload)
  select saved.id, captured_at, 'Polymarket', (markets.payload->>'probability')::double precision,
    (markets.payload->>'volume24h')::numeric, (markets.payload->>'liquidity')::numeric, 'available', markets.payload
  from saved join markets on markets.payload->>'id' = saved.provider_market_id
  on conflict (market_id, observed_at) do nothing;

  get diagnostics inserted = row_count;
  if inserted = 0 then
    raise exception 'No open binary markets captured; existing snapshots were preserved';
  end if;
  return inserted;
end;
$$;

create or replace function deepsignal_ingestion.prune_snapshots()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  deleted integer;
begin
  delete from public.market_snapshots as snapshot
  where snapshot.observed_at < now() - interval '14 days'
    and exists (
      select 1 from public.market_snapshots as newer
      where newer.market_id = snapshot.market_id and newer.observed_at > snapshot.observed_at
    );
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

revoke all on all functions in schema deepsignal_ingestion from public, anon, authenticated;
