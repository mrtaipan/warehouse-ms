-- Shared eligibility for Arkline receipt storage and Grade A finalization.
begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'arkline_po_item_receipts'
      and column_name = 'storage_queue_eligible'
  ) then
    alter table public.arkline_po_item_receipts
      add column storage_queue_eligible boolean not null default false;
    alter table public.arkline_po_item_receipts
      alter column storage_queue_eligible set default true;
  end if;
end;
$$;

commit;
