-- Allocate outstanding Arkline loans directly from QC Receiving.
begin;

create or replace function public.list_arkline_reqc_loan_sources()
returns table(loan_id uuid, loan_number text, queue_ids uuid[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (
    public.reqc_has_permission('qc.receiving.view') or public.reqc_has_permission('qc.summary.view')
  ) then raise exception 'Not allowed to view Arkline Re-QC loans'; end if;

  return query
  with outstanding as (
    select i.request_item_id
    from public.warehouse_loan_items i
    where i.event_type in ('ISSUE', 'RECEIVE', 'CLOSE') and i.request_item_id is not null
    group by i.request_item_id
    having sum(case when i.event_type = 'ISSUE' then i.qty else -i.qty end) > 0
  ), available_loans as (
    select distinct r.loan_id from public.warehouse_loan_items r
    join outstanding o on o.request_item_id = r.id where r.event_type = 'REQUEST'
    union
    select distinct r.loan_id from public.reqc_queue q
    join public.warehouse_loan_items r on r.id = q.source_loan_receive_id
    where q.group_code = 'ARKLINE' and q.status <> 'CANCELLED'
  )
  select l.id, l.loan_number, coalesce(array_agg(q.id order by q.created_at, q.id)
    filter (where q.id is not null), array[]::uuid[])
  from public.warehouse_loans l join available_loans a on a.loan_id = l.id
  left join public.warehouse_loan_items r on r.loan_id = l.id and r.event_type = 'RECEIVE'
  left join public.reqc_queue q on q.source_loan_receive_id = r.id and q.group_code = 'ARKLINE' and q.status <> 'CANCELLED'
  where upper(l.group_code) = 'ARKLINE'
  group by l.id, l.loan_number order by l.loan_number desc;
end;
$$;

create or replace function public.list_arkline_loan_outstanding_items(p_loan_id uuid)
returns table(request_item_id uuid, sku_id text, item_name text, size text, available_qty bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (
    public.reqc_has_permission('qc.receiving.view') or public.reqc_has_permission('qc.summary.view')
  ) then raise exception 'Not allowed to view Arkline Re-QC loans'; end if;
  return query
  select r.id, r.sku_id, r.item_name, r.size,
    sum(case when i.event_type = 'ISSUE' then i.qty else -i.qty end)::bigint
  from public.warehouse_loan_items r
  join public.warehouse_loans l on l.id = r.loan_id and upper(l.group_code) = 'ARKLINE'
  join public.warehouse_loan_items i on i.request_item_id = r.id and i.event_type in ('ISSUE', 'RECEIVE', 'CLOSE')
  where r.loan_id = p_loan_id and r.event_type = 'REQUEST'
  group by r.id, r.sku_id, r.item_name, r.size
  having sum(case when i.event_type = 'ISSUE' then i.qty else -i.qty end) > 0
  order by r.item_name, r.size, r.id;
end;
$$;

create or replace function public.allocate_arkline_loan_reqc(p_request_item_id uuid, p_assigned_to text, p_qty integer)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.warehouse_loan_items%rowtype;
  v_loan public.warehouse_loans%rowtype;
  v_available bigint;
  v_category bigint;
  v_brand text;
  v_receipt uuid;
  v_queue uuid;
  v_task bigint;
  v_actor text;
begin
  if (select auth.uid()) is null or not public.reqc_has_permission('qc.receiving.add') then
    raise exception 'Not authorized to allocate Re-QC';
  end if;
  if p_qty is null or p_qty <= 0 or nullif(btrim(p_assigned_to), '') is null then
    raise exception 'Choose an inspector and a positive quantity';
  end if;
  select * into v_request from public.warehouse_loan_items
    where id = p_request_item_id and event_type = 'REQUEST' for update;
  if not found then raise exception 'Loan request item not found'; end if;
  select * into v_loan from public.warehouse_loans where id = v_request.loan_id for update;
  if not found or upper(v_loan.group_code) is distinct from 'ARKLINE' then
    raise exception 'Choose an Arkline loan';
  end if;
  select coalesce(sum(case when event_type = 'ISSUE' then qty else -qty end), 0)
  into v_available from public.warehouse_loan_items
  where request_item_id = v_request.id and event_type in ('ISSUE', 'RECEIVE', 'CLOSE');
  if p_qty > v_available then raise exception 'Quantity exceeds outstanding loan balance (%)', v_available; end if;
  select category_id, brand_code into v_category, v_brand from public.warehouse_loan_items
  where request_item_id = v_request.id and event_type = 'ISSUE' order by created_at desc limit 1;
  v_actor := coalesce((select auth.jwt())->>'email', (select auth.uid())::text);

  insert into public.warehouse_loan_items (
    loan_id, request_item_id, event_type, sku_id, item_name, size, category_id, brand_code,
    qty, destination_type, actor_id, actor_email
  ) values (
    v_loan.id, v_request.id, 'RECEIVE', v_request.sku_id, v_request.item_name, v_request.size,
    v_category, v_brand, p_qty, 'RE_QC', (select auth.uid()), v_actor
  ) returning id into v_receipt;

  insert into public.reqc_queue (
    sku_id, source_variant_code, item_name, size, category_id, brand_code, group_code,
    qty, status, notes, created_by, source_loan_receive_id
  ) values (
    v_request.sku_id, v_request.sku_id, v_request.item_name, v_request.size, v_category, v_brand,
    'ARKLINE', p_qty, 'WAITING_QC', 'Direct Re-QC from ' || v_loan.loan_number, v_actor, v_receipt
  ) returning id into v_queue;

  v_task := public.create_reqc_qc_task(v_queue, p_assigned_to, p_qty);
  perform public.warehouse_loan_refresh_status(v_loan.id);
  return v_task;
end;
$$;

create or replace function public.save_arkline_loan_reqc_plan(p_allocations jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_row jsonb;
  v_count integer := 0;
begin
  if (select auth.uid()) is null or not public.reqc_has_permission('qc.receiving.add') then
    raise exception 'Not authorized to allocate Re-QC';
  end if;
  if jsonb_typeof(p_allocations) is distinct from 'array' or jsonb_array_length(p_allocations) = 0 then
    raise exception 'Enter at least one allocation';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_allocations) e
    group by e->>'request_item_id' having count(*) > 1
  ) then raise exception 'Each loan item may appear only once in a QC plan'; end if;
  for v_row in select value from jsonb_array_elements(p_allocations)
    order by value->>'request_item_id'
  loop
    perform public.allocate_arkline_loan_reqc(
      (v_row->>'request_item_id')::uuid, v_row->>'inspector', (v_row->>'qty')::integer
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.list_arkline_reqc_loan_sources() from public, anon;
revoke all on function public.list_arkline_loan_outstanding_items(uuid) from public, anon;
revoke all on function public.allocate_arkline_loan_reqc(uuid, text, integer) from public, anon;
revoke all on function public.save_arkline_loan_reqc_plan(jsonb) from public, anon;
grant execute on function public.list_arkline_reqc_loan_sources() to authenticated;
grant execute on function public.list_arkline_loan_outstanding_items(uuid) to authenticated;
grant execute on function public.allocate_arkline_loan_reqc(uuid, text, integer) to authenticated;
grant execute on function public.save_arkline_loan_reqc_plan(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
