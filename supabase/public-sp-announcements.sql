-- Public publisher feed for use when the publisher's website is unavailable from the app.
create table if not exists public.sp_announcement_feed (
  singleton boolean primary key default true check (singleton),
  feed jsonb not null
);
alter table public.sp_announcement_feed enable row level security;
revoke all on public.sp_announcement_feed from public, anon, authenticated;
grant select on public.sp_announcement_feed to anon, authenticated;
drop policy if exists read_sp_announcement_feed on public.sp_announcement_feed;
create policy read_sp_announcement_feed on public.sp_announcement_feed
  for select to anon, authenticated using (singleton);

create or replace function deepsignal_ingestion.refresh_sp_announcements()
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  upstream record;
begin
  if not pg_try_advisory_xact_lock(74291035) then return false; end if;
  perform set_config('http.curlopt_timeout_ms', '5000', true);
  perform set_config('http.curlopt_connecttimeout_ms', '2000', true);
  select status, content_type, content into upstream from extensions.http_get(
    'https://press.spglobal.com/index.php?s=2429&category=784&pagetemplate=rss');
  if upstream.status <> 200 or upstream.content_type not like '%xml%' or
      position('<item>' in upstream.content) = 0 or octet_length(upstream.content) > 120000 then return false; end if;
  insert into public.sp_announcement_feed(singleton, feed)
    values (true, jsonb_build_object('xml', upstream.content, 'retrievedAt', clock_timestamp()))
    on conflict (singleton) do update set feed=excluded.feed;
  return true;
end;
$$;
revoke all on function deepsignal_ingestion.refresh_sp_announcements() from public, anon, authenticated;
select cron.schedule('deepsignal-sp-announcements', '20 */2 * * *', 'select deepsignal_ingestion.refresh_sp_announcements()');
notify pgrst, 'reload schema';
