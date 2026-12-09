-- A selling day runs 04:00 to 04:00 Bangkok time. Devices call this when the open session is from an
-- earlier day; it returns today's session, creating it (same event name) if nobody has yet.
-- The server clock decides, and the advisory lock makes simultaneous callers get the same session.
create or replace function public.ensure_day_session(p_event text)
returns public.sessions
language plpgsql security definer set search_path = public as $$
declare
  s sessions;
  today date := ((now() at time zone 'Asia/Bangkok') - interval '4 hours')::date;
begin
  perform pg_advisory_xact_lock(7001);
  select * into s from sessions where closed_at is null order by created_at desc limit 1;
  if found and ((s.created_at at time zone 'Asia/Bangkok') - interval '4 hours')::date >= today then
    return s;
  end if;
  update sessions set closed_at = now() where closed_at is null;
  insert into sessions (event_name) values (coalesce(nullif(p_event, ''), s.event_name, 'Matcha')) returning * into s;
  return s;
end $$;

grant execute on function public.ensure_day_session(text) to anon, authenticated;
