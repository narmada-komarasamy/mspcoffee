-- PIN sessions are verified by the app server before it can pass their actor here.
-- Private routines take the actor explicitly. Existing Supabase Auth RPCs use auth.uid().
create function employee_registry_private.identity_actor_has_role(
  p_actor uuid, p_pin_session boolean, allowed_roles text[]
)
returns boolean language sql stable set search_path = '' as $$
  select case when p_pin_session then exists (
    select 1 from public.app_users u
    where u.id = p_actor and u.active is not false and lower(btrim(u.role)) = any(allowed_roles)
  ) else exists (
    select 1 from public.profiles p
    where p.id = p_actor and p.active is not false and lower(btrim(p.role)) = any(allowed_roles)
  ) end;
$$;

create function employee_registry_private.find_employee_aadhaar_match(p_actor uuid, p_pin_session boolean, p_aadhaar text, p_current uuid default null)
returns table(id uuid, full_name text, employee_code text, estate_name text, status text, last_four text)
language plpgsql stable set search_path = '' as $$
declare number_key text := employee_registry_private.aadhaar_key(p_aadhaar);
begin
  if not employee_registry_private.identity_actor_has_role(p_actor, p_pin_session, array['hr','admin','supervisor']) then
    raise exception using errcode = '42501', message = 'Employee registry access required.';
  end if;
  if number_key is null or number_key !~ '^[0-9]{12}$' then return; end if;
  return query select e.id, e.full_name, e.employee_code, e.estate_name, e.status, pg_catalog.right(number_key, 4)
    from public.estate_employees e where e.id is distinct from p_current and e.merged_into is null
      and employee_registry_private.aadhaar_key(e.aadhaar_number) = number_key
    order by e.created_at, e.id;
end;
$$;

create function employee_registry_private.list_employee_aadhaar_duplicates(p_actor uuid, p_pin_session boolean)
returns table(id uuid, full_name text, employee_code text, estate_name text, status text, last_four text, group_id uuid)
language plpgsql stable set search_path = '' as $$
begin
  if not employee_registry_private.identity_actor_has_role(p_actor, p_pin_session, array['hr','admin']) then
    raise exception using errcode = '42501', message = 'HR access required.';
  end if;
  return query
    with employees as (
      select e.*, employee_registry_private.aadhaar_key(e.aadhaar_number) as number_key
      from public.estate_employees e where e.merged_into is null
    ), matches as (
      select e.*, count(*) over (partition by e.number_key) as group_size,
        first_value(e.id) over (partition by e.number_key order by e.created_at, e.id) as duplicate_group
      from employees e where e.number_key ~ '^[0-9]{12}$'
    )
    select e.id, e.full_name, e.employee_code, e.estate_name, e.status,
      pg_catalog.right(e.number_key, 4), e.duplicate_group
    from matches e where e.group_size > 1 order by e.duplicate_group, e.created_at, e.id;
end;
$$;

