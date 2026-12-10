begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'arkline_po_item_receipts'
      and column_name = 'grade_a_finalization_eligible'
  ) then
    alter table public.arkline_po_item_receipts
      add column grade_a_finalization_eligible boolean not null default true;

    -- Existing unfinalized receipts remain visible without creating Grade A stock.
    update public.arkline_po_item_receipts receipt
    set grade_a_finalization_eligible = false
    where receipt.receipt_type = 'REWORK_RETURN'
      and not exists (
        select 1 from public.arkline_reqc_grade_a_finalization_groups finalized
        where finalized.receipt_group_id = receipt.receipt_group_id
      );
  end if;
end;
$$;

commit;
