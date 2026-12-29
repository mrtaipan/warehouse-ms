-- Return the finalized Grade A size breakdown even after storage.
begin;

create or replace function public.list_arkline_po_daily_grade_a(p_item_id uuid)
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
  ), finalized_batches as (
    select distinct r.receive_date, (t.finished_at at time zone 'Asia/Jakarta')::date qc_date, f.finalization_id
    from public.arkline_po_qc_finalized_tasks f
    join public.arkline_qc t on t.id = f.qc_id
    join receipt_dates r on r.receipt_group_id = t.source_receipt_group_id
    where t.arkline_po_item_id = p_item_id and t.qc_type = 'INITIAL'
  ), finalized_sizes as (
    select b.receive_date, b.qc_date, q.size, sum(q.qty)::integer qty
    from finalized_batches b join public.arkline_reqc_grade_a_queue q on q.finalization_id = b.finalization_id
    group by 1, 2, 3
  )
  select coalesce(jsonb_agg(jsonb_build_object('receive_date', receive_date, 'qc_date', qc_date,
    'task_ids', coalesce(to_jsonb(pending_ids), '[]'::jsonb), 'finalized_qty', finalized_qty,
    'finalized_sizes', coalesce((select jsonb_agg(jsonb_build_object('size', s.size, 'qty', s.qty)
      order by array_position(array['XS','S','M','L','XL','XXL'], upper(s.size)) nulls last, s.size)
      from finalized_sizes s where s.receive_date = days.receive_date and s.qc_date = days.qc_date), '[]'::jsonb))
    order by receive_date, qc_date), '[]'::jsonb) into v_result from days;
  return v_result;
end;
$$;

revoke all on function public.list_arkline_po_daily_grade_a(uuid) from public, anon;
grant execute on function public.list_arkline_po_daily_grade_a(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