create function employee_registry_private.request_employee_identity_review(
  p_actor uuid, p_pin_session boolean,
  p_request uuid, p_target uuid, p_aadhaar text, p_draft jsonb, p_file_name text default null, p_file_path text default null
)
returns void language plpgsql set search_path = '' as $$
begin
  if not employee_registry_private.identity_actor_has_role(p_actor, p_pin_session, array['hr','admin','supervisor']) then
    raise exception using errcode = '42501', message = 'Employee registry access required.';
  end if;
  perform 1 from public.estate_employees e
    where e.id = p_target and e.merged_into is null
      and employee_registry_private.aadhaar_key(e.aadhaar_number) = employee_registry_private.aadhaar_key(p_aadhaar)
      and employee_registry_private.aadhaar_key(e.aadhaar_number) ~ '^[0-9]{12}$'
    for share;
  if not found then
    raise exception using errcode = '23514', message = 'The Aadhaar match has changed. Check the record again.';
  end if;
  if p_file_path is not null and (
    p_file_name is null or p_file_path not like ('identity-reviews/' || p_request::text || '/%')
    or not exists (select 1 from storage.objects o where o.bucket_id = 'employee-center' and o.name = p_file_path)
  ) then
    raise exception using errcode = '23514', message = 'The review attachment could not be found.';
  end if;

  insert into public.estate_employee_identity_reviews (id, target_id, requested_by, draft, file_name, file_path)
  values (p_request, p_target, p_actor,
    pg_catalog.jsonb_build_object(
      'full_name', nullif(btrim(p_draft->>'full_name'), ''),
      'estate_name', nullif(btrim(p_draft->>'estate_name'), ''),
      'parent_spouse_name', nullif(btrim(p_draft->>'parent_spouse_name'), ''),
      'mobile_number', nullif(btrim(p_draft->>'mobile_number'), ''),
      'permanent_address', nullif(btrim(p_draft->>'permanent_address'), ''),
      'current_address', nullif(btrim(p_draft->>'current_address'), ''),
      'job_role', nullif(btrim(p_draft->>'job_role'), ''),
      'section_division', nullif(btrim(p_draft->>'section_division'), '')),
    p_file_name, p_file_path)
  on conflict (id) do nothing;
end;
$$;

create function employee_registry_private.resolve_employee_identity_review(
  p_actor uuid, p_pin_session boolean,
  p_request uuid, p_fields text[], p_dismiss boolean default false
)
returns void language plpgsql set search_path = '' as $$
declare review public.estate_employee_identity_reviews%rowtype;
begin
  if not employee_registry_private.identity_actor_has_role(p_actor, p_pin_session, array['hr','admin']) then
    raise exception using errcode = '42501', message = 'HR approval is required.';
  end if;
  select * into strict review from public.estate_employee_identity_reviews r where r.id = p_request;
  perform 1 from public.estate_employees e where e.id = review.target_id for update;
  select * into strict review from public.estate_employee_identity_reviews r where r.id = p_request for update;
  if review.resolved_at is not null then return; end if;
  if not p_dismiss then
    if exists (
      select 1 from unnest(p_fields) as selected(field)
      where not (review.draft ? selected.field) or nullif(review.draft->>selected.field, '') is null
    ) then
      raise exception using errcode = '23514', message = 'Select only values present in the draft.';
    end if;
    perform 1 from public.estate_employees e where e.id = review.target_id and e.merged_into is null for update;
    if not found then
      raise exception using errcode = '23514', message = 'The original record was merged. Review the surviving record first.';
    end if;
    if exists (
      select 1 from public.estate_employees target
      join public.estate_employees other on other.id <> target.id and other.merged_into is null
        and employee_registry_private.aadhaar_key(other.aadhaar_number)
          = employee_registry_private.aadhaar_key(target.aadhaar_number)
      where target.id = review.target_id
    ) then
      raise exception using errcode = '23514', message = 'Resolve the saved duplicate records before approving this draft.';
    end if;
    if review.file_path is null and coalesce(cardinality(p_fields), 0) = 0 then
      raise exception using errcode = '23514', message = 'Select a field to apply or dismiss the request.';
    end if;
    update public.estate_employees e set
      full_name = coalesce(case when 'full_name' = any(p_fields) then review.draft->>'full_name' end, e.full_name),
      estate_name = coalesce(case when 'estate_name' = any(p_fields) then review.draft->>'estate_name' end, e.estate_name),
      parent_spouse_name = coalesce(case when 'parent_spouse_name' = any(p_fields) then review.draft->>'parent_spouse_name' end, e.parent_spouse_name),
      mobile_number = coalesce(case when 'mobile_number' = any(p_fields) then review.draft->>'mobile_number' end, e.mobile_number),
      permanent_address = coalesce(case when 'permanent_address' = any(p_fields) then review.draft->>'permanent_address' end, e.permanent_address),
      current_address = coalesce(case when 'current_address' = any(p_fields) then review.draft->>'current_address' end, e.current_address),
      job_role = coalesce(case when 'job_role' = any(p_fields) then review.draft->>'job_role' end, e.job_role),
      section_division = coalesce(case when 'section_division' = any(p_fields) then review.draft->>'section_division' end, e.section_division)
    where e.id = review.target_id;
    if review.file_path is not null then
      insert into public.estate_employee_documents (employee_id, document_type, file_name, file_path, public_url)
      values (review.target_id, 'other-document', review.file_name, review.file_path, '');
    end if;
  end if;
  update public.estate_employee_identity_reviews set
    resolved_by = p_actor, resolved_at = now(), outcome = case when p_dismiss then 'dismissed' else 'merged' end,
    applied_fields = case when not p_dismiss then p_fields end
  where id = p_request;
