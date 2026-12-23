-- Use one eligibility flag for receipt putaway and Re-QC Grade A finalization.
begin;

update public.arkline_po_item_receipts
set storage_queue_eligible = false
where storage_queue_eligible is distinct from false;

alter table public.arkline_po_item_receipts
  alter column storage_queue_eligible set default true;

alter table public.arkline_po_item_receipts
  drop column if exists grade_a_finalization_eligible;

commit;
