-- Finalize returned Arkline Re-QC Grade A by receipt group and size.
begin;

create table if not exists public.arkline_reqc_grade_a_finalizations (
  id uuid primary key default gen_random_uuid(),
  receipt_group_id uuid not null unique,
  return_batch_id uuid not null references public.arkline_qc_return_batches(id),
  arkline_po_item_id uuid not null references public.arkline_po_items(id),
  po_id text,
  sku_induk text not null,
  model_name text not null,
  received_qty integer not null check (received_qty > 0),
  grade_a_qty integer not null check (grade_a_qty >= 0),
  grade_b_qty integer not null check (grade_b_qty >= 0),
  grade_c_qty integer not null check (grade_c_qty >= 0),
  finalized_by text not null,
  finalized_at timestamptz not null default now(),
  constraint arkline_reqc_grade_a_finalizations_total_check
    check (grade_a_qty + grade_b_qty + grade_c_qty = received_qty)
);

create table if not exists public.arkline_reqc_grade_a_queue (
  id uuid primary key default gen_random_uuid(),
  finalization_id uuid not null references public.arkline_reqc_grade_a_finalizations(id),
  size text not null,
  qty integer not null check (qty > 0),
  status text not null default 'STORAGE_QUEUE' check (status in ('STORAGE_QUEUE', 'STORED')),
  rack_location_id bigint references public.dir_rack_locations(id),
  warehouse_storage_id bigint references public.warehouse_storage(id),
  stored_by text,
  stored_at timestamptz,
  created_at timestamptz not null default now(),
  unique (finalization_id, size)
);

create index if not exists arkline_reqc_grade_a_queue_status_idx
  on public.arkline_reqc_grade_a_queue(status, created_at desc);

alter table public.arkline_reqc_grade_a_finalizations enable row level security;
alter table public.arkline_reqc_grade_a_queue enable row level security;

revoke all on public.arkline_reqc_grade_a_finalizations,
  public.arkline_reqc_grade_a_queue from public, anon, authenticated;
grant select on public.arkline_reqc_grade_a_finalizations,
  public.arkline_reqc_grade_a_queue to authenticated;

create policy arkline_reqc_grade_a_finalizations_read
on public.arkline_reqc_grade_a_finalizations
for select to authenticated
using (
  public.reqc_has_permission('qc.summary.view')
  or public.reqc_has_permission('storage.queue.view')
  or public.reqc_has_permission('storage.location.queue_area.storage_queue.view')
);

create policy arkline_reqc_grade_a_queue_read
on public.arkline_reqc_grade_a_queue
for select to authenticated
using (
  public.reqc_has_permission('qc.summary.view')
  or public.reqc_has_permission('storage.queue.view')
  or public.reqc_has_permission('storage.location.queue_area.storage_queue.view')
);

