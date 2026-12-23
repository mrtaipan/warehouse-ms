begin;

alter table public.warehouse_storage
  add column if not exists source_arkline_po_item_receipt_id uuid
  references public.arkline_po_item_receipts(id) on delete restrict;

create index if not exists warehouse_storage_arkline_po_receipt_source_idx
  on public.warehouse_storage(source_arkline_po_item_receipt_id)
  where source_arkline_po_item_receipt_id is not null;

create or replace function public.validate_warehouse_storage_arkline_po_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt public.arkline_po_item_receipts%rowtype;
  v_sku text;
begin
  if tg_op = 'UPDATE'
    and old.source_arkline_po_item_receipt_id is not null
    and new.source_arkline_po_item_receipt_id is distinct from old.source_arkline_po_item_receipt_id then
    raise exception 'Arkline PO receipt origin cannot be changed or removed from warehouse stock';
  end if;
  if new.source_arkline_po_item_receipt_id is null then return new; end if;

  select receipt.* into v_receipt
  from public.arkline_po_item_receipts receipt
  where receipt.id = new.source_arkline_po_item_receipt_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible;
  if not found then raise exception 'Choose an eligible initial PO receipt as stock origin'; end if;
  v_sku := upper(btrim(v_receipt.sku_induk));

  if upper(btrim(coalesce(nullif(new.sku_id, ''), new.source_variant_code, ''))) <> v_sku
    or upper(btrim(coalesce(new.size, ''))) <> upper(btrim(v_receipt.size))
    or upper(coalesce(new.brand_code, '')) not in ('ARK', 'ARKLINE') then
    raise exception 'Warehouse stock identity must match its Arkline PO receipt origin';
  end if;
  return new;
end;
$$;

drop trigger if exists warehouse_storage_validate_arkline_po_source on public.warehouse_storage;
create trigger warehouse_storage_validate_arkline_po_source
before insert or update on public.warehouse_storage
for each row execute function public.validate_warehouse_storage_arkline_po_source();
revoke all on function public.validate_warehouse_storage_arkline_po_source() from public, anon, authenticated;

create or replace function public.require_arkline_po_qc_source()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.qc_type = 'INITIAL'
    and new.arkline_po_item_id is not null
    and new.source_type is null then
    raise exception 'QC for a PO item requires a received PO receipt or a pallet linked to that PO';
  end if;
  return new;
end;
$$;

drop trigger if exists arkline_qc_require_po_source on public.arkline_qc;
create trigger arkline_qc_require_po_source
before insert on public.arkline_qc
for each row execute function public.require_arkline_po_qc_source();
revoke all on function public.require_arkline_po_qc_source() from public, anon, authenticated;

create or replace function public.arkline_po_qc_received_items(p_po_id text)
returns table (arkline_po_item_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.receiving.view')
    or public.reqc_has_permission('qc.receiving.add')
    or public.reqc_has_permission('qc.receiving.edit')
  ) then
    raise exception 'Not allowed to view received Arkline PO items';
  end if;

  return query
  select distinct item.id
  from public.arkline_po_items item
  join public.arkline_po_item_receipts receipt on receipt.arkline_po_item_id = item.id
  where upper(btrim(item.po_id)) = upper(btrim(p_po_id))
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.received_qty > 0
  order by item.id;
end;
$$;
revoke all on function public.arkline_po_qc_received_items(text) from public, anon;
grant execute on function public.arkline_po_qc_received_items(text) to authenticated;

