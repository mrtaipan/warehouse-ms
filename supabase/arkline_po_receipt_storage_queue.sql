-- Partial putaway for received Arkline PO items.
begin;

alter table public.arkline_qc
  add column if not exists source_type text,
  add column if not exists source_size text,
  add column if not exists source_rack_location_id bigint
    references public.dir_rack_locations(id) on update cascade on delete restrict;

alter table public.warehouse_storage_movements
  add column if not exists source_arkline_qc_id uuid;

alter table public.warehouse_storage_movements
  drop constraint if exists warehouse_storage_movements_type_check;
alter table public.warehouse_storage_movements
  add constraint warehouse_storage_movements_type_check check (movement_type in (
    'STORE_QUEUE', 'MOVE', 'TAKE_OUT', 'TEMPORARY_IN', 'TEMPORARY_RETURN',
    'TEMPORARY_ADJUSTMENT_IN', 'TEMPORARY_ADJUSTMENT_OUT', 'PUTAWAY_IN',
    'CUSTOMER_RETURN_IN', 'CUSTOMER_REPLACEMENT_OUT', 'QC_RECHECK_OUT',
    'REJECT_OUT', 'LOAN_OUT', 'LOAN_RETURN', 'RESTOCK_OUT',
    'RESTOCK_REVERSE_IN', 'STOCK_OPNAME_IN', 'STOCK_OPNAME_OUT',
    'QC_ALLOCATION_OUT', 'QC_ALLOCATION_IN'
  ));

create table if not exists public.arkline_qc_source_inventory_allocations (
  qc_id uuid not null references public.arkline_qc(id) on delete restrict,
  warehouse_storage_id bigint not null references public.warehouse_storage(id) on delete restrict,
  qty integer not null check (qty > 0),
  created_at timestamptz not null default now(),
  primary key (qc_id, warehouse_storage_id)
);
create index if not exists arkline_qc_source_inventory_allocations_storage_idx
  on public.arkline_qc_source_inventory_allocations(warehouse_storage_id);
alter table public.arkline_qc_source_inventory_allocations enable row level security;
revoke all on public.arkline_qc_source_inventory_allocations from public, anon, authenticated;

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
    or new.source_receipt_group_id is not null
    or new.source_rack_location_id is null then
    raise exception 'Choose a valid Arkline warehouse source location';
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
  where stock.rack_location_id = new.source_rack_location_id
    and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
    and upper(btrim(coalesce(stock.size, ''))) = upper(btrim(new.source_size))
    and stock.qty > 0;
  if v_capacity < new.allocated_qty then
    raise exception 'Only % pcs of this SKU and size are available at the selected pallet', v_capacity;
  end if;

  v_remaining := new.allocated_qty;
  for v_stock in
    select stock.id, stock.qty, stock.item_name, stock.size, stock.sku_id,
      rack.location_type, rack.location_id, rack.location_code, rack.sub_location
    from public.warehouse_storage stock
    join public.dir_rack_locations rack on rack.id = stock.rack_location_id
    where stock.rack_location_id = new.source_rack_location_id
      and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
      and upper(btrim(coalesce(stock.size, ''))) = upper(btrim(new.source_size))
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

drop trigger if exists arkline_qc_source_inventory_sync on public.arkline_qc;
drop trigger if exists arkline_qc_source_inventory_restore on public.arkline_qc;
drop trigger if exists arkline_qc_source_inventory_consume on public.arkline_qc;
create trigger arkline_qc_source_inventory_restore
before update or delete on public.arkline_qc
for each row execute function public.sync_arkline_qc_source_inventory();
create trigger arkline_qc_source_inventory_consume
after insert on public.arkline_qc
for each row execute function public.sync_arkline_qc_source_inventory();

create index if not exists arkline_qc_po_receipt_source_balance_idx
  on public.arkline_qc(source_receipt_group_id, source_size)
  where qc_type = 'INITIAL' and source_type = 'PO_RECEIPT_QUEUE';