create or replace function public.preview_arkline_reqc_grade_a(p_receipt_group_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  v_item_id uuid;
  v_po_id text;
  v_sku text;
  v_model text;
  v_return_number text;
  v_receive_date date;
  v_receipt_count integer;
  v_received integer;
  v_task_count integer;
  v_unfinished integer;
  v_allocated integer;
  v_a integer;
  v_b integer;
  v_c integer;
  v_detail_b integer;
  v_detail_c integer;
  v_size_a integer;
  v_negative_size boolean;
  v_sizes jsonb;
  v_reason text := '';
  v_finalization_id uuid;
  v_adjustment record;
  v_qty integer;
  v_moved integer;
  v_from_grade text;
  v_to_grade text;
  v_mixed_source boolean;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.summary.view')
    or public.reqc_has_permission('qc.confirmation.edit')
  ) then
    raise exception 'Not allowed to review Arkline Re-QC Grade A';
  end if;

  select id into v_finalization_id
  from public.arkline_reqc_grade_a_finalizations
  where receipt_group_id = p_receipt_group_id;

  select source_return_batch_id, arkline_po_item_id, po_id, sku_induk
  into v_batch_id, v_item_id, v_po_id, v_sku
  from public.arkline_po_item_receipts
  where receipt_group_id = p_receipt_group_id
    and receipt_type = 'REWORK_RETURN'
  limit 1;

  select count(*), coalesce(sum(received_qty), 0)
  into v_receipt_count, v_received
  from public.arkline_po_item_receipts
  where receipt_group_id = p_receipt_group_id
    and receipt_type = 'REWORK_RETURN';

  select min(receive_date) into v_receive_date
  from public.arkline_po_item_receipts
  where receipt_group_id = p_receipt_group_id and receipt_type = 'REWORK_RETURN';
  select return_number into v_return_number
  from public.arkline_qc_return_batches where id = v_batch_id;

  select exists (
    select 1 from public.arkline_po_item_receipts
    where receipt_group_id = p_receipt_group_id and receipt_type = 'REWORK_RETURN'
      and (source_return_batch_id is distinct from v_batch_id
        or arkline_po_item_id is distinct from v_item_id
        or sku_induk is distinct from v_sku)
  ) into v_mixed_source;

  select count(*), count(*) filter (where status <> 'done'),
    coalesce(sum(allocated_qty), 0), coalesce(sum(qty_a), 0),
    coalesce(sum(qty_b), 0), coalesce(sum(qty_c), 0),
    max(model_name)
  into v_task_count, v_unfinished, v_allocated, v_a, v_b, v_c, v_model
  from public.arkline_qc
  where source_receipt_group_id = p_receipt_group_id
    and qc_type = 'RE_QC';

  for v_adjustment in
    select adjustment.*
    from public.arkline_qc_reject_adjustments adjustment
    where adjustment.qc_cycle_id in (
      select distinct qc_cycle_id from public.arkline_qc
      where source_receipt_group_id = p_receipt_group_id and qc_type = 'RE_QC'
    )
    order by adjustment.created_at, adjustment.id
  loop
    v_qty := v_adjustment.qty;
    if v_adjustment.adjustment_type = 'transfer' then
      v_from_grade := v_adjustment.from_grade;
      v_to_grade := v_adjustment.to_grade;
      if v_qty < 0 then
        v_qty := abs(v_qty);
        v_from_grade := v_adjustment.to_grade;
        v_to_grade := v_adjustment.from_grade;
      end if;
      if v_from_grade = 'A' then v_a := v_a - v_qty;
      elsif v_from_grade = 'B' then v_b := v_b - v_qty;
      elsif v_from_grade = 'C' then v_c := v_c - v_qty;
      end if;
      if v_to_grade = 'A' then v_a := v_a + v_qty;
      elsif v_to_grade = 'B' then v_b := v_b + v_qty;
      elsif v_to_grade = 'C' then v_c := v_c + v_qty;
      end if;
    elsif v_adjustment.adjustment_type = 'bc_to_a' then
      if v_qty > 0 then
        v_moved := least(v_c, v_qty);
        v_c := v_c - v_moved;
        v_b := v_b - (v_qty - v_moved);
        v_a := v_a + v_qty;
      else
        v_a := v_a + v_qty;
        v_c := v_c - v_qty;
      end if;
    elsif v_adjustment.adjustment_type = 'inspector_data_error' then
      if v_adjustment.affected_grade = 'A' then v_a := v_a - v_qty;
      elsif v_adjustment.affected_grade = 'B' then v_b := v_b - v_qty;
      elsif v_adjustment.affected_grade = 'C' then v_c := v_c - v_qty;
      elsif v_qty > 0 then
        v_moved := least(v_c, v_qty);
        v_c := v_c - v_moved;
        v_b := v_b - (v_qty - v_moved);
      else
        v_c := v_c - v_qty;
      end if;
    end if;
  end loop;

  select coalesce(sum(detail.qty) filter (where detail.grade = 'B'), 0),
    coalesce(sum(detail.qty) filter (where detail.grade = 'C'), 0)
  into v_detail_b, v_detail_c
  from public.arkline_qc_reject_details detail
  join public.arkline_qc task on task.id = detail.arkline_qc_id
  where task.source_receipt_group_id = p_receipt_group_id and task.qc_type = 'RE_QC';

  with received as (
    select upper(trim(size)) as size, sum(received_qty)::integer as qty
    from public.arkline_po_item_receipts
    where receipt_group_id = p_receipt_group_id and receipt_type = 'REWORK_RETURN'
    group by upper(trim(size))
  ), rejected as (
    select upper(trim(detail.size)) as size, sum(detail.qty)::integer as qty
    from public.arkline_qc_reject_details detail
    join public.arkline_qc task on task.id = detail.arkline_qc_id
    where task.source_receipt_group_id = p_receipt_group_id and task.qc_type = 'RE_QC'
    group by upper(trim(detail.size))
  ), by_size as (
    select coalesce(received.size, rejected.size) as size,
      coalesce(received.qty, 0) as received_qty,
      coalesce(rejected.qty, 0) as rejected_qty,
      coalesce(received.qty, 0) - coalesce(rejected.qty, 0) as qty_a
    from received full join rejected using (size)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'size', size, 'received_qty', received_qty,
      'rejected_qty', rejected_qty, 'qty_a', qty_a
    ) order by size), '[]'::jsonb),
    coalesce(sum(qty_a), 0), coalesce(bool_or(qty_a < 0), false)
  into v_sizes, v_size_a, v_negative_size
  from by_size;

  if v_receipt_count = 0 or v_batch_id is null or v_item_id is null then
    v_reason := 'No returned receipt group was found.';
  elsif v_mixed_source then
    v_reason := 'Receipt rows in this group must have the same return source and product.';
  elsif v_finalization_id is not null then
    v_reason := 'Grade A was already finalized for this receipt group.';
  elsif v_task_count = 0 or v_unfinished > 0 then
    v_reason := 'Finish every Re-QC grading task first.';
  elsif v_allocated <> v_received then
    v_reason := 'Allocated qty must match the received qty.';
  elsif least(v_a, v_b, v_c) < 0 then
    v_reason := 'Grade adjustments exceed the available grade qty.';
  elsif v_a + v_b + v_c <> v_received then
    v_reason := 'Graded qty must match the received qty.';
  elsif v_detail_b <> v_b or v_detail_c <> v_c then
    v_reason := 'Reject details must match Grade B and C (gap must be zero).';
  elsif v_negative_size then
    v_reason := 'Reject qty exceeds the received qty for a size.';
  elsif v_size_a <> v_a then
    v_reason := 'Grade A by size does not match the graded Grade A total.';
  end if;

  return jsonb_build_object(
    'receipt_group_id', p_receipt_group_id,
    'return_batch_id', v_batch_id,
    'return_number', v_return_number,
    'receive_date', v_receive_date,
    'arkline_po_item_id', v_item_id,
    'po_id', v_po_id,
    'sku_induk', v_sku,
    'model_name', v_model,
    'received_qty', v_received,
    'grade_a_qty', v_a,
    'grade_b_qty', v_b,
    'grade_c_qty', v_c,
    'reject_detail_qty', v_detail_b + v_detail_c,
    'sizes', v_sizes,
    'finalization_id', v_finalization_id,
    'ready', v_reason = '',
    'reason', v_reason
  );