end;
$$;

create function employee_registry_private.merge_employee_aadhaar_records(
  p_actor uuid, p_pin_session boolean,
  p_request uuid, p_original uuid, p_duplicate uuid, p_transfer boolean default false
)
returns void language plpgsql set search_path = '' as $$
declare
  original public.estate_employees%rowtype;
  duplicate public.estate_employees%rowtype;
  number_key text;
begin
  if not employee_registry_private.identity_actor_has_role(p_actor, p_pin_session, array['hr','admin']) then
    raise exception using errcode = '42501', message = 'HR approval is required.';
  end if;
  if p_original is null or p_duplicate is null or p_original = p_duplicate then
    raise exception using errcode = '23514', message = 'Select two different employee records.';
  end if;

  perform 1 from public.estate_employees e where e.id in (p_original, p_duplicate) order by e.id for update;
  select * into strict original from public.estate_employees where id = p_original;
  select * into strict duplicate from public.estate_employees where id = p_duplicate;
  if duplicate.merged_into = p_original then return; end if;
  number_key := employee_registry_private.aadhaar_key(original.aadhaar_number);
  if original.merged_into is not null or duplicate.merged_into is not null or number_key is null
    or number_key !~ '^[0-9]{12}$'
    or number_key is distinct from employee_registry_private.aadhaar_key(duplicate.aadhaar_number) then
    raise exception using errcode = '23514', message = 'These records are no longer eligible for an Aadhaar merge.';
  end if;

  update public.estate_employee_documents set employee_id = p_original where employee_id = p_duplicate;
  update public.estate_employee_document_notes set employee_id = p_original where employee_id = p_duplicate;
  update public.estate_employee_family_members set employee_id = p_original where employee_id = p_duplicate;

  insert into public.estate_employee_documents (employee_id, document_type, file_name, file_path, public_url)
  select p_original, 'other-document', coalesce(nullif(f.name, ''), f.default_name), f.path, ''
  from (values
    (duplicate.application_form_file_name, 'Merged application form', duplicate.application_form_path),
    ('Merged employee photo', 'Merged employee photo', duplicate.photo_path)
  ) f(name, default_name, path)
  where f.path is not null and f.path is distinct from original.application_form_path
    and f.path is distinct from original.photo_path
    and not exists (select 1 from public.estate_employee_documents d where d.employee_id = p_original and d.file_path = f.path);

  update public.estate_employee_identity_reviews set target_id = p_original
    where target_id = p_duplicate and resolved_at is null;
  update public.estate_employees set merged_into = p_original where id = p_duplicate;
  if p_transfer then
    update public.estate_employees set estate_name = duplicate.estate_name where id = p_original;
  end if;
  insert into public.estate_employee_identity_reviews
    (id, target_id, source_id, requested_by, resolved_by, resolved_at, outcome, applied_fields)
  values (p_request, p_original, p_duplicate, p_actor, p_actor, now(), 'merged',
    case when p_transfer then array['estate_name']::text[] else '{}'::text[] end);
end;
$$;

