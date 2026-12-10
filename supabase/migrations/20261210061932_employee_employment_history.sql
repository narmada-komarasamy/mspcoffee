alter table public.estate_employees
  add column employment_breaks jsonb not null default '[]'::jsonb;

create function employee_registry_private.valid_employment_breaks(joined date, history jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  period jsonb;
  previous_start date := joined;
  leaving date;
begin
  if jsonb_typeof(history) <> 'array' then return false; end if;

  for period in select value from jsonb_array_elements(history) loop
    if previous_start is null or jsonb_typeof(period) <> 'object'
      or coalesce(period->>'leaving', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      return false;
    end if;
    leaving := (period->>'leaving')::date;
    if leaving <= previous_start then return false; end if;

    if period->>'rejoining' is not null
      and period->>'rejoining' !~ '^\d{4}-\d{2}-\d{2}$' then
      return false;
    end if;
    previous_start := (period->>'rejoining')::date;
    if previous_start <= leaving then return false; end if;
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;

alter table public.estate_employees
  add constraint estate_employees_employment_break_dates_check
  check (employee_registry_private.valid_employment_breaks(date_of_joining, employment_breaks));

create table public.estate_employee_punch_ids (
  employee_id uuid primary key references public.estate_employees(id) on delete cascade,
  device_code text not null unique check (length(device_code) between 1 and 64)
);

create table public.estate_employee_attendance (
  employee_id uuid not null references public.estate_employees(id) on delete cascade,
  work_date date not null,
  working_minutes int check (working_minutes between 0 and 1440),
  calculated_days numeric(2,1) check (calculated_days in (0, 0.5, 1)),
  review_reason text,
  approved_days numeric(2,1) check (approved_days in (0, 0.5, 1)),
  approval_note text,
  approved_by text,
  approved_at timestamptz,
  primary key (employee_id, work_date),
  check (calculated_days is not null or review_reason is not null or approved_days is not null),
  check (approved_days is null or (approval_note is not null and approved_by is not null and approved_at is not null))
);

alter table public.estate_employee_punch_ids enable row level security;
alter table public.estate_employee_attendance enable row level security;
revoke all on public.estate_employee_punch_ids, public.estate_employee_attendance from public, anon, authenticated;
grant select, insert, update on public.estate_employee_punch_ids, public.estate_employee_attendance to service_role;

create function public.get_estate_employee_attendance_totals(employee uuid)
returns table (start_date date, records bigint, days_worked numeric, review_count bigint)
language sql
stable
set search_path = ''
as $$
  with worker as (
    select date_of_joining, employment_breaks from public.estate_employees
    where id = employee and merged_into is null
  ), breaks as (
    select (item->>'leaving')::date as leaving, (item->>'rejoining')::date as rejoining
    from worker cross join lateral jsonb_array_elements(employment_breaks) as item
  ), starts as (
    select date_of_joining as start_date from worker where date_of_joining is not null
    union all
    select rejoining from breaks where rejoining is not null
  ), periods as (
    select starts.start_date, min(breaks.leaving) as end_date
    from starts left join breaks on breaks.leaving > starts.start_date
    group by starts.start_date
  )
  select p.start_date, count(a.work_date), sum(coalesce(a.approved_days, a.calculated_days)),
    count(a.work_date) filter (where coalesce(a.approved_days, a.calculated_days) is null)
  from periods p left join public.estate_employee_attendance a on a.employee_id = employee
    and a.work_date >= p.start_date and (p.end_date is null or a.work_date < p.end_date)
    and a.work_date <= (now() at time zone 'Asia/Kolkata')::date
  group by p.start_date order by p.start_date;
$$;

revoke all on function public.get_estate_employee_attendance_totals(uuid) from public, anon, authenticated;
grant execute on function public.get_estate_employee_attendance_totals(uuid) to service_role;