create index if not exists warehouse_storage_arkline_qc_source_idx
  on public.warehouse_storage(rack_location_id, sku_id, size)
  where qty > 0;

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
    concat('PO Receipt · ', coalesce(max(receipt.receive_date)::text, '-'), ' · ', btrim(receipt.size))
  from public.arkline_po_item_receipts receipt
  left join lateral (
    select sum(task.allocated_qty)::bigint as qty
    from public.arkline_qc task
    where task.qc_type = 'INITIAL'
      and task.source_type = 'PO_RECEIPT_QUEUE'
      and task.source_receipt_group_id = receipt.receipt_group_id
      and upper(btrim(task.source_size)) = upper(btrim(receipt.size))
  ) allocated on true
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not null
  group by receipt.receipt_group_id, upper(btrim(receipt.size)), btrim(receipt.size)
  having sum(receipt.received_qty - receipt.storage_qty_stored) > coalesce(max(allocated.qty), 0)
    or coalesce(max(allocated.qty), 0) > 0

  union all

  select concat('LOC:', stock.rack_location_id, ':', upper(btrim(coalesce(stock.size, '')))),
    'WAREHOUSE_LOCATION'::text, null::uuid, stock.rack_location_id,
    btrim(coalesce(stock.size, '')), sum(stock.qty)::bigint,
    concat('Pallet · ', concat_ws(' / ', rack.location_id, rack.location_code, nullif(rack.sub_location, '')), ' · ', btrim(coalesce(stock.size, '')))
  from public.warehouse_storage stock
  join public.dir_rack_locations rack on rack.id = stock.rack_location_id
  where upper(coalesce(rack.group_code, '')) = 'ARKLINE'
    and upper(coalesce(rack.location_type, '')) = 'PALLET'
    and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = v_sku
    and (stock.qty > 0 or exists (
      select 1 from public.arkline_qc task
      where task.arkline_po_item_id = p_arkline_po_item_id
        and task.qc_type = 'INITIAL'
        and task.source_type = 'WAREHOUSE_LOCATION'
        and task.source_rack_location_id = stock.rack_location_id
        and upper(btrim(task.source_size)) = upper(btrim(coalesce(stock.size, '')))
        and task.status = 'queued'
    ))
  group by stock.rack_location_id, rack.location_id, rack.location_code,
    rack.sub_location, upper(btrim(coalesce(stock.size, ''))), btrim(coalesce(stock.size, ''))
  order by 7;
end;
$$;

revoke all on function public.arkline_po_qc_sources(uuid) from public, anon;
grant execute on function public.arkline_po_qc_sources(uuid) to authenticated;

alter table public.arkline_po_item_receipts
  add column if not exists storage_qty_stored integer not null default 0;

-- Historical receipts need review before entering inventory; only new receipts queue automatically.
alter table public.arkline_po_item_receipts
  add column if not exists storage_queue_eligible boolean not null default false;
alter table public.arkline_po_item_receipts
  alter column storage_queue_eligible set default true;

alter table public.arkline_po_item_receipts
  drop constraint if exists arkline_po_item_receipts_storage_qty_stored_check;
alter table public.arkline_po_item_receipts
  add constraint arkline_po_item_receipts_storage_qty_stored_check
  check (storage_qty_stored >= 0 and storage_qty_stored <= received_qty);

alter table public.warehouse_storage_movements
  add column if not exists source_arkline_po_item_receipt_id uuid
  references public.arkline_po_item_receipts(id) on delete restrict;

create index if not exists warehouse_storage_movements_arkline_receipt_idx
  on public.warehouse_storage_movements (source_arkline_po_item_receipt_id)
  where source_arkline_po_item_receipt_id is not null;

create or replace function public.prevent_stored_arkline_receipt_rewrite()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.storage_qty_stored > 0 and (
    new.arkline_po_item_id is distinct from old.arkline_po_item_id
    or new.po_id is distinct from old.po_id
    or new.sku_induk is distinct from old.sku_induk
    or new.size is distinct from old.size
    or new.received_qty is distinct from old.received_qty
    or new.receipt_type is distinct from old.receipt_type
    or new.storage_queue_eligible is distinct from old.storage_queue_eligible
  ) then
    raise exception 'A partially stored Arkline receipt cannot change its item, size, type, or received qty';
  end if;
  return new;
end;
$$;

drop trigger if exists arkline_receipt_prevent_stored_rewrite
  on public.arkline_po_item_receipts;
create trigger arkline_receipt_prevent_stored_rewrite
before update on public.arkline_po_item_receipts
for each row execute function public.prevent_stored_arkline_receipt_rewrite();

-- Putaway updates are operational metadata, not changes to finalized Re-QC source data.
create or replace function public.protect_finalized_arkline_reqc_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group_id uuid;
  v_next_group_id uuid;
  v_cycle_id uuid;
  v_next_cycle_id uuid;
