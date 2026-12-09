-- Keep approval destination matching in step with src/lib/courier-reconciliation.ts.
create or replace function public.approve_courier_bill(p_id uuid,p_version integer,p_actor text,p_links jsonb,p_deferrals jsonb,p_note text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare bill public.courier_bills; item jsonb; line jsonb; ship public.courier_shipments; amount numeric; charges numeric; saved public.courier_bills;
  professional_destinations constant jsonb := '{"maa":"chennai","nkl":"namakkal","slu":"salem","blr":"bengaluru","bangalore":"bengaluru","btu":"batlagundu"}';
  dispatch_city text;
  dispatch_address text;
  dispatch_destination_key text;
  invoice_destination_key text;
  route_confirmation jsonb;
begin
 if not public.courier_can_approve_bill(p_actor) then raise exception 'Only an assigned bill approver or administrator may approve.' using errcode='42501'; end if;
 select * into bill from public.courier_bills where id=p_id for update;
 if not found then raise exception 'Bill missing.' using errcode='23514'; end if;
 if bill.status<>'draft' or bill.version<>p_version then raise exception 'Bill changed or is already approved. Reload.' using errcode='40001'; end if;
 if length(trim(coalesce(p_note,'')))<10 then raise exception 'Record how you checked the original bill and resolved its warnings.' using errcode='23514'; end if;
 lock table public.courier_shipments in share row exclusive mode;
 if jsonb_typeof(p_links)<>'array' or jsonb_typeof(p_deferrals)<>'array' then raise exception 'Invalid reconciliation.' using errcode='23514'; end if;
 if jsonb_array_length(p_links)<>jsonb_array_length(bill.invoice->'lines') or jsonb_array_length(p_links)=0 or (select count(distinct value->>'lineId') from jsonb_array_elements(p_links))<>jsonb_array_length(p_links) then raise exception 'Every bill line must have one unique dispatch match.' using errcode='23514'; end if;
 select sum((value->>'amount')::numeric) into amount from jsonb_array_elements(bill.invoice->'lines');
 charges=(bill.invoice->>'fuel')::numeric+(bill.invoice->>'cgst')::numeric+(bill.invoice->>'sgst')::numeric+(bill.invoice->>'igst')::numeric+(bill.invoice->>'other')::numeric+(bill.invoice->>'rounding')::numeric;
 if amount is null or charges is null or (bill.invoice->>'subtotal')::numeric is null or (bill.invoice->>'total')::numeric is null or amount<>(bill.invoice->>'subtotal')::numeric or amount+charges<>(bill.invoice->>'total')::numeric then raise exception 'Invoice totals do not balance.' using errcode='23514'; end if;
 if exists(select 1 from jsonb_array_elements(bill.invoice->'lines') l group by upper(regexp_replace(l->>'tracking','\s+','','g')) having count(*)>1) then raise exception 'Duplicate consignment on bill.' using errcode='23514'; end if;
 for item in select value from jsonb_array_elements(p_links) loop
  select value into line from jsonb_array_elements(bill.invoice->'lines') where value->>'id'=item->>'lineId';
  select * into ship from public.courier_shipments where id=(item->>'shipmentId')::uuid for update;
  if line is null or ship.id is null or ship.updated_at is distinct from (item->>'updatedAt')::timestamptz then raise exception 'Dispatch changed. Reload reconciliation.' using errcode='40001'; end if;
  if coalesce(line->>'tracking','')='' or coalesce(line->>'destination','')='' or line->>'amount' is null or upper(regexp_replace(ship.data->>'tracking','\s+','','g')) is distinct from upper(regexp_replace(line->>'tracking','\s+','','g')) or public.courier_company_key(ship.data->>'courier')<>bill.courier_key or ship.data->>'sent' is distinct from line->>'sent' or (line->>'sent')::date<(bill.invoice->>'periodFrom')::date or (line->>'sent')::date>(bill.invoice->>'periodTo')::date or (line->>'amount')::numeric<0 then raise exception 'Dispatch and bill line do not match.' using errcode='23514'; end if;
  dispatch_city := regexp_replace(coalesce(ship.data->>'city', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  dispatch_address := regexp_replace(coalesce(ship.data->>'address', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  invoice_destination_key := lower(regexp_replace(line->>'destination', '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  dispatch_destination_key := lower(dispatch_city);

  if bill.courier_key = 'professional' then
    dispatch_destination_key := coalesce(professional_destinations->>dispatch_destination_key, dispatch_destination_key);
    invoice_destination_key := coalesce(professional_destinations->>invoice_destination_key, invoice_destination_key);
  end if;

  if dispatch_destination_key <> '' and dispatch_destination_key <> invoice_destination_key then
    route_confirmation := line->'routeConfirmation';
    if (
      route_confirmation->>'shipmentId' = ship.id::text
      and route_confirmation->>'city' = dispatch_city
      and route_confirmation->>'address' = dispatch_address
      and length(regexp_replace(coalesce(route_confirmation->>'note', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 10
    ) is not true then
      raise exception 'Destination mismatch for consignment %.', line->>'tracking' using errcode='23514';
    end if;
  end if;
  if line->>'totalIncludingTax' is not null and ship.data->>'cost' is not null and (line->>'totalIncludingTax')::numeric<>(ship.data->>'cost')::numeric then raise exception 'GST-inclusive charge mismatch.' using errcode='23514'; end if;
  insert into public.courier_bill_links(bill_id,line_id,shipment_id,shipment_snapshot) values(p_id,item->>'lineId',ship.id,ship.data);
 end loop;
 -- Each remaining dispatch for this courier/period needs an explicit late-billing note.
 for ship in select * from public.courier_shipments s where public.courier_company_key(s.data->>'courier')=bill.courier_key and s.data->>'sent'>=bill.invoice->>'periodFrom' and s.data->>'sent'<=bill.invoice->>'periodTo' and not exists(select 1 from public.courier_bill_links l where l.shipment_id=s.id) loop
  select value into item from jsonb_array_elements(p_deferrals) where value->>'shipmentId'=ship.id::text;
  if item is null or length(trim(coalesce(item->>'reason','')))<10 then raise exception 'Record a reason for every dispatch absent from the bill.' using errcode='23514'; end if;
 end loop;
 for ship in select s.* from public.courier_shipments s join public.courier_bill_links l on l.shipment_id=s.id where l.bill_id=p_id loop
  update public.courier_shipments set data=data||jsonb_build_object('reconciledBillId',p_id,'reconciledInvoiceNumber',bill.invoice->>'invoiceNumber'),updated_at=clock_timestamp() where id=ship.id;
  insert into public.courier_audit(shipment_id,actor,previous_data,saved_data) values(ship.id,p_actor,ship.data,ship.data||jsonb_build_object('reconciledBillId',p_id,'reconciledInvoiceNumber',bill.invoice->>'invoiceNumber'));
 end loop;
 update public.courier_bills set status='approved',version=version+1,approved_by=p_actor,approved_at=clock_timestamp(),updated_at=clock_timestamp(),approval_snapshot=jsonb_build_object('invoice',invoice,'links',p_links,'deferredDispatches',p_deferrals,'reviewNote',trim(p_note)) where id=p_id returning * into saved;
 insert into public.courier_bill_events(bill_id,actor_id,action,previous_data,saved_data) values(p_id,p_actor,'approved',to_jsonb(bill),to_jsonb(saved));
 return p_id;
end $$;
