-- Daily PO QC finalization. Legacy receipt-wide finalizations remain protected.
begin;

alter table public.arkline_reqc_grade_a_finalizations
  drop constraint if exists arkline_reqc_grade_a_finalizations_receipt_group_id_key;

create table public.arkline_po_qc_finalized_tasks (
  qc_id uuid primary key references public.arkline_qc(id) on delete restrict,
  finalization_id uuid not null references public.arkline_reqc_grade_a_finalizations(id) on delete restrict,
  qc_date date not null
);
alter table public.arkline_po_qc_finalized_tasks enable row level security;
revoke all on public.arkline_po_qc_finalized_tasks from public, anon, authenticated;

create function public.preview_arkline_po_daily_grade_a(p_task_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_item uuid;
  v_group uuid;
  v_day date;
  v_received date;
  v_po text;
  v_sku text;
  v_model text;
  v_count integer;
  v_qty integer;
  v_a integer;
  v_b integer;
  v_c integer;
  v_db integer;
  v_dc integer;
  v_sizes jsonb;
  v_reason text := '';
  v_adj record;
  v_from text;
  v_to text;
  v_n integer;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.summary.view') or public.reqc_has_permission('qc.confirmation.edit')
  ) then raise exception 'Not allowed to review Arkline QC Grade A'; end if;
  if p_task_ids is null or cardinality(p_task_ids) = 0
    or cardinality(p_task_ids) <> (select count(distinct id) from unnest(p_task_ids) id)
  then raise exception 'Select distinct QC tasks'; end if;

  select t.arkline_po_item_id, t.source_receipt_group_id, t.po_id, t.sku_induk,
    t.model_name, (t.finished_at at time zone 'Asia/Jakarta')::date
  into v_item, v_group, v_po, v_sku, v_model, v_day
  from public.arkline_qc t where t.id = p_task_ids[1];
  if v_item is null or v_group is null or v_day is null then
    raise exception 'QC task has no linked PO receipt or completion date';
  end if;

  select r.receive_date into v_received from public.arkline_po_item_receipts r
  where r.receipt_group_id = v_group and r.arkline_po_item_id = v_item
    and r.receipt_type = 'INITIAL' and r.storage_queue_eligible
  order by r.id limit 1;
  if v_received is null then raise exception 'No eligible PO receipt'; end if;

  select count(*)::integer, coalesce(sum(t.allocated_qty), 0)::integer,
    coalesce(sum(t.qty_a), 0)::integer, coalesce(sum(t.qty_b), 0)::integer,
    coalesce(sum(t.qty_c), 0)::integer
  into v_count, v_qty, v_a, v_b, v_c
  from public.arkline_qc t
  where t.id = any(p_task_ids) and t.qc_type = 'INITIAL' and t.status = 'done'
    and t.source_type = 'PO_RECEIPT_QUEUE' and t.arkline_po_item_id = v_item
    and t.finished_at is not null and (t.finished_at at time zone 'Asia/Jakarta')::date = v_day
    and nullif(btrim(t.source_size), '') is not null
    and not exists (select 1 from public.arkline_po_qc_finalized_tasks f where f.qc_id = t.id)
    and not exists (select 1 from public.arkline_reqc_grade_a_finalization_groups f
      where f.receipt_group_id = t.source_receipt_group_id)
    and exists (select 1 from public.arkline_po_item_receipts r
      where r.receipt_group_id = t.source_receipt_group_id and r.arkline_po_item_id = v_item
        and r.receipt_type = 'INITIAL' and r.storage_queue_eligible
        and r.receive_date = v_received and upper(btrim(r.size)) = upper(btrim(t.source_size)));
  if v_count <> cardinality(p_task_ids) then
    raise exception 'Tasks must be completed, unfinalized, and linked to the same PO and receipt/QC dates';
  end if;

  -- An adjustment is cycle-scoped. Never apply it to a subset of its cycle.
  for v_adj in
    select a.* from public.arkline_qc_reject_adjustments a
    where a.qc_cycle_id in (select t.qc_cycle_id from public.arkline_qc t where t.id = any(p_task_ids))
    order by a.created_at, a.id
  loop
    if exists (select 1 from public.arkline_qc t
      where t.qc_cycle_id = v_adj.qc_cycle_id and not (t.id = any(p_task_ids))) then
      v_reason := 'Adjustment spans tasks outside this QC batch; reconcile the cycle before finalizing.';
      exit;
    end if;
    v_n := abs(v_adj.qty);
    if v_adj.adjustment_type = 'transfer' then
      v_from := case when v_adj.qty < 0 then v_adj.to_grade else v_adj.from_grade end;
      v_to := case when v_adj.qty < 0 then v_adj.from_grade else v_adj.to_grade end;
      if v_from = 'A' then v_a := v_a - v_n;
      elsif v_from = 'B' then v_b := v_b - v_n;
      elsif v_from = 'C' then v_c := v_c - v_n; end if;
      if v_to = 'A' then v_a := v_a + v_n;
      elsif v_to = 'B' then v_b := v_b + v_n;
      elsif v_to = 'C' then v_c := v_c + v_n; end if;
    elsif v_adj.adjustment_type = 'inspector_data_error' then
      if v_adj.affected_grade = 'A' then v_a := v_a - v_adj.qty;
      elsif v_adj.affected_grade = 'B' then v_b := v_b - v_adj.qty;
      elsif v_adj.affected_grade = 'C' then v_c := v_c - v_adj.qty; end if;
    else
      v_reason := 'Unsupported adjustment type; reconcile before finalizing.';
      exit;
    end if;
  end loop;

  select coalesce(sum(d.qty) filter (where d.grade = 'B'), 0)::integer,
    coalesce(sum(d.qty) filter (where d.grade = 'C'), 0)::integer
  into v_db, v_dc from public.arkline_qc_reject_details d where d.arkline_qc_id = any(p_task_ids);

  with allocated as (
    select upper(btrim(t.source_size)) size, sum(t.allocated_qty)::integer qty
    from public.arkline_qc t where t.id = any(p_task_ids) group by 1
  ), rejected as (
    select upper(btrim(d.size)) size, sum(d.qty)::integer qty
    from public.arkline_qc_reject_details d where d.arkline_qc_id = any(p_task_ids) group by 1
  ), sizes as (
    select coalesce(a.size, d.size) size, coalesce(a.qty, 0) allocated,
      coalesce(d.qty, 0) rejected, coalesce(a.qty, 0) - coalesce(d.qty, 0) grade_a
    from allocated a full join rejected d using (size)
  )
  select coalesce(jsonb_agg(jsonb_build_object('size', size, 'received_qty', allocated,
    'rejected_qty', rejected, 'qty_a', grade_a) order by size), '[]'::jsonb)
  into v_sizes from sizes;

  if v_reason = '' then
    if exists (select 1 from public.arkline_qc t where t.id = any(p_task_ids)
      and coalesce(t.qty_a, 0) + coalesce(t.qty_b, 0) + coalesce(t.qty_c, 0) <> t.allocated_qty) then
      v_reason := 'Each QC task must be fully graded.';
    elsif exists (select 1 from public.arkline_qc_reject_details d
      join public.arkline_qc t on t.id = d.arkline_qc_id where t.id = any(p_task_ids)
      and (d.grade not in ('B', 'C') or d.size is null or upper(btrim(d.size)) <> upper(btrim(t.source_size)))) then
      v_reason := 'Reject detail size or grade does not match its QC task.';
    elsif least(v_a, v_b, v_c) < 0 or v_a + v_b + v_c <> v_qty then
      v_reason := 'Adjusted grades must match the allocated QC quantity.';
    elsif v_db <> v_b or v_dc <> v_c then
      v_reason := 'Reject details must match Grade B and C.';
    elsif exists (select 1 from jsonb_array_elements(v_sizes) s where (s->>'qty_a')::integer < 0) then
      v_reason := 'Reject quantity exceeds allocated quantity for a size.';
    elsif (select coalesce(sum((s->>'qty_a')::integer), 0) from jsonb_array_elements(v_sizes) s) <> v_a then
      v_reason := 'Grade A by size does not match the graded total.';
    end if;
  end if;

  return jsonb_build_object('task_ids', p_task_ids, 'arkline_po_item_id', v_item,
    'receipt_group_id', v_group, 'receive_date', v_received, 'qc_date', v_day,
    'received_qty', v_qty, 'grade_a_qty', v_a, 'grade_b_qty', v_b, 'grade_c_qty', v_c,
    'reject_detail_qty', v_db + v_dc, 'sizes', v_sizes, 'ready', v_reason = '', 'reason', v_reason);