begin
  if tg_table_name = 'arkline_po_item_receipts' then
    if tg_op = 'UPDATE' then
      if new.storage_qty_stored is distinct from old.storage_qty_stored
        and row(
          new.id, new.arkline_po_item_id, new.po_id, new.sku_induk,
          new.receipt_group_id, new.size, new.received_qty, new.receive_date,
          new.is_final, new.notes, new.created_by, new.created_at,
          new.storage_queue_eligible,
          new.supplier_sj, new.receipt_type, new.source_return_batch_id,
          new.source_return_batch_line_id, new.round_number
        ) is not distinct from row(
          old.id, old.arkline_po_item_id, old.po_id, old.sku_induk,
          old.receipt_group_id, old.size, old.received_qty, old.receive_date,
          old.is_final, old.notes, old.created_by, old.created_at,
          old.storage_queue_eligible,
          old.supplier_sj, old.receipt_type, old.source_return_batch_id,
          old.source_return_batch_line_id, old.round_number
        ) then
        return new;
      end if;
    end if;
  end if;

  if tg_table_name = 'arkline_qc' then
    if tg_op <> 'INSERT' then v_group_id := old.source_receipt_group_id; end if;
    if tg_op <> 'DELETE' then v_next_group_id := new.source_receipt_group_id; end if;
  elsif tg_table_name = 'arkline_po_item_receipts' then
    if tg_op <> 'INSERT' then v_group_id := old.receipt_group_id; end if;
    if tg_op <> 'DELETE' then v_next_group_id := new.receipt_group_id; end if;
  elsif tg_table_name = 'arkline_qc_reject_details' then
    if tg_op <> 'INSERT' then
      select source_receipt_group_id into v_group_id
      from public.arkline_qc where id = old.arkline_qc_id;
    end if;
    if tg_op <> 'DELETE' then
      select source_receipt_group_id into v_next_group_id
      from public.arkline_qc where id = new.arkline_qc_id;
    end if;
  elsif tg_table_name = 'arkline_qc_reject_adjustments' then
    if tg_op <> 'INSERT' then v_cycle_id := old.qc_cycle_id; end if;
    if tg_op <> 'DELETE' then v_next_cycle_id := new.qc_cycle_id; end if;
    if exists (
      select 1 from public.arkline_qc task
      join public.arkline_reqc_grade_a_finalizations finalized
        on finalized.receipt_group_id = task.source_receipt_group_id
      where task.qc_cycle_id in (v_cycle_id, v_next_cycle_id)
    ) then
      raise exception 'Arkline Re-QC Grade A is finalized; source adjustment cannot be changed';
    end if;
  end if;

  if exists (
    select 1 from public.arkline_reqc_grade_a_finalizations
    where receipt_group_id in (v_group_id, v_next_group_id)
  ) then
    raise exception 'Arkline Re-QC Grade A is finalized; source data cannot be changed';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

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
    (sum(receipt.received_qty - receipt.storage_qty_stored) - coalesce(max(qc_allocated.qty), 0))::bigint,
    max(receipt.receive_date), min(receipt.created_at),
    'INITIAL'::text, receipt.receipt_group_id, null::text, coalesce(max(qc_allocated.qty), 0)::bigint
  from public.arkline_po_item_receipts receipt
  join public.arkline_po_items item on item.id = receipt.arkline_po_item_id
  left join lateral (
    select sum(task.allocated_qty)::bigint as qty
    from public.arkline_qc task
    where task.qc_type = 'INITIAL'
      and task.source_type = 'PO_RECEIPT_QUEUE'
      and task.source_receipt_group_id = receipt.receipt_group_id
      and upper(btrim(task.source_size)) = upper(btrim(receipt.size))
  ) qc_allocated on true
  where receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
  group by receipt.arkline_po_item_id, item.po_id, item.sku_induk,
    item.nama_produk, receipt.size, receipt.receipt_group_id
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
$$;

revoke all on function public.arkline_po_storage_queue() from public, anon;
grant execute on function public.arkline_po_storage_queue() to authenticated;

