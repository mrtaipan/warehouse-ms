-- Standalone Arkline PO putaway support. QC allocation is managed separately.
begin;

alter table public.arkline_po_item_receipts
  add column if not exists storage_qty_stored integer not null default 0,
  add column if not exists storage_queue_eligible boolean not null default false;
alter table public.arkline_po_item_receipts
  alter column storage_queue_eligible set default true;
alter table public.warehouse_storage
  add column if not exists source_arkline_po_item_receipt_id uuid
  references public.arkline_po_item_receipts(id) on delete restrict;
alter table public.warehouse_storage_movements
  add column if not exists source_arkline_po_item_receipt_id uuid
  references public.arkline_po_item_receipts(id) on delete restrict;

CREATE OR REPLACE FUNCTION public.arkline_po_storage_queue()
 RETURNS TABLE(arkline_po_item_id uuid, po_id text, sku text, item_name text, size text, qty bigint, receive_date date, created_at timestamp with time zone, receipt_type text, receipt_group_id uuid, return_number text, qc_allocated_qty bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    item.nama_produk, btrim(receipt.size),
    greatest(sum(receipt.received_qty - receipt.storage_qty_stored) - coalesce(max(qc_allocated.qty), 0), 0)::bigint,
    max(receipt.receive_date), min(receipt.created_at),
    'INITIAL'::text, receipt.receipt_group_id, null::text,
    coalesce(max(qc_allocated.qty), 0)::bigint
  from public.arkline_po_item_receipts receipt
  join public.arkline_po_items item on item.id = receipt.arkline_po_item_id
  left join lateral (
    select sum(task.allocated_qty)::bigint as qty
    from public.arkline_qc task
    where task.qc_type = 'INITIAL'
      and task.arkline_po_item_id = receipt.arkline_po_item_id
      and task.source_type = 'PO_RECEIPT_QUEUE'
      and task.source_receipt_group_id = receipt.receipt_group_id
      and upper(btrim(task.source_size)) = upper(btrim(receipt.size))
  ) qc_allocated on true
  where receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not null
  group by receipt.arkline_po_item_id, item.po_id, item.sku_induk,
    item.nama_produk, btrim(receipt.size), receipt.receipt_group_id
  having sum(receipt.received_qty - receipt.storage_qty_stored) > coalesce(max(qc_allocated.qty), 0)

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
$function$;

CREATE OR REPLACE FUNCTION public.store_arkline_po_receipt_qty(p_arkline_po_item_id uuid, p_size text, p_rack_location_id bigint, p_qty integer, p_notes text DEFAULT NULL::text, p_receipt_group_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item public.arkline_po_items%rowtype;
  v_location public.dir_rack_locations%rowtype;
  v_receipt public.arkline_po_item_receipts%rowtype;
  v_sku text;
  v_name text;
  v_size text := btrim(coalesce(p_size, ''));
  v_remaining integer;
  v_available integer;
  v_take integer;
  v_storage_id bigint;
  v_actor text := coalesce(auth.jwt()->>'email', auth.uid()::text);
  v_location_label text;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then
    raise exception 'Not allowed to store Arkline PO receipt items';
  end if;
  if p_qty is null or p_qty <= 0 or v_size = '' or p_receipt_group_id is null then
    raise exception 'Choose a receipt group and size, then enter a positive whole-number quantity';
  end if;
  if length(coalesce(p_notes, '')) > 500 then
    raise exception 'Notes cannot exceed 500 characters';
  end if;
  select * into v_item from public.arkline_po_items where id = p_arkline_po_item_id for update;
  if not found then raise exception 'Arkline PO item was not found'; end if;
  v_sku := upper(btrim(v_item.sku_induk));
  v_name := btrim(v_item.nama_produk);

  select * into v_location from public.dir_rack_locations where id = p_rack_location_id;
  if not found or upper(coalesce(v_location.group_code, '')) <> 'ARKLINE'
    or not (upper(coalesce(v_location.location_type, '')) = 'PALLET'
      or (upper(coalesce(v_location.location_type, '')) = 'SHELVING' and v_location.is_picking_shelf is false)) then
    raise exception 'Choose an Arkline pallet or reserve shelving location';
  end if;

  perform 1 from public.arkline_po_item_receipts receipt
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL' and receipt.storage_queue_eligible
    and receipt.receipt_group_id = p_receipt_group_id
    and upper(btrim(receipt.size)) = upper(v_size)
  order by receipt.receive_date, receipt.created_at, receipt.id for update;

  select coalesce(sum(receipt.received_qty - receipt.storage_qty_stored), 0)::integer
      - coalesce((select sum(task.allocated_qty)::integer from public.arkline_qc task
        where task.qc_type = 'INITIAL' and task.arkline_po_item_id = p_arkline_po_item_id
          and task.source_type = 'PO_RECEIPT_QUEUE'
          and task.source_receipt_group_id = p_receipt_group_id
          and upper(btrim(task.source_size)) = upper(v_size)), 0)
  into v_available from public.arkline_po_item_receipts receipt
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL' and receipt.storage_queue_eligible
    and receipt.receipt_group_id = p_receipt_group_id
    and upper(btrim(receipt.size)) = upper(v_size);
  if v_available < p_qty then
    raise exception 'Only % pcs remain in Arkline PO Receipt for size %', v_available, v_size;
  end if;

  v_remaining := p_qty;
  v_location_label := concat_ws(' / ', v_location.location_type, v_location.location_id,
    v_location.location_code, nullif(v_location.sub_location, ''));
  for v_receipt in
    select * from public.arkline_po_item_receipts receipt
    where receipt.arkline_po_item_id = p_arkline_po_item_id
      and receipt.receipt_type = 'INITIAL' and receipt.storage_queue_eligible
      and receipt.receipt_group_id = p_receipt_group_id
      and upper(btrim(receipt.size)) = upper(v_size)
      and receipt.storage_qty_stored < receipt.received_qty
    order by receipt.receive_date, receipt.created_at, receipt.id for update
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_receipt.received_qty - v_receipt.storage_qty_stored);
    update public.arkline_po_item_receipts
    set storage_qty_stored = storage_qty_stored + v_take where id = v_receipt.id;
    insert into public.warehouse_storage (
      rack_location_id, source_arkline_po_item_receipt_id, sku_id,
      source_variant_code, item_name, size, qty, brand_code, notes, updated_by
    ) values (
      p_rack_location_id, v_receipt.id, v_sku, v_sku, v_name, v_size,
      v_take, 'ARKLINE', concat_ws(' | ', 'Stored from Arkline PO Receipt ' || v_receipt.po_id,
        nullif(btrim(p_notes), '')), v_actor
    ) returning id into v_storage_id;
    insert into public.warehouse_storage_movements (
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by,
      source_arkline_po_item_receipt_id
    ) values (
      v_storage_id, 'STORE_QUEUE', v_take, 'Arkline PO Receipt / ' || v_receipt.po_id,
      v_location_label, v_name, v_size, v_sku, v_actor, v_receipt.id
    );
    v_remaining := v_remaining - v_take;
  end loop;
  return jsonb_build_object('stored_qty', p_qty, 'remaining_qty', v_available - p_qty,
    'sku', v_sku, 'item_name', v_name, 'size', v_size);
end;
$function$;

revoke all on function public.arkline_po_storage_queue() from public, anon;
grant execute on function public.arkline_po_storage_queue() to authenticated;
revoke all on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid) from public, anon;
grant execute on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