end;
$$;

create function public.list_arkline_po_daily_grade_a(p_item_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_result jsonb;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.summary.view') or public.reqc_has_permission('qc.confirmation.edit')
  ) then raise exception 'Not allowed to review Arkline QC Grade A'; end if;
  with receipt_dates as (
    select r.receipt_group_id, min(r.receive_date) receive_date
    from public.arkline_po_item_receipts r where r.arkline_po_item_id = p_item_id
      and r.receipt_type = 'INITIAL' and r.storage_queue_eligible
    group by r.receipt_group_id having count(distinct r.receive_date) = 1
  ), days as (
    select r.receive_date, (t.finished_at at time zone 'Asia/Jakarta')::date qc_date,
      array_agg(t.id order by t.id) filter (where f.qc_id is null and g.receipt_group_id is null) pending_ids,
      coalesce(sum(t.allocated_qty) filter (where f.qc_id is not null or g.receipt_group_id is not null), 0) finalized_qty
    from public.arkline_qc t join receipt_dates r on r.receipt_group_id = t.source_receipt_group_id
    left join public.arkline_po_qc_finalized_tasks f on f.qc_id = t.id
    left join public.arkline_reqc_grade_a_finalization_groups g on g.receipt_group_id = t.source_receipt_group_id
    where t.arkline_po_item_id = p_item_id and t.qc_type = 'INITIAL'
      and t.source_type = 'PO_RECEIPT_QUEUE' and t.status = 'done' and t.finished_at is not null
    group by 1, 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('receive_date', receive_date, 'qc_date', qc_date,
    'task_ids', coalesce(to_jsonb(pending_ids), '[]'::jsonb), 'finalized_qty', finalized_qty)
    order by receive_date, qc_date), '[]'::jsonb) into v_result from days;
  return v_result;
