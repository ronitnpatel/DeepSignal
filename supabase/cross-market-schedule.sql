-- Apply after the existing Vercel domain serves /api/crossmarket successfully.
begin;

create or replace function cross_market.request_capture()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  status integer;
  body text;
  slot text := floor(extract(epoch from now()) / 900)::text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '50000');
  select response.status, response.content into status, body
  from extensions.http_get('https://deepsignal-portfolio.vercel.app/api/crossmarket?operation=markets&bucket=' || slot) response;
  perform extensions.http_reset_curlopt();
  if status is distinct from 200 then
    raise exception 'Cross-Market capture request failed with HTTP %', status;
  end if;
  if body::jsonb->>'note' is not null then
    raise exception 'Cross-Market quote refresh returned without saving a snapshot';
  end if;
  return status;
exception when others then
  perform extensions.http_reset_curlopt();
  raise;
end;
$$;

revoke all on function cross_market.request_capture() from public, anon, authenticated;
select cron.schedule('deepsignal-cross-market-capture', '*/15 * * * *', 'select cross_market.request_capture()');

commit;
