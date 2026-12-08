create table public.ho_fuel_opening_stock (
  date date primary key,
  diesel_l numeric(12, 3) not null check (diesel_l >= 0),
  petrol_l numeric(12, 3) not null check (petrol_l >= 0),
  recorded_at timestamptz not null default now()
);

comment on column public.ho_fuel_opening_stock.date is
  'India business date at the start of which the physical stock was counted. Movements on this date are included in the running balance.';

alter table public.ho_fuel_opening_stock enable row level security;
revoke all on public.ho_fuel_opening_stock from public, anon, authenticated, service_role;
grant select on public.ho_fuel_opening_stock to service_role;

insert into public.ho_fuel_opening_stock (date, diesel_l, petrol_l)
values ('2026-12-08', 210, 69);
