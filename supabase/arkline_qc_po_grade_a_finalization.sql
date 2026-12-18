-- Finalize Arkline PO QC Grade A by PO item and receipt date.
begin;

alter table public.arkline_reqc_grade_a_finalizations
  alter column return_batch_id drop not null,
  add column if not exists workflow_type text not null default 'RE_QC';

alter table public.arkline_reqc_grade_a_finalizations
  drop constraint if exists arkline_reqc_grade_a_finalizations_workflow_type_check;
alter table public.arkline_reqc_grade_a_finalizations
  add constraint arkline_reqc_grade_a_finalizations_workflow_type_check
  check (workflow_type in ('RE_QC', 'INITIAL_QC'));

create or replace function public.preview_arkline_po_grade_a(p_receipt_group_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_item_id uuid;
  v_po_id text;
  v_sku text;
  v_model text;
  v_receive_date date;
  v_eligible boolean;
  v_group_ids uuid[];
  v_receipt_count integer := 0;
  v_received integer := 0;
  v_task_count integer := 0;
  v_unfinished integer := 0;
  v_allocated integer := 0;
  v_a integer := 0;
  v_b integer := 0;
  v_c integer := 0;
  v_detail_b integer := 0;
  v_detail_c integer := 0;
  v_size_a integer := 0;
  v_negative_size boolean := false;
  v_sizes jsonb := '[]'::jsonb;
  v_reason text := '';
  v_finalization_id uuid;
  v_adjustment record;
  v_qty integer;
  v_moved integer;
  v_from_grade text;
  v_to_grade text;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('qc.summary.view')
    or public.reqc_has_permission('qc.confirmation.edit')
  ) then
    raise exception 'Not allowed to review Arkline QC Grade A';
  end if;

  select r.arkline_po_item_id, r.po_id, r.sku_induk, r.receive_date,
    r.storage_queue_eligible
  into v_item_id, v_po_id, v_sku, v_receive_date, v_eligible
  from public.arkline_po_item_receipts r
  where r.receipt_group_id = p_receipt_group_id
    and r.receipt_type = 'INITIAL'
  limit 1;

  if not found or v_item_id is null then
    return jsonb_build_object(
      'receipt_group_id', p_receipt_group_id,
      'receipt_group_ids', jsonb_build_array(p_receipt_group_id),
      'workflow_type', 'INITIAL_QC', 'ready', false,
      'reason', 'No eligible Arkline PO receipt group was found.'
    );
  end if;

  select g.finalization_id into v_finalization_id
  from public.arkline_reqc_grade_a_finalization_groups g
  join public.arkline_reqc_grade_a_finalizations f on f.id = g.finalization_id
  where g.receipt_group_id = p_receipt_group_id
    and f.workflow_type = 'INITIAL_QC';

  if v_finalization_id is not null then
    select array_agg(g.receipt_group_id order by g.receipt_group_id)
    into v_group_ids
    from public.arkline_reqc_grade_a_finalization_groups g
    where g.finalization_id = v_finalization_id;

    select f.received_qty, f.grade_a_qty, f.grade_b_qty, f.grade_c_qty, f.model_name
    into v_received, v_a, v_b, v_c, v_model
    from public.arkline_reqc_grade_a_finalizations f
    where f.id = v_finalization_id;

    select count(*)::integer into v_receipt_count
    from public.arkline_po_item_receipts r
    where r.receipt_group_id = any(v_group_ids)
      and r.receipt_type = 'INITIAL';
    select coalesce(jsonb_agg(jsonb_build_object('size', q.size, 'qty_a', q.qty)
      order by q.size), '[]'::jsonb)
    into v_sizes
    from public.arkline_reqc_grade_a_queue q
    where q.finalization_id = v_finalization_id;

    return jsonb_build_object(
      'receipt_group_id', p_receipt_group_id, 'receipt_group_ids', v_group_ids,
      'workflow_type', 'INITIAL_QC', 'receipt_count', v_receipt_count,
      'arkline_po_item_id', v_item_id, 'po_id', v_po_id, 'sku_induk', v_sku,
      'receive_date', v_receive_date, 'received_qty', v_received,
      'grade_a_qty', v_a, 'grade_b_qty', v_b, 'grade_c_qty', v_c,
      'reject_detail_qty', v_b + v_c, 'model_name', v_model,
      'sizes', v_sizes, 'finalization_id', v_finalization_id,
      'eligible', true, 'ready', false,
      'reason', 'Grade A was already finalized for these receipt entries.'
    );
  end if;

  select array_agg(distinct r.receipt_group_id order by r.receipt_group_id),
    count(*)::integer, coalesce(sum(r.received_qty), 0)::integer
  into v_group_ids, v_receipt_count, v_received
  from public.arkline_po_item_receipts r
  where r.arkline_po_item_id = v_item_id
    and r.po_id is not distinct from v_po_id
    and upper(btrim(r.sku_induk)) = upper(btrim(v_sku))
    and r.receive_date = v_receive_date
    and r.receipt_type = 'INITIAL'
    and r.storage_queue_eligible is not distinct from v_eligible
    and r.receipt_group_id is not null
    and not exists (
      select 1
      from public.arkline_reqc_grade_a_finalization_groups g
      join public.arkline_reqc_grade_a_finalizations f on f.id = g.finalization_id
      where g.receipt_group_id = r.receipt_group_id
        and f.workflow_type = 'INITIAL_QC'
    );

  if v_group_ids is null then
    v_group_ids := array[p_receipt_group_id];
    v_reason := 'No unfinalized receipt entry was found.';
  end if;

  select count(*)::integer,
    count(*) filter (where t.status <> 'done')::integer,
    coalesce(sum(t.allocated_qty), 0)::integer,
    coalesce(sum(t.qty_a), 0)::integer,
    coalesce(sum(t.qty_b), 0)::integer,
    coalesce(sum(t.qty_c), 0)::integer,
    max(t.model_name)
  into v_task_count, v_unfinished, v_allocated, v_a, v_b, v_c, v_model
  from public.arkline_qc t
  where t.source_receipt_group_id = any(v_group_ids)
    and t.qc_type = 'INITIAL';

  for v_adjustment in
    select adjustment.*
    from public.arkline_qc_reject_adjustments adjustment
    where adjustment.qc_cycle_id in (
      select distinct t.qc_cycle_id
      from public.arkline_qc t
      where t.source_receipt_group_id = any(v_group_ids)
        and t.qc_type = 'INITIAL'
    )
      and adjustment.arkline_po_item_id is not distinct from v_item_id
      and upper(btrim(coalesce(adjustment.sku_induk, ''))) = upper(btrim(v_sku))
      and upper(btrim(adjustment.model_name)) = upper(btrim(coalesce(v_model, '')))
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
    elsif v_adjustment.adjustment_type = 'inspector_data_error' then
      if v_adjustment.affected_grade = 'A' then v_a := v_a - v_qty;
      elsif v_adjustment.affected_grade = 'B' then v_b := v_b - v_qty;
      elsif v_adjustment.affected_grade = 'C' then v_c := v_c - v_qty;
      end if;
    end if;
  end loop;

  select coalesce(sum(d.qty) filter (where d.grade = 'B'), 0)::integer,
    coalesce(sum(d.qty) filter (where d.grade = 'C'), 0)::integer
  into v_detail_b, v_detail_c
  from public.arkline_qc_reject_details d
  join public.arkline_qc t on t.id = d.arkline_qc_id
  where t.source_receipt_group_id = any(v_group_ids)
    and t.qc_type = 'INITIAL';

  with received as (
    select upper(btrim(r.size)) as size, sum(r.received_qty)::integer as qty
    from public.arkline_po_item_receipts r
    where r.receipt_group_id = any(v_group_ids)
      and r.receipt_type = 'INITIAL'
    group by upper(btrim(r.size))
  ), rejected as (
    select upper(btrim(d.size)) as size, sum(d.qty)::integer as qty
    from public.arkline_qc_reject_details d
    join public.arkline_qc t on t.id = d.arkline_qc_id
    where t.source_receipt_group_id = any(v_group_ids)
      and t.qc_type = 'INITIAL'
    group by upper(btrim(d.size))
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
    coalesce(sum(qty_a), 0)::integer,
    coalesce(bool_or(qty_a < 0), false)
  into v_sizes, v_size_a, v_negative_size
  from by_size;

  if not v_eligible then
    v_reason := 'This historical receipt is not eligible for the Storage Queue.';
  elsif v_receipt_count = 0 then
    v_reason := 'No unfinalized PO receipt entries were found.';
  elsif v_task_count = 0 or v_unfinished > 0 then
    v_reason := 'Finish every Arkline QC grading task first.';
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
    'receipt_group_id', p_receipt_group_id, 'receipt_group_ids', v_group_ids,
    'workflow_type', 'INITIAL_QC', 'receipt_count', v_receipt_count,
    'arkline_po_item_id', v_item_id, 'po_id', v_po_id, 'sku_induk', v_sku,
    'receive_date', v_receive_date, 'received_qty', v_received,
    'grade_a_qty', v_a, 'grade_b_qty', v_b, 'grade_c_qty', v_c,
    'reject_detail_qty', v_detail_b + v_detail_c, 'model_name', v_model,
    'sizes', v_sizes, 'finalization_id', null, 'eligible', v_eligible,
    'ready', v_reason = '', 'reason', v_reason
  );