end;
$$;

create function public.finalize_arkline_po_daily_grade_a(p_task_ids uuid[], p_size_allocation jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_preview jsonb;
  v_id uuid;
  v_total integer;
  v_bad boolean;
begin
  if auth.uid() is null or not public.reqc_has_permission('qc.confirmation.edit') then
    raise exception 'Not allowed to finalize Arkline QC Grade A';
  end if;
  if p_task_ids is null or cardinality(p_task_ids) = 0 then raise exception 'Select QC tasks'; end if;
  -- Serialize with edits to tasks, reject details and cycle adjustments.
  perform 1 from public.arkline_qc t
  where t.qc_cycle_id in (select q.qc_cycle_id from public.arkline_qc q where q.id = any(p_task_ids))
  order by t.id for update;
  v_preview := public.preview_arkline_po_daily_grade_a(p_task_ids);
  if not (v_preview->>'ready')::boolean then raise exception '%', v_preview->>'reason'; end if;
  if jsonb_typeof(p_size_allocation) is distinct from 'array' then raise exception 'Enter Grade A by size'; end if;
  select coalesce(sum((s->>'qty')::integer), 0)::integer,
    coalesce(bool_or(jsonb_typeof(s) <> 'object' or nullif(btrim(s->>'size'), '') is null
      or coalesce((s->>'qty')::integer, -1) < 0), false)
  into v_total, v_bad from jsonb_array_elements(p_size_allocation) s;
  if v_bad or v_total <> (v_preview->>'grade_a_qty')::integer then
    raise exception 'Grade A size quantities must match Grade A total';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_size_allocation) s
    group by upper(btrim(s->>'size')) having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_size_allocation) s
    where not exists (select 1 from jsonb_array_elements(v_preview->'sizes') z
      where upper(btrim(z->>'size')) = upper(btrim(s->>'size'))
        and (s->>'qty')::integer <= (z->>'qty_a')::integer)
  ) then raise exception 'Grade A exceeds the verified quantity for a size'; end if;

  insert into public.arkline_reqc_grade_a_finalizations (
    receipt_group_id, arkline_po_item_id, po_id, sku_induk, model_name, received_qty,
    grade_a_qty, grade_b_qty, grade_c_qty, finalized_by, workflow_type
  )
  select (v_preview->>'receipt_group_id')::uuid, i.id, i.po_id, i.sku_induk, i.nama_produk,
    (v_preview->>'received_qty')::integer, (v_preview->>'grade_a_qty')::integer,
    (v_preview->>'grade_b_qty')::integer, (v_preview->>'grade_c_qty')::integer,
    coalesce(auth.jwt()->>'email', auth.uid()::text), 'INITIAL_QC'
  from public.arkline_po_items i where i.id = (v_preview->>'arkline_po_item_id')::uuid
  returning id into v_id;

  insert into public.arkline_po_qc_finalized_tasks(qc_id, finalization_id, qc_date)
  select id, v_id, (v_preview->>'qc_date')::date from unnest(p_task_ids) id;
  insert into public.arkline_reqc_grade_a_queue(finalization_id, size, qty)
  select v_id, upper(btrim(s->>'size')), (s->>'qty')::integer
  from jsonb_array_elements(p_size_allocation) s where (s->>'qty')::integer > 0;
  return v_id;
