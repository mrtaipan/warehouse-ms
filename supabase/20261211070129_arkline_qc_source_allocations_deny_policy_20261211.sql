begin;

drop policy if exists arkline_qc_source_inventory_allocations_internal_only
  on public.arkline_qc_source_inventory_allocations;
create policy arkline_qc_source_inventory_allocations_internal_only
  on public.arkline_qc_source_inventory_allocations
  for all to authenticated using (false) with check (false);

commit;