end;
$$;

create or replace function public.finalize_arkline_reqc_grade_a(p_receipt_group_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_preview jsonb;
  v_finalization_id uuid;
begin
  if auth.uid() is null or not public.reqc_has_permission('qc.confirmation.edit') then
    raise exception 'Not allowed to finalize Arkline Re-QC Grade A';
  end if;

  perform 1 from public.arkline_po_item_receipts
  where receipt_group_id = p_receipt_group_id for update;
  perform 1 from public.arkline_qc
  where source_receipt_group_id = p_receipt_group_id for update;

  v_preview := public.preview_arkline_reqc_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean then
    raise exception '%', v_preview->>'reason';
  end if;

  insert into public.arkline_reqc_grade_a_finalizations (
    receipt_group_id, return_batch_id, arkline_po_item_id, po_id,
    sku_induk, model_name, received_qty, grade_a_qty, grade_b_qty,
    grade_c_qty, finalized_by
  ) values (
    p_receipt_group_id, (v_preview->>'return_batch_id')::uuid,
    (v_preview->>'arkline_po_item_id')::uuid, v_preview->>'po_id',
    v_preview->>'sku_induk', v_preview->>'model_name',
    (v_preview->>'received_qty')::integer, (v_preview->>'grade_a_qty')::integer,
    (v_preview->>'grade_b_qty')::integer, (v_preview->>'grade_c_qty')::integer,
    coalesce(auth.jwt()->>'email', auth.uid()::text)
  ) returning id into v_finalization_id;

  insert into public.arkline_reqc_grade_a_queue (finalization_id, size, qty)
  select v_finalization_id, item->>'size', (item->>'qty_a')::integer
  from jsonb_array_elements(v_preview->'sizes') item
  where (item->>'qty_a')::integer > 0;

  return v_finalization_id;
end;
$$;

create or replace function public.store_arkline_reqc_grade_a(
  p_queue_ids uuid[], p_rack_location_id bigint, p_notes text default null
)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_location public.dir_rack_locations%rowtype;
  v_line record;
  v_stored_id bigint;
  v_count integer := 0;
  v_actor text;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then
    raise exception 'Not allowed to store Arkline Re-QC Grade A';
  end if;

  if p_queue_ids is null or cardinality(p_queue_ids) = 0 or
    cardinality(p_queue_ids) <> (select count(distinct id) from unnest(p_queue_ids) id) then
    raise exception 'Select one or more distinct queue items';
  end if;

  select * into v_location from public.dir_rack_locations
  where id = p_rack_location_id;
  if not found or upper(coalesce(v_location.group_code, '')) <> 'ARKLINE'
    or not (v_location.location_type = 'PALLET'
      or (v_location.location_type = 'SHELVING' and v_location.is_picking_shelf is false)) then
    raise exception 'Choose an eligible Arkline storage location';
  end if;

  v_actor := coalesce(auth.jwt()->>'email', auth.uid()::text);
  for v_line in
    select line.*, header.sku_induk, header.model_name, header.po_id
    from public.arkline_reqc_grade_a_queue line
    join public.arkline_reqc_grade_a_finalizations header on header.id = line.finalization_id
    where line.id = any(p_queue_ids)
    order by line.id for update of line
  loop
    if v_line.status <> 'STORAGE_QUEUE' then
      raise exception 'Grade A queue item % was already stored', v_line.id;
    end if;

    insert into public.warehouse_storage (
      rack_location_id, sku_id, source_variant_code, item_name, size,
      qty, brand_code, notes, updated_by
    ) values (
      p_rack_location_id, v_line.sku_induk, v_line.sku_induk,
      v_line.model_name, v_line.size, v_line.qty, 'ARKLINE',
      concat_ws(' | ', 'Stored from Arkline Re-QC Grade A', v_line.po_id, nullif(trim(p_notes), '')),
      v_actor
    ) returning id into v_stored_id;

    insert into public.warehouse_storage_movements (
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by
    ) values (
      v_stored_id, 'STORE_QUEUE', v_line.qty, 'Arkline Re-QC Grade A',
      concat_ws(' / ', v_location.location_id, v_location.location_code, v_location.sub_location),
      v_line.model_name, v_line.size, v_line.sku_induk, v_actor
    );

    update public.arkline_reqc_grade_a_queue
    set status = 'STORED', rack_location_id = p_rack_location_id,
      warehouse_storage_id = v_stored_id, stored_by = v_actor, stored_at = now()
    where id = v_line.id;
    v_count := v_count + 1;
  end loop;

  if v_count <> cardinality(p_queue_ids) then
    raise exception 'Some Grade A queue items were not found';
  end if;
  return v_count;
end;
$$;

create or replace function public.protect_finalized_arkline_reqc_source()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_group_id uuid;
  v_next_group_id uuid;
  v_cycle_id uuid;
  v_next_cycle_id uuid;
begin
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

create trigger arkline_reqc_finalized_task_guard
before insert or update or delete on public.arkline_qc
for each row execute function public.protect_finalized_arkline_reqc_source();

create trigger arkline_reqc_finalized_receipt_guard
before insert or update or delete on public.arkline_po_item_receipts
for each row execute function public.protect_finalized_arkline_reqc_source();

create trigger arkline_reqc_finalized_detail_guard
before insert or update or delete on public.arkline_qc_reject_details
for each row execute function public.protect_finalized_arkline_reqc_source();

create trigger arkline_reqc_finalized_adjustment_guard
before insert or update or delete on public.arkline_qc_reject_adjustments
for each row execute function public.protect_finalized_arkline_reqc_source();

revoke all on function public.preview_arkline_reqc_grade_a(uuid) from public, anon;
revoke all on function public.finalize_arkline_reqc_grade_a(uuid) from public, anon;
revoke all on function public.store_arkline_reqc_grade_a(uuid[], bigint, text) from public, anon;
revoke all on function public.protect_finalized_arkline_reqc_source() from public, anon, authenticated;
grant execute on function public.preview_arkline_reqc_grade_a(uuid) to authenticated;
grant execute on function public.finalize_arkline_reqc_grade_a(uuid) to authenticated;
grant execute on function public.store_arkline_reqc_grade_a(uuid[], bigint, text) to authenticated;

commit;