end;
$$;

create or replace function public.finalize_arkline_po_grade_a_manual(
  p_receipt_group_id uuid,
  p_size_allocation jsonb
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_preview jsonb;
  v_group_ids uuid[];
  v_finalization_id uuid;
  v_size_total integer;
  v_bad_size boolean;
begin
  if auth.uid() is null or not public.reqc_has_permission('qc.confirmation.edit') then
    raise exception 'Not allowed to finalize Arkline QC Grade A';
  end if;
  if jsonb_typeof(p_size_allocation) <> 'array' then
    raise exception 'Enter Grade A qty by size';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    (select r.arkline_po_item_id::text || ':' || r.receive_date::text
     from public.arkline_po_item_receipts r
     where r.receipt_group_id = p_receipt_group_id
       and r.receipt_type = 'INITIAL' limit 1), 0));

  v_preview := public.preview_arkline_po_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean and v_preview->>'reason' not in (
    'Reject qty exceeds the received qty for a size.',
    'Grade A by size does not match the graded Grade A total.'
  ) then raise exception '%', v_preview->>'reason'; end if;

  select array_agg(value::uuid) into v_group_ids
  from jsonb_array_elements_text(v_preview->'receipt_group_ids') value;
  perform 1 from public.arkline_po_item_receipts
  where receipt_group_id = any(v_group_ids) for update;
  perform 1 from public.arkline_qc
  where source_receipt_group_id = any(v_group_ids) for update;

  v_preview := public.preview_arkline_po_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean and v_preview->>'reason' not in (
    'Reject qty exceeds the received qty for a size.',
    'Grade A by size does not match the graded Grade A total.'
  ) then raise exception '%', v_preview->>'reason'; end if;

  select coalesce(sum((item->>'qty')::integer), 0)::integer,
    coalesce(bool_or(
      jsonb_typeof(item) <> 'object'
      or nullif(trim(item->>'size'), '') is null
      or coalesce((item->>'qty')::integer, -1) < 0
      or not exists (
        select 1 from jsonb_array_elements(v_preview->'sizes') suggested
        where upper(trim(suggested->>'size')) = upper(trim(item->>'size'))
      )
    ), false)
  into v_size_total, v_bad_size
  from jsonb_array_elements(p_size_allocation) item;

  if v_bad_size then raise exception 'Grade A size rows contain invalid size or qty'; end if;
  if v_size_total <> (v_preview->>'grade_a_qty')::integer then
    raise exception 'Grade A by size must total % pcs', v_preview->>'grade_a_qty';
  end if;

  insert into public.arkline_reqc_grade_a_finalizations (
    receipt_group_id, return_batch_id, arkline_po_item_id, po_id,
    sku_induk, model_name, received_qty, grade_a_qty, grade_b_qty,
    grade_c_qty, finalized_by, workflow_type
  ) values (
    p_receipt_group_id, null, (v_preview->>'arkline_po_item_id')::uuid,
    v_preview->>'po_id', v_preview->>'sku_induk', v_preview->>'model_name',
    (v_preview->>'received_qty')::integer, (v_preview->>'grade_a_qty')::integer,
    (v_preview->>'grade_b_qty')::integer, (v_preview->>'grade_c_qty')::integer,
    coalesce(auth.jwt()->>'email', auth.uid()::text), 'INITIAL_QC'
  ) returning id into v_finalization_id;

  insert into public.arkline_reqc_grade_a_finalization_groups (receipt_group_id, finalization_id)
  select unnest(v_group_ids), v_finalization_id;

  insert into public.arkline_reqc_grade_a_queue (finalization_id, size, qty)
  select v_finalization_id, upper(trim(item->>'size')), sum((item->>'qty')::integer)::integer
  from jsonb_array_elements(p_size_allocation) item
  where (item->>'qty')::integer > 0
  group by upper(trim(item->>'size'));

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
  v_workflow_label text;
