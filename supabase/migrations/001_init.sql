-- Matcha POS: shared queue across devices.
-- Run once in Supabase → SQL Editor (or `supabase db push`).

create extension if not exists pgcrypto;

-- One row per selling day / event. Queue numbers restart at 1 for each session.
create table if not exists public.sessions (
  id          uuid primary key default gen_random_uuid(),
  event_name  text not null,
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  next_no     integer not null default 0
);

create table if not exists public.orders (
  id          uuid primary key,              -- generated on the device, makes retries idempotent
  session_id  uuid not null references public.sessions(id) on delete cascade,
  queue_no    integer not null,
  device      text not null default '',
  customer    text not null default '',
  pay         text not null,
  status      text not null default 'pending' check (status in ('pending','done')),
  items       jsonb not null,
  total       integer not null,
  created_at  timestamptz not null,          -- when the customer confirmed (device clock)
  done_at     timestamptz,
  wait_min    integer,                       -- minutes from confirmed to done
  unique (session_id, queue_no)
);
create index if not exists orders_session_idx on public.orders (session_id, created_at);

-- Issue the next shared queue number and store the order atomically.
-- Calling it again with the same p_id returns the number already issued.
create or replace function public.place_order(
  p_id uuid, p_session uuid, p_device text, p_customer text, p_pay text,
  p_items jsonb, p_total integer, p_created_at timestamptz,
  p_status text default 'pending', p_done_at timestamptz default null, p_wait_min integer default null
) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  select queue_no into n from orders where id = p_id;
  if found then return n; end if;

  update sessions set next_no = next_no + 1 where id = p_session returning next_no into n;
  if n is null then raise exception 'session % not found', p_session; end if;

  insert into orders (id, session_id, queue_no, device, customer, pay, status, items, total, created_at, done_at, wait_min)
  values (p_id, p_session, n, coalesce(p_device,''), coalesce(p_customer,''), p_pay, p_status, p_items, p_total, p_created_at, p_done_at, p_wait_min);
  return n;
end $$;

-- Close any open session and start a new one.
create or replace function public.start_session(p_event text)
returns public.sessions
language plpgsql security definer set search_path = public as $$
declare s sessions;
begin
  update sessions set closed_at = now() where closed_at is null;
  insert into sessions (event_name) values (p_event) returning * into s;
  return s;
end $$;

-- Access: the booth uses the public anon key. Anyone with the app URL can read
-- and update orders; inserts only go through the functions above.
alter table public.sessions enable row level security;
alter table public.orders   enable row level security;

drop policy if exists "read sessions" on public.sessions;
create policy "read sessions" on public.sessions for select to anon, authenticated using (true);
drop policy if exists "read orders" on public.orders;
create policy "read orders" on public.orders for select to anon, authenticated using (true);
drop policy if exists "update order status" on public.orders;
create policy "update order status" on public.orders for update to anon, authenticated using (true) with check (true);

revoke update on public.orders from anon, authenticated;
grant update (status, done_at, wait_min) on public.orders to anon, authenticated;
grant execute on function public.place_order(uuid, uuid, text, text, text, jsonb, integer, timestamptz, text, timestamptz, integer) to anon, authenticated;
grant execute on function public.start_session(text) to anon, authenticated;

-- Live updates to every device.
do $$ begin
  alter publication supabase_realtime add table public.orders, public.sessions;
exception when duplicate_object then null; end $$;
