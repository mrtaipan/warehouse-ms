-- Allow manual Arkline reject registration without consuming a WMS source.
begin;

alter table public.arkline_qc_rejection_storage_batches
  drop constraint if exists arkline_rejection_inventory_source_check;
alter table public.arkline_qc_rejection_storage_batches
  add constraint arkline_rejection_inventory_source_check check (
    (inventory_source is null and source_warehouse_storage_id is null and source_restock_request_id is null)
    or (inventory_source = 'SHELVING' and source_restock_request_id is null)
    or (inventory_source = 'PALLET_RESTOCK' and source_warehouse_storage_id is null and source_restock_request_id is not null)
    or (inventory_source = 'OTHER' and source_warehouse_storage_id is null and source_restock_request_id is null)
  );

do $$
declare
  v_function text := pg_catalog.pg_get_functiondef(
    'public.register_arkline_rejection_storage_item(text,text,text,text,uuid,integer,date,text,text,text,bigint,uuid)'::regprocedure
  );
  v_original text;
begin
  v_original := $q$if p_inventory_source not in ('SHELVING', 'PALLET_RESTOCK') then
    raise exception 'Choose Shelving or Restock Pallet as the reject source';$q$;
  if pg_catalog.strpos(v_function, v_original) = 0 then
    raise exception 'Unexpected Arkline reject registration function; update it manually to support Other';
  end if;
  v_function := pg_catalog.replace(v_function, v_original,
    $q$if p_inventory_source not in ('SHELVING', 'PALLET_RESTOCK', 'OTHER') then
    raise exception 'Choose Shelving, Restock Pallet, or Other as the reject source';$q$);

  v_original := $q$  else
    if p_source_restock_request_id is null or p_source_warehouse_storage_id is not null then$q$;
  if pg_catalog.strpos(v_function, v_original) = 0 then
    raise exception 'Could not locate pallet source branch in Arkline reject registration function';
  end if;
  v_function := pg_catalog.replace(v_function, v_original,
    $q$  elsif p_inventory_source = 'PALLET_RESTOCK' then
    if p_source_restock_request_id is null or p_source_warehouse_storage_id is not null then$q$);

  v_original := $q$  v_batch_id := public.create_arkline_qc_rejection_storage_batch($q$;
  if pg_catalog.strpos(v_function, v_original) = 0 then
    raise exception 'Could not locate Arkline reject batch creation';
  end if;
  v_function := pg_catalog.replace(v_function, v_original,
    $q$  if p_inventory_source = 'OTHER' then
    v_source_label := 'Other source; no stock deducted';
  end if;

  v_batch_id := public.create_arkline_qc_rejection_storage_batch($q$);

  v_original := $q$stock_applied_at = case when p_inventory_source = 'SHELVING' and p_source_warehouse_storage_id is null then null else now() end$q$;
  if pg_catalog.strpos(v_function, v_original) > 0 then
    v_function := pg_catalog.replace(v_function, v_original,
      $q$stock_applied_at = case when p_inventory_source = 'OTHER' or (p_inventory_source = 'SHELVING' and p_source_warehouse_storage_id is null) then null else now() end$q$);
  else
    v_original := $q$stock_applied_at = now()$q$;
    if pg_catalog.strpos(v_function, v_original) = 0 then
      raise exception 'Could not locate reject source applied timestamp';
    end if;
    v_function := pg_catalog.replace(v_function, v_original,
      $q$stock_applied_at = case when p_inventory_source = 'OTHER' then null else now() end$q$);
  end if;

  v_original := $q$  else
    perform pg_catalog.set_config('warehouse.arkline_reject_batch_id', v_batch_id::text, true);$q$;
  if pg_catalog.strpos(v_function, v_original) = 0 then
    raise exception 'Could not locate pallet stock credit branch in Arkline reject registration function';
  end if;
  v_function := pg_catalog.replace(v_function, v_original,
    $q$  elsif p_inventory_source = 'PALLET_RESTOCK' then
    perform pg_catalog.set_config('warehouse.arkline_reject_batch_id', v_batch_id::text, true);$q$);

  execute v_function;
end;
$$;

notify pgrst, 'reload schema';
commit;