begin
  if auth.uid() is null or not (
    public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then
    raise exception 'Not allowed to store Arkline Grade A';
  end if;
  if p_queue_ids is null or cardinality(p_queue_ids) = 0 or
    cardinality(p_queue_ids) <> (select count(distinct id) from unnest(p_queue_ids) id) then
    raise exception 'Select one or more distinct queue items';
  end if;

  select * into v_location from public.dir_rack_locations where id = p_rack_location_id;
  if not found or upper(coalesce(v_location.group_code, '')) <> 'ARKLINE'
    or not (v_location.location_type = 'PALLET'
      or (v_location.location_type = 'SHELVING' and v_location.is_picking_shelf is false)) then
    raise exception 'Choose an eligible Arkline storage location';
  end if;

  v_actor := coalesce(auth.jwt()->>'email', auth.uid()::text);
  for v_line in
    select line.*, header.sku_induk, header.model_name, header.po_id, header.workflow_type
    from public.arkline_reqc_grade_a_queue line
    join public.arkline_reqc_grade_a_finalizations header on header.id = line.finalization_id
    where line.id = any(p_queue_ids)
    order by line.id for update of line
  loop
    if v_line.status <> 'STORAGE_QUEUE' then
      raise exception 'Grade A queue item % was already stored', v_line.id;
    end if;

    v_workflow_label := case when v_line.workflow_type = 'INITIAL_QC'
      then 'Arkline QC Grade A' else 'Arkline Re-QC Grade A' end;

    insert into public.warehouse_storage (
      rack_location_id, sku_id, source_variant_code, item_name, size,
      qty, brand_code, notes, updated_by
    ) values (
      p_rack_location_id, v_line.sku_induk, v_line.sku_induk,
      v_line.model_name, v_line.size, v_line.qty, 'ARKLINE',
      concat_ws(' | ', 'Stored from ' || v_workflow_label, v_line.po_id, nullif(trim(p_notes), '')),
      v_actor
    ) returning id into v_stored_id;

    insert into public.warehouse_storage_movements (
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by
    ) values (
      v_stored_id, 'STORE_QUEUE', v_line.qty, v_workflow_label,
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
  if tg_table_name = 'arkline_po_item_receipts' and tg_op = 'UPDATE' then
    if new.storage_qty_stored is distinct from old.storage_qty_stored
      and row(
        new.id, new.arkline_po_item_id, new.po_id, new.sku_induk,
        new.receipt_group_id, new.size, new.received_qty, new.receive_date,
        new.is_final, new.notes, new.created_by, new.created_at,
        new.storage_queue_eligible, new.supplier_sj, new.receipt_type,
        new.source_return_batch_id, new.source_return_batch_line_id,
        new.round_number
      ) is not distinct from row(
        old.id, old.arkline_po_item_id, old.po_id, old.sku_induk,
        old.receipt_group_id, old.size, old.received_qty, old.receive_date,
        old.is_final, old.notes, old.created_by, old.created_at,
        old.storage_queue_eligible, old.supplier_sj, old.receipt_type,
        old.source_return_batch_id, old.source_return_batch_line_id,
        old.round_number
      ) then
      return new;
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
      select source_receipt_group_id into v_group_id from public.arkline_qc where id = old.arkline_qc_id;
    end if;
    if tg_op <> 'DELETE' then
      select source_receipt_group_id into v_next_group_id from public.arkline_qc where id = new.arkline_qc_id;
    end if;
  elsif tg_table_name = 'arkline_qc_reject_adjustments' then
    if tg_op <> 'INSERT' then v_cycle_id := old.qc_cycle_id; end if;
    if tg_op <> 'DELETE' then v_next_cycle_id := new.qc_cycle_id; end if;
    if exists (
      select 1 from public.arkline_qc task
      join public.arkline_reqc_grade_a_finalization_groups finalized
        on finalized.receipt_group_id = task.source_receipt_group_id
      where task.qc_cycle_id in (v_cycle_id, v_next_cycle_id)
    ) then
      raise exception 'Arkline Grade A is finalized; source adjustment cannot be changed';
    end if;
  end if;

  if exists (
    select 1 from public.arkline_reqc_grade_a_finalization_groups
    where receipt_group_id in (v_group_id, v_next_group_id)
  ) then
    raise exception 'Arkline Grade A is finalized; source data cannot be changed';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.preview_arkline_po_grade_a(uuid) from public, anon;
grant execute on function public.preview_arkline_po_grade_a(uuid) to authenticated;
revoke all on function public.finalize_arkline_po_grade_a_manual(uuid, jsonb) from public, anon;
grant execute on function public.finalize_arkline_po_grade_a_manual(uuid, jsonb) to authenticated;
revoke all on function public.store_arkline_reqc_grade_a(uuid[], bigint, text) from public, anon;
grant execute on function public.store_arkline_reqc_grade_a(uuid[], bigint, text) to authenticated;

commit;
