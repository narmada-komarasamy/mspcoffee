create table public.b2b_trades (
  id text primary key check (
    id ~ '^[0-9]{13}$' or id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  serial bigint generated always as identity unique,
  date date not null,
  type text not null check (type in ('Buy', 'Sell')),
  company text not null check (btrim(company) <> ''),
  grade text not null,
  qty numeric not null check (qty >= 0),
  rate numeric not null check (rate >= 0),
  base numeric not null check (base >= 0),
  gst_rate numeric not null check (gst_rate >= 0),
  gst_amt numeric not null check (gst_amt >= 0),
  total numeric not null check (total >= 0),
  status text not null check (status in ('Completed', 'Pending', 'Cancelled')),
  notes text not null default '',
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.b2b_trades enable row level security;
revoke all on public.b2b_trades from public, anon, authenticated;
grant select, insert, update on public.b2b_trades to service_role;
grant usage, select on sequence public.b2b_trades_serial_seq to service_role;