end;
$$;

create function public.guard_daily_arkline_po_finalization()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_cycle uuid; v_ids uuid[];
begin
  if tg_table_name = 'arkline_qc' then
    if (tg_op <> 'INSERT' and exists (
      select 1 from public.arkline_po_qc_finalized_tasks where qc_id = old.id
    )) or (tg_op = 'INSERT' and exists (
      select 1 from public.arkline_po_qc_finalized_tasks f
      join public.arkline_qc t on t.id = f.qc_id where t.qc_cycle_id = new.qc_cycle_id
    )) then raise exception 'This QC task or cycle has already been finalized'; end if;
  elsif tg_table_name = 'arkline_po_item_receipts' then
    if tg_op = 'UPDATE' and
      (to_jsonb(new) - 'storage_qty_stored' - 'updated_at') =
      (to_jsonb(old) - 'storage_qty_stored' - 'updated_at') then return new; end if;
    if exists (
      select 1 from public.arkline_po_qc_finalized_tasks f
      join public.arkline_qc t on t.id = f.qc_id
      where (tg_op <> 'INSERT' and t.source_receipt_group_id = old.receipt_group_id)
        or (tg_op <> 'DELETE' and t.source_receipt_group_id = new.receipt_group_id)
    ) then raise exception 'Receipt contains finalized QC tasks'; end if;
  elsif tg_table_name = 'arkline_qc_reject_details' then
    v_ids := array[case when tg_op <> 'INSERT' then old.arkline_qc_id end,
      case when tg_op <> 'DELETE' then new.arkline_qc_id end];
    perform 1 from public.arkline_qc where id = any(v_ids) order by id for update;
    if exists (select 1 from public.arkline_po_qc_finalized_tasks where qc_id = any(v_ids)) then
      raise exception 'Reject detail belongs to a finalized QC task';
    end if;
  elsif tg_table_name = 'arkline_qc_reject_adjustments' then
    v_ids := array[case when tg_op <> 'INSERT' then old.qc_cycle_id end,
      case when tg_op <> 'DELETE' then new.qc_cycle_id end];
    perform 1 from public.arkline_qc where qc_cycle_id = any(v_ids) order by id for update;
    if exists (select 1 from public.arkline_po_qc_finalized_tasks f
      join public.arkline_qc t on t.id = f.qc_id where t.qc_cycle_id = any(v_ids)) then
      raise exception 'Adjustment cycle contains finalized QC tasks';
    end if;
  elsif tg_table_name = 'arkline_reqc_grade_a_finalization_groups' then
    if tg_op <> 'DELETE' and exists (
      select 1 from public.arkline_po_qc_finalized_tasks f join public.arkline_qc t on t.id = f.qc_id
      where t.source_receipt_group_id = new.receipt_group_id
    ) then raise exception 'Receipt already contains daily finalized tasks'; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger arkline_po_daily_task_guard before insert or update or delete on public.arkline_qc
for each row execute function public.guard_daily_arkline_po_finalization();
create trigger arkline_po_daily_receipt_guard before insert or update or delete on public.arkline_po_item_receipts
for each row execute function public.guard_daily_arkline_po_finalization();
create trigger arkline_po_daily_detail_guard before insert or update or delete on public.arkline_qc_reject_details
for each row execute function public.guard_daily_arkline_po_finalization();
create trigger arkline_po_daily_adjustment_guard before insert or update or delete on public.arkline_qc_reject_adjustments
for each row execute function public.guard_daily_arkline_po_finalization();
create trigger arkline_po_daily_legacy_guard before insert or update on public.arkline_reqc_grade_a_finalization_groups
for each row execute function public.guard_daily_arkline_po_finalization();

revoke all on function public.preview_arkline_po_daily_grade_a(uuid[]) from public, anon;
revoke all on function public.list_arkline_po_daily_grade_a(uuid) from public, anon;
revoke all on function public.finalize_arkline_po_daily_grade_a(uuid[], jsonb) from public, anon;
revoke all on function public.guard_daily_arkline_po_finalization() from public, anon, authenticated;
grant execute on function public.preview_arkline_po_daily_grade_a(uuid[]) to authenticated;
grant execute on function public.list_arkline_po_daily_grade_a(uuid) to authenticated;
grant execute on function public.finalize_arkline_po_daily_grade_a(uuid[], jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
