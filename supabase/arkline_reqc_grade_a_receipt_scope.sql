-- Run arkline_reqc_grade_a_new_receipts_only.sql before applying this version.
-- One finalization covers unfinalized receipts for a PO item (or No-PO SKU) and receive date.
begin;

create table if not exists public.arkline_reqc_grade_a_finalization_groups (
  receipt_group_id uuid primary key,
  finalization_id uuid not null references public.arkline_reqc_grade_a_finalizations(id),
  created_at timestamptz not null default now()
);

insert into public.arkline_reqc_grade_a_finalization_groups (receipt_group_id, finalization_id)
select receipt_group_id, id from public.arkline_reqc_grade_a_finalizations
on conflict (receipt_group_id) do nothing;

create index if not exists arkline_reqc_grade_a_finalization_groups_finalization_idx
  on public.arkline_reqc_grade_a_finalization_groups(finalization_id);

alter table public.arkline_reqc_grade_a_finalization_groups enable row level security;
revoke all on public.arkline_reqc_grade_a_finalization_groups from public, anon, authenticated;
grant select on public.arkline_reqc_grade_a_finalization_groups to authenticated;

drop policy if exists arkline_reqc_grade_a_finalization_groups_read
on public.arkline_reqc_grade_a_finalization_groups;
create policy arkline_reqc_grade_a_finalization_groups_read
on public.arkline_reqc_grade_a_finalization_groups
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
  v_return_numbers jsonb;
  v_receive_date date;
  v_group_ids uuid[];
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
  v_eligible boolean;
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
    raise exception 'Not allowed to review Arkline Re-QC Grade A';
  end if;

  select r.source_return_batch_id, r.arkline_po_item_id, r.po_id,
    r.sku_induk, r.receive_date
  into v_batch_id, v_item_id, v_po_id, v_sku, v_receive_date
  from public.arkline_po_item_receipts r
  where r.receipt_group_id = p_receipt_group_id
    and r.receipt_type = 'REWORK_RETURN'
  limit 1;

  if v_batch_id is null then
    return jsonb_build_object('receipt_group_id', p_receipt_group_id,
      'receipt_group_ids', jsonb_build_array(p_receipt_group_id),
      'ready', false, 'reason', 'No returned receipt group was found.');
  end if;

  select return_number into v_return_number
  from public.arkline_qc_return_batches where id = v_batch_id;

  select g.finalization_id into v_finalization_id
  from public.arkline_reqc_grade_a_finalization_groups g
  where g.receipt_group_id = p_receipt_group_id;

  if v_finalization_id is not null then
    select array_agg(g.receipt_group_id order by g.receipt_group_id)
    into v_group_ids
    from public.arkline_reqc_grade_a_finalization_groups g
    where g.finalization_id = v_finalization_id;
    select f.received_qty, f.grade_a_qty, f.grade_b_qty, f.grade_c_qty, f.model_name
    into v_received, v_a, v_b, v_c, v_model
    from public.arkline_reqc_grade_a_finalizations f where f.id = v_finalization_id;
    select coalesce(jsonb_agg(distinct b.return_number order by b.return_number), '[]'::jsonb)
    into v_return_numbers
    from public.arkline_po_item_receipts r
    join public.arkline_qc_return_batches b on b.id = r.source_return_batch_id
    where r.receipt_group_id = any(v_group_ids);
    select coalesce(jsonb_agg(jsonb_build_object('size', q.size, 'qty_a', q.qty)
      order by q.size), '[]'::jsonb)
    into v_sizes from public.arkline_reqc_grade_a_queue q
    where q.finalization_id = v_finalization_id;
    return jsonb_build_object(
      'receipt_group_id', p_receipt_group_id, 'receipt_group_ids', v_group_ids,
      'return_batch_id', v_batch_id, 'return_number', v_return_number,
      'return_numbers', v_return_numbers,
      'receive_date', v_receive_date, 'received_qty', v_received,
      'grade_a_qty', v_a, 'grade_b_qty', v_b, 'grade_c_qty', v_c,
      'reject_detail_qty', v_b + v_c, 'model_name', v_model,
      'sizes', v_sizes, 'finalization_id', v_finalization_id,
      'ready', false, 'reason', 'Grade A was already finalized for these return receipts.');
  end if;

  select bool_and(r.storage_queue_eligible)
  into v_eligible
  from public.arkline_po_item_receipts r
  where r.receipt_group_id = p_receipt_group_id
    and r.receipt_type = 'REWORK_RETURN';

  select array_agg(distinct r.receipt_group_id order by r.receipt_group_id),
    count(*), coalesce(sum(r.received_qty), 0)
  into v_group_ids, v_receipt_count, v_received
  from public.arkline_po_item_receipts r
  where r.arkline_po_item_id is not distinct from v_item_id
    and r.po_id is not distinct from v_po_id
    and r.sku_induk is not distinct from v_sku
    and r.receive_date = v_receive_date
    and r.receipt_type = 'REWORK_RETURN'
    and r.storage_queue_eligible is not distinct from v_eligible
    and r.source_return_batch_id is not null
    and r.receipt_group_id is not null
    and not exists (
      select 1 from public.arkline_reqc_grade_a_finalization_groups g
      where g.receipt_group_id = r.receipt_group_id
    );

  if v_group_ids is null then
    v_reason := 'No unfinalized receipt group was found.';
    v_group_ids := array[p_receipt_group_id];
  end if;

  select coalesce(jsonb_agg(distinct b.return_number order by b.return_number), '[]'::jsonb)
  into v_return_numbers
  from public.arkline_po_item_receipts r
  join public.arkline_qc_return_batches b on b.id = r.source_return_batch_id
  where r.receipt_group_id = any(v_group_ids);

  select count(*), count(*) filter (where t.status <> 'done'),
    coalesce(sum(t.allocated_qty), 0), coalesce(sum(t.qty_a), 0),
    coalesce(sum(t.qty_b), 0), coalesce(sum(t.qty_c), 0), max(t.model_name)
  into v_task_count, v_unfinished, v_allocated, v_a, v_b, v_c, v_model
  from public.arkline_qc t
  where t.source_receipt_group_id = any(v_group_ids) and t.qc_type = 'RE_QC';

  for v_adjustment in
    select adjustment.*
    from public.arkline_qc_reject_adjustments adjustment
    where adjustment.qc_cycle_id in (
      select distinct t.qc_cycle_id from public.arkline_qc t
      where t.source_receipt_group_id = any(v_group_ids) and t.qc_type = 'RE_QC'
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

  select coalesce(sum(d.qty) filter (where d.grade = 'B'), 0),
    coalesce(sum(d.qty) filter (where d.grade = 'C'), 0)
  into v_detail_b, v_detail_c
  from public.arkline_qc_reject_details d
  join public.arkline_qc t on t.id = d.arkline_qc_id
  where t.source_receipt_group_id = any(v_group_ids) and t.qc_type = 'RE_QC';

  with received as (
    select upper(trim(r.size)) as size, sum(r.received_qty)::integer as qty
    from public.arkline_po_item_receipts r
    where r.receipt_group_id = any(v_group_ids) and r.receipt_type = 'REWORK_RETURN'
    group by upper(trim(r.size))
  ), rejected as (
    select upper(trim(d.size)) as size, sum(d.qty)::integer as qty
    from public.arkline_qc_reject_details d
    join public.arkline_qc t on t.id = d.arkline_qc_id
    where t.source_receipt_group_id = any(v_group_ids) and t.qc_type = 'RE_QC'
    group by upper(trim(d.size))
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

  if not v_eligible then
    v_reason := 'Historical return receipt; Grade A finalization is unavailable.';
  elsif v_receipt_count = 0 then
    v_reason := 'No returned receipt was found.';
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
    'receipt_group_id', p_receipt_group_id, 'receipt_group_ids', v_group_ids,
    'return_batch_id', v_batch_id, 'return_number', v_return_number,
    'return_numbers', v_return_numbers,
    'receive_date', v_receive_date, 'arkline_po_item_id', v_item_id,
    'po_id', v_po_id, 'sku_induk', v_sku, 'model_name', v_model,
    'received_qty', v_received, 'grade_a_qty', v_a,
    'grade_b_qty', v_b, 'grade_c_qty', v_c,
    'reject_detail_qty', v_detail_b + v_detail_c,
    'sizes', v_sizes, 'finalization_id', null,
    'eligible', v_eligible, 'ready', v_reason = '', 'reason', v_reason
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
  v_group_ids uuid[];
  v_finalization_id uuid;
begin
  if auth.uid() is null or not public.reqc_has_permission('qc.confirmation.edit') then
    raise exception 'Not allowed to finalize Arkline Re-QC Grade A';
  end if;

  -- Serialize concurrent finalizations for the same PO item (or No-PO SKU) and receipt date.
  perform pg_advisory_xact_lock(hashtextextended(
    (select coalesce(
       r.arkline_po_item_id::text,
       'NO_PO:' || coalesce(upper(trim(r.sku_induk)), 'UNKNOWN')
     ) || ':' || coalesce(r.po_id, '') || ':' || r.receive_date::text
     from public.arkline_po_item_receipts r
     where r.receipt_group_id = p_receipt_group_id
       and r.receipt_type = 'REWORK_RETURN' limit 1), 0));

  v_preview := public.preview_arkline_reqc_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean then
    raise exception '%', v_preview->>'reason';
  end if;
  select array_agg(value::uuid) into v_group_ids
  from jsonb_array_elements_text(v_preview->'receipt_group_ids') value;

  perform 1 from public.arkline_po_item_receipts
  where receipt_group_id = any(v_group_ids) for update;
  perform 1 from public.arkline_qc
  where source_receipt_group_id = any(v_group_ids) for update;

  -- Recheck under row locks, including any concurrent edits to details/adjustments.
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

  insert into public.arkline_reqc_grade_a_finalization_groups (receipt_group_id, finalization_id)
  select unnest(v_group_ids), v_finalization_id;

  insert into public.arkline_reqc_grade_a_queue (finalization_id, size, qty)
  select v_finalization_id, item->>'size', (item->>'qty_a')::integer
  from jsonb_array_elements(v_preview->'sizes') item
  where (item->>'qty_a')::integer > 0;

  return v_finalization_id;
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
  if tg_table_name = 'arkline_po_item_receipts' then
    if tg_op = 'UPDATE' then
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
      join public.arkline_reqc_grade_a_finalization_groups finalized
        on finalized.receipt_group_id = task.source_receipt_group_id
      where task.qc_cycle_id in (v_cycle_id, v_next_cycle_id)
    ) then
      raise exception 'Arkline Re-QC Grade A is finalized; source adjustment cannot be changed';
    end if;
  end if;

  if exists (
    select 1 from public.arkline_reqc_grade_a_finalization_groups
    where receipt_group_id in (v_group_id, v_next_group_id)
  ) then
    raise exception 'Arkline Re-QC Grade A is finalized; source data cannot be changed';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

commit;
