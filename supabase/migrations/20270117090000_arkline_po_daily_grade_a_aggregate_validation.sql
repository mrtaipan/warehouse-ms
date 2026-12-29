-- Validate reject details across the PO receipt and QC date, not by inspector task size.
begin;

create or replace function public.preview_arkline_po_daily_grade_a(p_task_ids uuid[])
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
      where d.arkline_qc_id = any(p_task_ids)
      and (d.grade is null or d.grade not in ('B', 'C') or nullif(btrim(d.size), '') is null)) then
      v_reason := 'Reject details must have a valid size and Grade B or C.';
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

revoke all on function public.preview_arkline_po_daily_grade_a(uuid[]) from public, anon;
grant execute on function public.preview_arkline_po_daily_grade_a(uuid[]) to authenticated;
notify pgrst, 'reload schema';
commit;
