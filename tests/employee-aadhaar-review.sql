-- Run against a disposable database after loading the registry schema and migration.
begin;

insert into public.estate_employees (id, full_name, employee_code, estate_name, aadhaar_number)
values ('3fa85f64-5717-4562-b3fc-2c963f66afa6', 'Synthetic original', 'TEST-AADHAAR-1', 'Original estate', '901234567890');

do $$
begin
  begin
    insert into public.estate_employees (full_name, aadhaar_number)
      values ('Synthetic duplicate', '9012-3456 7890');
    raise exception 'Formatted duplicate was accepted';
  exception when unique_violation then
    if sqlerrm <> 'aadhaar_employee_duplicate' then raise; end if;
  end;

  update public.estate_employees set aadhaar_number = '9012 3456 7890'
    where id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
  insert into public.estate_employees (full_name, aadhaar_number)
    values ('Synthetic applicant 1', null), ('Synthetic applicant 2', null);
end;
$$;

rollback;