create or replace function public.arkline_po_qc_sources(p_arkline_po_item_id uuid)
returns table (
  source_key text,
  source_type text,
  receipt_group_id uuid,
  rack_location_id bigint,
  size text,
  qty bigint,
  source_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sku text;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.receiving.view')
    or public.reqc_has_permission('qc.receiving.add')
    or public.reqc_has_permission('qc.receiving.edit')
  ) then
    raise exception 'Not allowed to view Arkline PO QC sources';
  end if;

  select upper(btrim(item.sku_induk)) into v_sku
  from public.arkline_po_items item
  where item.id = p_arkline_po_item_id;
  if v_sku is null then raise exception 'PO item was not found'; end if;

  return query
  select concat('PO:', receipt.receipt_group_id, ':', upper(btrim(receipt.size))),
    'PO_RECEIPT_QUEUE'::text, receipt.receipt_group_id, null::bigint,
    btrim(receipt.size),
    (sum(receipt.received_qty - receipt.storage_qty_stored) - coalesce(max(allocated.qty), 0))::bigint,
    concat('Storage Queue · ', receipt.po_id, ' · ', coalesce(max(receipt.receive_date)::text, '-'), ' · ', btrim(receipt.size))
  from public.arkline_po_item_receipts receipt
  left join lateral (
    select sum(task.allocated_qty)::bigint as qty
    from public.arkline_qc task
    where task.qc_type = 'INITIAL'
      and task.arkline_po_item_id = receipt.arkline_po_item_id
      and task.source_type = 'PO_RECEIPT_QUEUE'
      and task.source_receipt_group_id = receipt.receipt_group_id
      and upper(btrim(task.source_size)) = upper(btrim(receipt.size))
  ) allocated on true
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not null
  group by receipt.receipt_group_id, receipt.po_id, upper(btrim(receipt.size)), btrim(receipt.size)
  having sum(receipt.received_qty - receipt.storage_qty_stored) > coalesce(max(allocated.qty), 0)
    or coalesce(max(allocated.qty), 0) > 0

  union all

  select concat('LOC:', stock.rack_location_id, ':', receipt.receipt_group_id, ':', upper(btrim(receipt.size))),
    'WAREHOUSE_LOCATION'::text, receipt.receipt_group_id, stock.rack_location_id,
    btrim(receipt.size), sum(stock.qty)::bigint,
    concat('Pallet · ', receipt.po_id, ' · ', concat_ws(' / ', rack.location_id, rack.location_code, nullif(rack.sub_location, '')), ' · ', btrim(receipt.size))
  from public.warehouse_storage stock
  join public.arkline_po_item_receipts receipt
    on receipt.id = stock.source_arkline_po_item_receipt_id
  join public.dir_rack_locations rack on rack.id = stock.rack_location_id
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and upper(coalesce(rack.group_code, '')) = 'ARKLINE'
    and upper(coalesce(rack.location_type, '')) = 'PALLET'
    and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
    and upper(btrim(coalesce(stock.size, ''))) = upper(btrim(receipt.size))
    and (stock.qty > 0 or exists (
      select 1 from public.arkline_qc task
      where task.arkline_po_item_id = p_arkline_po_item_id
        and task.qc_type = 'INITIAL'
        and task.source_type = 'WAREHOUSE_LOCATION'
        and task.source_receipt_group_id = receipt.receipt_group_id
        and task.source_rack_location_id = stock.rack_location_id
        and upper(btrim(task.source_size)) = upper(btrim(receipt.size))
        and task.status = 'queued'
    ))
  group by stock.rack_location_id, rack.location_id, rack.location_code,
    rack.sub_location, receipt.receipt_group_id, receipt.po_id,
    upper(btrim(receipt.size)), btrim(receipt.size)
  order by 7;
end;
$$;
revoke all on function public.arkline_po_qc_sources(uuid) from public, anon;
grant execute on function public.arkline_po_qc_sources(uuid) to authenticated;

create or replace function public.sync_arkline_qc_source_inventory()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_source_changed boolean := false;
  v_sku text;
  v_capacity integer;
  v_allocated integer;
  v_remaining integer;
  v_take integer;
  v_stock record;
  v_location_label text;
  v_actor text := coalesce(auth.jwt()->>'email', auth.uid()::text);
