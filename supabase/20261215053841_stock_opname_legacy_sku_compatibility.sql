begin;

create or replace function public.stock_opname_sync_selected_skus()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.selection_mode = 'PRODUCT' and cardinality(new.selected_skus) = 0
     and nullif(btrim(new.selected_sku), '') is not null then
    new.selected_skus := array[upper(btrim(new.selected_sku))];
  end if;
  return new;
end;
$$;

create trigger stock_opname_sync_selected_skus
before insert or update of selection_mode, selected_sku, selected_skus
on public.warehouse_stock_opname_sessions
for each row execute function public.stock_opname_sync_selected_skus();

revoke all on function public.stock_opname_sync_selected_skus() from public, anon, authenticated;

commit;
