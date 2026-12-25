-- Resolve forecasts only when Polymarket confirms a binary payout and resolution timestamp.
create or replace function deepsignal_ingestion.polymarket_settlement(yes_id text, outcome_label text, opposite_label text)
returns table(outcome integer, resolved_at timestamptz)
language plpgsql
set search_path = ''
as $$
declare
  yes_token jsonb;
  no_token jsonb;
  opposite_id text;
  condition text;
  price double precision;
  opposite_price double precision;
begin
  if yes_id is null or yes_id !~ '^[0-9]{1,80}$' then return; end if;
  perform set_config('http.curlopt_timeout_ms', '3500', true);
  perform set_config('http.curlopt_connecttimeout_ms', '1500', true);

  select item into yes_token
  from extensions.http_get('https://data-api.polymarket.com/v2/tokens?token_id=' || yes_id) response
  cross join lateral jsonb_array_elements(response.content::jsonb->'data') as token(item)
  where response.status = 200 and item->>'token_id' = yes_id
    and item->>'outcome' = outcome_label and item->'resolved' = 'true'::jsonb
  limit 1;

  opposite_id := yes_token->>'opposite_token_id';
  condition := yes_token->>'condition_id';
  price := deepsignal_ingestion.feed_number(yes_token->>'final_price');
  if condition is null or condition !~* '^0x[0-9a-f]{64}$' or
    opposite_id is null or opposite_id !~ '^[0-9]{1,80}$' or price is null or price not in (0, 1) then return; end if;

  select item into no_token
  from extensions.http_get('https://data-api.polymarket.com/v2/tokens?token_id=' || opposite_id) response
  cross join lateral jsonb_array_elements(response.content::jsonb->'data') as token(item)
  where response.status = 200 and item->>'token_id' = opposite_id and item->>'condition_id' = condition
    and item->>'outcome' = opposite_label and item->'resolved' = 'true'::jsonb
  limit 1;

  opposite_price := deepsignal_ingestion.feed_number(no_token->>'final_price');
  if opposite_price is distinct from 1 - price then return; end if;

  return query
    with confirmed as (
      select case when item->>'resolved_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        and pg_input_is_valid(item->>'resolved_at', 'timestamptz') then (item->>'resolved_at')::timestamptz end as resolved
      from extensions.http_get('https://data-api.polymarket.com/v2/resolutions?condition=' || condition) response
      cross join lateral jsonb_array_elements(response.content::jsonb->'data') as resolution(item)
      where response.status = 200 and item->>'condition_id' = condition and item->>'status' = 'resolved'
    )
    select price::integer, min(resolved) from confirmed
    where resolved <= clock_timestamp()
    having count(*) > 0;
end;
$$;

create or replace function deepsignal_ingestion.settle_due_forecasts()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  entry record;
  settlement record;
  changed integer;
  total integer := 0;
begin
  if not pg_try_advisory_xact_lock(74291033) then return 0; end if;
  for entry in
    select * from (
      select distinct on (m.id) m.id, m.closes_at, r.report #>> '{market,outcomeAssetId}' as asset_id,
        coalesce(r.report #>> '{market,outcomeLabel}', 'Yes') as outcome_label,
        coalesce(r.report #>> '{market,oppositeOutcomeLabel}', 'No') as opposite_label
      from public.markets m join public.forecasts f on f.market_id = m.id
      join public.research_reports r on r.id = f.report_id
      where m.provider = 'Polymarket' and m.closes_at <= now() and f.predicted_at < m.closes_at
        and f.evaluation_status = 'pending' and r.report #>> '{market,outcomeAssetId}' ~ '^[0-9]{1,80}$'
      order by m.id, f.predicted_at, f.id
    ) due
    order by closes_at desc, id limit 15
  loop
    begin
      select * into settlement from deepsignal_ingestion.polymarket_settlement(entry.asset_id, entry.outcome_label, entry.opposite_label);
      if not found then continue; end if;
      update public.forecasts f
      set outcome = settlement.outcome, resolved_at = settlement.resolved_at, evaluation_status = 'resolved'
      where f.market_id = entry.id and f.evaluation_status = 'pending'
        and f.information_cutoff <= f.predicted_at
        and f.predicted_at < entry.closes_at and f.predicted_at < settlement.resolved_at;
      get diagnostics changed = row_count;
      if changed > 0 then
        insert into public.market_outcomes(market_id, label, resolved_value, resolved_at)
        values (entry.id, 'Yes', settlement.outcome, settlement.resolved_at),
               (entry.id, 'No', 1 - settlement.outcome, settlement.resolved_at)
        on conflict (market_id, label) do update
          set resolved_value = excluded.resolved_value, resolved_at = excluded.resolved_at;
        total := total + changed;
      end if;
    exception
      when data_exception or external_routine_exception or sqlstate 'XX000' then
        raise warning 'Polymarket settlement check failed for stored market % [%]', entry.id, sqlstate;
    end;
  end loop;
  return total;
end;
$$;

revoke all on function deepsignal_ingestion.polymarket_settlement(text, text, text) from public, anon, authenticated;
revoke all on function deepsignal_ingestion.settle_due_forecasts() from public, anon, authenticated;
