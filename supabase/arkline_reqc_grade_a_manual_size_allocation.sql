begin;

create or replace function public.finalize_arkline_reqc_grade_a_manual(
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
    raise exception 'Not allowed to finalize Arkline Re-QC Grade A';
  end if;
  if jsonb_typeof(p_size_allocation) <> 'array' then
    raise exception 'Enter Grade A qty by size';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    (select r.source_return_batch_id::text || ':' || r.receive_date::text
     from public.arkline_po_item_receipts r
     where r.receipt_group_id = p_receipt_group_id
       and r.receipt_type = 'REWORK_RETURN' limit 1), 0));

  v_preview := public.preview_arkline_reqc_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean and v_preview->>'reason' not in (
    'Reject qty exceeds the received qty for a size.',
    'Grade A by size does not match the graded Grade A total.'
  ) then raise exception '%', v_preview->>'reason'; end if;
  select array_agg(value::uuid) into v_group_ids
  from jsonb_array_elements_text(v_preview->'receipt_group_ids') value;
  perform 1 from public.arkline_po_item_receipts where receipt_group_id = any(v_group_ids) for update;
  perform 1 from public.arkline_qc where source_receipt_group_id = any(v_group_ids) for update;
  v_preview := public.preview_arkline_reqc_grade_a(p_receipt_group_id);
  if not (v_preview->>'ready')::boolean and v_preview->>'reason' not in (
    'Reject qty exceeds the received qty for a size.',
    'Grade A by size does not match the graded Grade A total.'
  ) then raise exception '%', v_preview->>'reason'; end if;

  select coalesce(sum((item->>'qty')::integer), 0), coalesce(bool_or(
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
  select v_finalization_id, upper(trim(item->>'size')), sum((item->>'qty')::integer)::integer
  from jsonb_array_elements(p_size_allocation) item
  where (item->>'qty')::integer > 0
  group by upper(trim(item->>'size'));

  return v_finalization_id;
end;
$$;

revoke all on function public.finalize_arkline_reqc_grade_a_manual(uuid, jsonb) from public, anon;
grant execute on function public.finalize_arkline_reqc_grade_a_manual(uuid, jsonb) to authenticated;

commit;
