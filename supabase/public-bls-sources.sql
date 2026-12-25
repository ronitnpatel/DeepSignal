-- Cache only the public BLS schedule tables and opening release text.
create table if not exists public.bls_source_cache (
  singleton boolean primary key default true check (singleton),
  sources jsonb not null
);

alter table public.bls_source_cache enable row level security;
revoke all on public.bls_source_cache from public, anon, authenticated;
grant select on public.bls_source_cache to anon, authenticated;
drop policy if exists read_bls_source_cache on public.bls_source_cache;
create policy read_bls_source_cache on public.bls_source_cache
  for select to anon, authenticated using (singleton);

create or replace function deepsignal_ingestion.refresh_bls_sources()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  item record;
  upstream record;
  fragment text;
  changes jsonb := '{}'::jsonb;
begin
  if not pg_try_advisory_xact_lock(74291034) then return 0; end if;
  perform set_config('http.curlopt_timeout_ms', '5000', true);
  perform set_config('http.curlopt_connecttimeout_ms', '2000', true);
  for item in
    select series, kind, case when kind = 'calendar'
        then 'https://www.bls.gov/schedule/news_release/' || series || '.htm'
        else 'https://www.bls.gov/news.release/' || series || '.nr0.htm'
      end as url
    from (values ('cpi'), ('ppi'), ('empsit')) programs(series)
    cross join (values ('calendar'), ('release')) documents(kind)
  loop
    begin
      select status, content_type, content into upstream from extensions.http_get(item.url);
      if upstream.status <> 200 or upstream.content_type not like 'text/html%' then continue; end if;
      if item.kind = 'calendar' then
        fragment := substring(upstream.content from '(?is)<table[^>]*class="[^"]*release-list[^"]*"[^>]*>.*?</table>');
        if fragment is null or fragment not ilike '%Reference Month%' then continue; end if;
      else
        fragment := substring(upstream.content from '(?is)<pre[^>]*>(.*?)</pre>');
        if fragment is null or fragment not ilike '%embargoed until%' then continue; end if;
        fragment := '<pre>' || left(fragment, 12000) || '</pre>';
      end if;
      changes := changes || jsonb_build_object(item.series || '-' || item.kind, jsonb_build_object(
        'html', '<div id="bodytext">' || fragment || '</div>', 'retrievedAt', clock_timestamp()
      ));
    exception when external_routine_exception or data_exception or sqlstate 'XX000' then
      raise warning 'BLS source update failed for % % [%]', item.series, item.kind, sqlstate;
    end;
  end loop;

  if changes = '{}'::jsonb then return 0; end if;
  insert into public.bls_source_cache as cache(singleton, sources) values (true, changes)
  on conflict (singleton) do update set sources = cache.sources || excluded.sources;
  return (select count(*)::integer from jsonb_object_keys(changes));
end;
$$;

revoke all on function deepsignal_ingestion.refresh_bls_sources() from public, anon, authenticated;

select cron.schedule('deepsignal-bls-sources', '45 12,13,20 * * 1-5', 'select deepsignal_ingestion.refresh_bls_sources()');