drop function if exists public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text);
create function public.store_arkline_po_receipt_qty(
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
  if p_qty is null or p_qty <= 0 or v_size = '' then
    raise exception 'Choose a size and enter a positive whole-number quantity';
  end if;
  if p_receipt_group_id is null then
    raise exception 'Choose a specific PO receipt group before storing';
  end if;
  if length(coalesce(p_notes, '')) > 500 then
    raise exception 'Notes cannot exceed 500 characters';
  end if;

  select * into v_item
  from public.arkline_po_items
  where id = p_arkline_po_item_id
  for update;
  if not found then raise exception 'Arkline PO item was not found'; end if;
  v_sku := upper(btrim(v_item.sku_induk));
  v_name := btrim(v_item.nama_produk);

  select * into v_location
  from public.dir_rack_locations
  where id = p_rack_location_id;
  if not found or upper(coalesce(v_location.group_code, '')) <> 'ARKLINE'
    or not (
      upper(coalesce(v_location.location_type, '')) = 'PALLET'
      or (
        upper(coalesce(v_location.location_type, '')) = 'SHELVING'
        and v_location.is_picking_shelf is false
      )
    ) then
    raise exception 'Choose an Arkline pallet or reserve shelving location';
  end if;

  perform 1
  from public.arkline_po_item_receipts receipt
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not distinct from p_receipt_group_id
    and upper(btrim(receipt.size)) = upper(v_size)
  order by receipt.receive_date, receipt.created_at, receipt.id
  for update;

  select coalesce(sum(receipt.received_qty - receipt.storage_qty_stored), 0)::integer
      - coalesce((
        select sum(task.allocated_qty)::integer
        from public.arkline_qc task
        where task.qc_type = 'INITIAL'
          and task.source_type = 'PO_RECEIPT_QUEUE'
          and task.source_receipt_group_id is not distinct from p_receipt_group_id
          and upper(btrim(task.source_size)) = upper(v_size)
      ), 0)
  into v_available
  from public.arkline_po_item_receipts receipt
  where receipt.arkline_po_item_id = p_arkline_po_item_id
    and receipt.receipt_type = 'INITIAL'
    and receipt.storage_queue_eligible
    and receipt.receipt_group_id is not distinct from p_receipt_group_id
    and upper(btrim(receipt.size)) = upper(v_size);

  if v_available < p_qty then
    raise exception 'Only % pcs remain in Arkline PO Receipt for size %', v_available, v_size;
  end if;

  v_remaining := p_qty;
  v_location_label := concat_ws(' / ', v_location.location_type,
    v_location.location_id, v_location.location_code,
    nullif(v_location.sub_location, ''));

  for v_receipt in
    select *
    from public.arkline_po_item_receipts receipt
    where receipt.arkline_po_item_id = p_arkline_po_item_id
      and receipt.receipt_type = 'INITIAL'
      and receipt.storage_queue_eligible
      and receipt.receipt_group_id is not distinct from p_receipt_group_id
      and upper(btrim(receipt.size)) = upper(v_size)
      and receipt.storage_qty_stored < receipt.received_qty
    order by receipt.receive_date, receipt.created_at, receipt.id
    for update
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_receipt.received_qty - v_receipt.storage_qty_stored);

    update public.arkline_po_item_receipts
    set storage_qty_stored = storage_qty_stored + v_take
    where id = v_receipt.id;

    insert into public.warehouse_storage (
      rack_location_id, sku_id, source_variant_code, item_name, size,
      qty, brand_code, notes, updated_by
    ) values (
      p_rack_location_id, v_sku, v_sku, v_name, v_size,
      v_take, 'ARKLINE',
      concat_ws(' | ', 'Stored from Arkline PO Receipt ' || v_receipt.po_id,
        nullif(btrim(p_notes), '')),
      v_actor
    ) returning id into v_storage_id;

    insert into public.warehouse_storage_movements (
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by,
      source_arkline_po_item_receipt_id
    ) values (
      v_storage_id, 'STORE_QUEUE', v_take,
      'Arkline PO Receipt / ' || v_receipt.po_id,
      v_location_label, v_name, v_size, v_sku, v_actor, v_receipt.id
    );

    v_remaining := v_remaining - v_take;
  end loop;

  return jsonb_build_object(
    'stored_qty', p_qty,
    'remaining_qty', v_available - p_qty,
    'sku', v_sku,
    'item_name', v_name,
    'size', v_size
  );
end;
$$;

revoke all on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid)
  from public, anon;
grant execute on function public.store_arkline_po_receipt_qty(uuid, text, bigint, integer, text, uuid)
  to authenticated;
revoke all on function public.prevent_stored_arkline_receipt_rewrite() from public, anon, authenticated;

drop trigger if exists arkline_po_receipt_storage_queue_broadcast
  on public.arkline_po_item_receipts;
create trigger arkline_po_receipt_storage_queue_broadcast
after insert or update or delete on public.arkline_po_item_receipts
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:storage');

drop trigger if exists arkline_qc_storage_queue_broadcast on public.arkline_qc;
create trigger arkline_qc_storage_queue_broadcast
after insert or update or delete on public.arkline_qc
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:storage');

commit;
