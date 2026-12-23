-- Recompute Re-QC pending qty from saved QC allocation; Grade A enters its own putaway queue.
begin;

drop function if exists public.arkline_po_storage_queue();
create function public.arkline_po_storage_queue()
returns table (
  arkline_po_item_id uuid,
  po_id text,
  sku text,
  item_name text,
  size text,
  qty bigint,
  receive_date date,
  created_at timestamptz,
  receipt_type text,
  receipt_group_id uuid,
  return_number text,
  qc_allocated_qty bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('storage.queue.view')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.view')
    or public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then
    raise exception 'Not allowed to read Arkline PO Storage Queue';
  end if;

  return query
  select receipt.arkline_po_item_id, item.po_id, upper(btrim(item.sku_induk)),
    item.nama_produk, receipt.size,
    sum(receipt.received_qty - receipt.storage_qty_stored)::bigint,
    max(receipt.receive_date), min(receipt.created_at),
    'INITIAL'::text, null::uuid, null::text, 0::bigint
  from public.arkline_po_item_receipts receipt
  join public.arkline_po_items item on item.id = receipt.arkline_po_item_id
  where receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
  group by receipt.arkline_po_item_id, item.po_id, item.sku_induk,
    item.nama_produk, receipt.size
  having sum(receipt.received_qty - receipt.storage_qty_stored) > 0

  union all

  select receipt.arkline_po_item_id, item.po_id, upper(btrim(item.sku_induk)),
    item.nama_produk, size_mix.size_label,
    greatest(
      sum(receipt.received_qty - receipt.storage_qty_stored) - coalesce(max(qc_allocated.qty), 0),
      0
    )::bigint,
    max(receipt.receive_date), min(receipt.created_at),
    'REWORK_RETURN'::text, receipt.receipt_group_id, batch.return_number,
    coalesce(max(qc_allocated.qty), 0)::bigint
  from public.arkline_po_item_receipts receipt
  join public.arkline_po_items item on item.id = receipt.arkline_po_item_id
  left join public.arkline_qc_return_batches batch on batch.id = receipt.source_return_batch_id
  left join lateral (
    select string_agg(format('%s (%s)', by_size.size, by_size.qty), ', ' order by by_size.size) as size_label
    from (
      select btrim(size_receipt.size) as size, sum(size_receipt.received_qty)::bigint as qty
      from public.arkline_po_item_receipts size_receipt
      where size_receipt.receipt_group_id = receipt.receipt_group_id
        and size_receipt.receipt_type = 'REWORK_RETURN'
      group by btrim(size_receipt.size)
    ) by_size
  ) size_mix on true
  left join lateral (
    select sum(task.allocated_qty)::bigint as qty
    from public.arkline_qc task
    where task.source_receipt_group_id = receipt.receipt_group_id
      and task.qc_type = 'RE_QC'
  ) qc_allocated on true
  where receipt.receipt_type = 'REWORK_RETURN'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not null
    and not exists (
      select 1 from public.arkline_reqc_grade_a_finalization_groups finalized
      where finalized.receipt_group_id = receipt.receipt_group_id
    )
  group by receipt.arkline_po_item_id, item.po_id, item.sku_induk,
    item.nama_produk, size_mix.size_label, receipt.receipt_group_id, batch.return_number
  having sum(receipt.received_qty - receipt.storage_qty_stored) > coalesce(max(qc_allocated.qty), 0);
end;
$$;

revoke all on function public.arkline_po_storage_queue() from public, anon;
grant execute on function public.arkline_po_storage_queue() to authenticated;

drop trigger if exists arkline_qc_storage_queue_broadcast on public.arkline_qc;
create trigger arkline_qc_storage_queue_broadcast
after insert or update or delete on public.arkline_qc
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:storage');

notify pgrst, 'reload schema';
commit;