create or replace function public.find_employee_aadhaar_match(p_aadhaar text, p_current uuid default null)
returns table(id uuid, full_name text, employee_code text, estate_name text, status text, last_four text)
language sql stable security definer set search_path = '' as $$
  select * from employee_registry_private.find_employee_aadhaar_match(auth.uid(), false, p_aadhaar, p_current);
$$;

create or replace function public.list_employee_aadhaar_duplicates()
returns table(id uuid, full_name text, employee_code text, estate_name text, status text, last_four text, group_id uuid)
language sql stable security definer set search_path = '' as $$
  select * from employee_registry_private.list_employee_aadhaar_duplicates(auth.uid(), false);
$$;

create or replace function public.request_employee_identity_review(
  p_request uuid, p_target uuid, p_aadhaar text, p_draft jsonb, p_file_name text default null, p_file_path text default null
)
returns void language sql security definer set search_path = '' as $$
  select employee_registry_private.request_employee_identity_review(
    auth.uid(), false, p_request, p_target, p_aadhaar, p_draft, p_file_name, p_file_path
  );
$$;

create or replace function public.resolve_employee_identity_review(
  p_request uuid, p_fields text[], p_dismiss boolean default false
)
returns void language sql security definer set search_path = '' as $$
  select employee_registry_private.resolve_employee_identity_review(auth.uid(), false, p_request, p_fields, p_dismiss);
$$;

create or replace function public.merge_employee_aadhaar_records(
  p_request uuid, p_original uuid, p_duplicate uuid, p_transfer boolean default false
)
returns void language sql security definer set search_path = '' as $$
  select employee_registry_private.merge_employee_aadhaar_records(
    auth.uid(), false, p_request, p_original, p_duplicate, p_transfer
  );
$$;

create function public.employee_identity_for_session(
  p_actor uuid, p_pin_session boolean, p_action text, p_args jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  matches jsonb;
  requests jsonb;
begin
  case p_action
    when 'find' then
      select coalesce(jsonb_agg(m), '[]'::jsonb) into matches
        from employee_registry_private.find_employee_aadhaar_match(p_actor, p_pin_session, p_args->>'p_aadhaar', (p_args->>'p_current')::uuid) m;
      return matches;
    when 'request' then
      perform employee_registry_private.request_employee_identity_review(p_actor, p_pin_session,
        (p_args->>'p_request')::uuid, (p_args->>'p_target')::uuid, p_args->>'p_aadhaar',
        p_args->'p_draft', p_args->>'p_file_name', p_args->>'p_file_path'
      );
    when 'list' then
      -- The duplicate lookup checks HR access before pending requests are read.
      select coalesce(jsonb_agg(m), '[]'::jsonb) into matches
        from employee_registry_private.list_employee_aadhaar_duplicates(p_actor, p_pin_session) m;
      select coalesce(jsonb_agg(r order by r.requested_at), '[]'::jsonb) into requests
        from (
          select id, target_id, draft, file_name, file_path, requested_at
          from public.estate_employee_identity_reviews where resolved_at is null
        ) r;
      return jsonb_build_object('requests', requests, 'duplicates', matches);
    when 'resolve' then
      perform employee_registry_private.resolve_employee_identity_review(p_actor, p_pin_session,
        (p_args->>'p_request')::uuid,
        array(select jsonb_array_elements_text(p_args->'p_fields')),
        coalesce((p_args->>'p_dismiss')::boolean, false)
      );
    when 'merge' then
      perform employee_registry_private.merge_employee_aadhaar_records(p_actor, p_pin_session,
        (p_args->>'p_request')::uuid, (p_args->>'p_original')::uuid, (p_args->>'p_duplicate')::uuid,
        coalesce((p_args->>'p_transfer')::boolean, false)
      );
    else
      raise exception using errcode = '22023', message = 'Unknown Aadhaar action.';
  end case;
  return 'null'::jsonb;
end;
$$;

revoke all on function public.employee_identity_for_session(uuid, boolean, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.employee_identity_for_session(uuid, boolean, text, jsonb) to service_role;