begin
  if tg_op = 'UPDATE' then
    v_old_source_changed := row(
      old.source_type, old.source_receipt_group_id, old.source_size,
      old.source_rack_location_id, old.allocated_qty
    ) is distinct from row(
      new.source_type, new.source_receipt_group_id, new.source_size,
      new.source_rack_location_id, new.allocated_qty
    );
    if not v_old_source_changed then return new; end if;
    if old.status <> 'queued' then
      raise exception 'QC source and allocated qty cannot change after inspection starts';
    end if;
  elsif tg_op = 'DELETE' then
    if old.status <> 'queued' and (
      old.source_type is not null or exists (
        select 1 from public.arkline_qc_source_inventory_allocations allocation where allocation.qc_id = old.id
      )
    ) then
      raise exception 'A started QC task cannot be deleted; reverse it through QC workflow';
    end if;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    for v_stock in
      select allocation.warehouse_storage_id, allocation.qty, stock.rack_location_id,
        stock.item_name, stock.size, stock.sku_id, rack.location_type,
        rack.location_id, rack.location_code, rack.sub_location
      from public.arkline_qc_source_inventory_allocations allocation
      join public.warehouse_storage stock on stock.id = allocation.warehouse_storage_id
      join public.dir_rack_locations rack on rack.id = stock.rack_location_id
      where allocation.qc_id = old.id
      for update of stock
    loop
      update public.warehouse_storage
      set qty = qty + v_stock.qty, updated_by = v_actor, updated_at = now()
      where id = v_stock.warehouse_storage_id;
      insert into public.warehouse_storage_movements (
        warehouse_storage_id, movement_type, qty, from_location_label,
        to_location_label, item_name, size, sku_id, created_by, source_arkline_qc_id
      ) values (
        v_stock.warehouse_storage_id, 'QC_ALLOCATION_IN', v_stock.qty,
        'QC Allocation',
        concat_ws(' / ', v_stock.location_type, v_stock.location_id,
          v_stock.location_code, nullif(v_stock.sub_location, '')),
        v_stock.item_name, v_stock.size, v_stock.sku_id, v_actor, old.id
      );
    end loop;
    delete from public.arkline_qc_source_inventory_allocations where qc_id = old.id;
    if tg_op = 'DELETE' then return old; end if;
  end if;

  if new.source_type is null then return new; end if;
  if auth.uid() is null or not public.reqc_has_permission('qc.receiving.edit') then
    raise exception 'Not allowed to allocate Arkline QC stock sources';
  end if;
  if new.qc_type <> 'INITIAL' or new.arkline_po_item_id is null
    or new.source_size is null or btrim(new.source_size) = ''
    or new.allocated_qty <= 0 then
    raise exception 'Choose a valid PO QC source, size, and positive quantity';
  end if;

  if new.source_type = 'PO_RECEIPT_QUEUE' then
    if new.source_receipt_group_id is null or new.source_rack_location_id is not null then
      raise exception 'Choose a PO receipt queue source';
    end if;
    perform 1
    from public.arkline_po_item_receipts receipt
    where receipt.receipt_group_id = new.source_receipt_group_id
      and receipt.arkline_po_item_id = new.arkline_po_item_id
      and receipt.receipt_type = 'INITIAL'
      and receipt.storage_queue_eligible
      and upper(btrim(receipt.size)) = upper(btrim(new.source_size))
    order by receipt.id
    for update;
    select coalesce(sum(receipt.received_qty - receipt.storage_qty_stored), 0)::integer
    into v_capacity
    from public.arkline_po_item_receipts receipt
    where receipt.receipt_group_id = new.source_receipt_group_id
      and receipt.arkline_po_item_id = new.arkline_po_item_id
      and receipt.receipt_type = 'INITIAL'
      and receipt.storage_queue_eligible
      and upper(btrim(receipt.size)) = upper(btrim(new.source_size));
    select coalesce(sum(task.allocated_qty), 0)::integer
    into v_allocated
    from public.arkline_qc task
    where task.id <> new.id
      and task.arkline_po_item_id = new.arkline_po_item_id
      and task.qc_type = 'INITIAL'
      and task.source_type = 'PO_RECEIPT_QUEUE'
      and task.source_receipt_group_id = new.source_receipt_group_id
      and upper(btrim(task.source_size)) = upper(btrim(new.source_size));
    if v_capacity <= 0 or v_allocated + new.allocated_qty > v_capacity then
      raise exception 'QC allocation exceeds the remaining PO receipt queue qty (%)', greatest(v_capacity - v_allocated, 0);
    end if;
    return new;
  end if;

  if new.source_type <> 'WAREHOUSE_LOCATION'
    or new.source_receipt_group_id is null
    or new.source_rack_location_id is null then
    raise exception 'Choose a pallet linked to a received PO group';
  end if;

  select upper(btrim(item.sku_induk)) into v_sku
  from public.arkline_po_items item
  where item.id = new.arkline_po_item_id;
  if v_sku is null then raise exception 'PO item SKU was not found'; end if;

  select concat_ws(' / ', rack.location_type, rack.location_id,
    rack.location_code, nullif(rack.sub_location, ''))
  into v_location_label
  from public.dir_rack_locations rack
  where rack.id = new.source_rack_location_id
    and upper(coalesce(rack.group_code, '')) = 'ARKLINE'
    and upper(coalesce(rack.location_type, '')) = 'PALLET';
  if v_location_label is null then raise exception 'Choose an Arkline pallet location'; end if;

  select coalesce(sum(stock.qty), 0)::integer into v_capacity
  from public.warehouse_storage stock
  join public.arkline_po_item_receipts receipt
    on receipt.id = stock.source_arkline_po_item_receipt_id
  where stock.rack_location_id = new.source_rack_location_id
    and receipt.arkline_po_item_id = new.arkline_po_item_id
    and receipt.receipt_group_id = new.source_receipt_group_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
    and upper(btrim(coalesce(stock.size, ''))) = upper(btrim(new.source_size))
    and upper(btrim(receipt.size)) = upper(btrim(new.source_size))
    and stock.qty > 0;
  if v_capacity < new.allocated_qty then
    raise exception 'Only % pcs of this PO-linked SKU and size are available at the selected pallet', v_capacity;
  end if;

  v_remaining := new.allocated_qty;
  for v_stock in
    select stock.id, stock.qty, stock.item_name, stock.size, stock.sku_id,
      rack.location_type, rack.location_id, rack.location_code, rack.sub_location
    from public.warehouse_storage stock
    join public.arkline_po_item_receipts receipt
      on receipt.id = stock.source_arkline_po_item_receipt_id
    join public.dir_rack_locations rack on rack.id = stock.rack_location_id
    where stock.rack_location_id = new.source_rack_location_id
      and receipt.arkline_po_item_id = new.arkline_po_item_id
      and receipt.receipt_group_id = new.source_receipt_group_id
      and receipt.receipt_type = 'INITIAL'
      and receipt.storage_queue_eligible
      and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
      and upper(btrim(coalesce(stock.size, ''))) = upper(btrim(new.source_size))
      and upper(btrim(receipt.size)) = upper(btrim(new.source_size))
      and stock.qty > 0
    order by stock.id
    for update of stock
  loop
    exit when v_remaining <= 0;
    v_take := least(v_remaining, v_stock.qty::integer);
    update public.warehouse_storage
    set qty = qty - v_take, updated_by = v_actor, updated_at = now()
    where id = v_stock.id;
    insert into public.arkline_qc_source_inventory_allocations(qc_id, warehouse_storage_id, qty)
    values (new.id, v_stock.id, v_take);
    insert into public.warehouse_storage_movements (
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by, source_arkline_qc_id
    ) values (
      v_stock.id, 'QC_ALLOCATION_OUT', v_take, v_location_label, 'QC Allocation',
      v_stock.item_name, v_stock.size, v_stock.sku_id, v_actor, new.id
    );
    v_remaining := v_remaining - v_take;
  end loop;
  if v_remaining > 0 then
    raise exception 'Pallet stock changed during QC allocation; retry with the refreshed quantity';
  end if;
  return new;
end;
$$;

create or replace function public.store_arkline_po_receipt_qty(
  p_arkline_po_item_id uuid,
  p_size text,
  p_rack_location_id bigint,
  p_qty integer,
  p_notes text default null,
  p_receipt_group_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;
revoke all on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid) from public, anon;
grant execute on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
