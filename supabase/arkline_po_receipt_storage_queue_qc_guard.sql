-- Keep the shared finalized-source trigger safe across tables with different row shapes.
begin;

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

commit;
