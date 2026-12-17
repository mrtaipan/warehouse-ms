-- Use Arkline Reject Storage as a restock fallback when no matching WMS stock remains.
begin;

create or replace function public.list_arkline_restock_reject_sources(p_request_id uuid)
returns table(koli_number text, source_ids uuid[], available_qty bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_request public.restock_request%rowtype;
  v_sku text;
  v_size_key text;
begin
  if (select auth.uid()) is null then raise exception 'Authentication is required'; end if;
  select * into v_request from public.restock_request where id = p_request_id;
  if not found or v_request.source_type <> 'ARKLINE' or v_request.request_status <> 'open' then
    raise exception 'Open Arkline restock request not found';
  end if;
  v_sku := substring(pg_catalog.regexp_replace(upper(coalesce(v_request.source_sku_id, v_request.search_term, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}');
  v_size_key := (public.warehouse_size_aliases(v_request.size))[1];

  return query
  with balances as (
    select line.id, batch.storage_number,
      greatest(line.qty::bigint - coalesce(outbound.qty, 0), 0) as available
    from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
    left join lateral (
      select sum(released.qty)::bigint as qty
      from public.warehouse_reject_storage_outbounds released
      where released.arkline_line_id = line.id
    ) outbound on true
    where batch.status = 'STORED'
      and substring(pg_catalog.regexp_replace(upper(coalesce(batch.sku_induk, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku
      and (public.warehouse_size_aliases(line.size))[1] = v_size_key
  )
  select balance.storage_number, array_agg(balance.id order by balance.id), sum(balance.available)::bigint
  from balances balance
  where balance.available > 0
  group by balance.storage_number
  order by
    case when coalesce((substring(balance.storage_number from '([0-9]+)[[:space:]]*$'))::bigint, -1) = 48 then 0 else 1 end,
    coalesce((substring(balance.storage_number from '([0-9]+)[[:space:]]*$'))::bigint, -1) desc,
    balance.storage_number desc;
end;
$$;

revoke all on function public.list_arkline_restock_reject_sources(uuid) from public, anon;
grant execute on function public.list_arkline_restock_reject_sources(uuid) to authenticated;

create or replace function public.complete_arkline_restock_from_reject(
  p_request_id uuid,
  p_source_ids uuid[],
  p_qty integer,
  p_reason text,
  p_destination text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.restock_request%rowtype;
  v_source_ids uuid[];
  v_line record;
  v_sku text;
  v_size_key text;
  v_koli text;
  v_available bigint;
  v_remaining integer := p_qty;
  v_take integer;
  v_actor text := coalesce(nullif((select auth.jwt()) ->> 'email', ''), (select auth.uid())::text);
  v_label text;
  v_has_wms_stock boolean;
begin
  if (select auth.uid()) is null or not exists (
    select 1 from public.dir_user_profiles profile
    where profile.authenticated_id = (select auth.uid()) and profile.role in ('qc_coordinator', 'admin')
  ) then
    raise exception 'Authorized Issue only by QC Coordinator';
  end if;
  if p_qty is null or p_qty < 1 then raise exception 'Release quantity must be positive'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'A release reason is required'; end if;
  if nullif(btrim(p_destination), '') is null then raise exception 'A release destination is required'; end if;
  if p_source_ids is null or cardinality(p_source_ids) = 0 then raise exception 'Choose a reject koli source'; end if;

  select * into v_request from public.restock_request where id = p_request_id for update;
  if not found or v_request.source_type <> 'ARKLINE' or v_request.request_status <> 'open' then
    raise exception 'Open Arkline restock request not found';
  end if;
  if p_qty > v_request.qty then raise exception 'Release qty cannot exceed the requested quantity'; end if;

  v_sku := substring(pg_catalog.regexp_replace(upper(coalesce(v_request.source_sku_id, v_request.search_term, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}');
  v_size_key := (public.warehouse_size_aliases(v_request.size))[1];
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(coalesce(v_sku, p_request_id::text)), pg_catalog.hashtext(v_size_key));

  select exists (
    select 1
    from public.warehouse_storage stock
    join public.dir_rack_locations location on location.id = stock.rack_location_id
    where upper(coalesce(location.group_code, '')) = 'ARKLINE'
      and upper(coalesce(location.location_type, '')) in ('PALLET', 'SHELVING')
      and stock.qty > 0
      and substring(pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku
      and public.warehouse_sizes_match(stock.size, v_request.size, null)
  ) into v_has_wms_stock;
  if v_has_wms_stock then raise exception 'Matching WMS stock is available; use the WMS source'; end if;

  select array_agg(source_id order by source_id) into v_source_ids
  from (select distinct unnest(p_source_ids) as source_id) selected;
  perform line.id from public.arkline_qc_rejection_storage_lines line
    where line.id = any(v_source_ids) order by line.id for update;
  if (select count(*) from public.arkline_qc_rejection_storage_lines line where line.id = any(v_source_ids)) <> cardinality(v_source_ids) then
    raise exception 'Reject storage source was not found';
  end if;
  if exists (
    select 1 from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
    where line.id = any(v_source_ids) and (
      batch.status <> 'STORED'
      or substring(pg_catalog.regexp_replace(upper(coalesce(batch.sku_induk, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') is distinct from v_sku
      or (public.warehouse_size_aliases(line.size))[1] <> v_size_key
    )
  ) then raise exception 'Reject source product or size differs from request'; end if;

  select min(batch.storage_number), count(distinct batch.storage_number)
  into v_koli, v_available
  from public.arkline_qc_rejection_storage_lines line
  join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
  where line.id = any(v_source_ids);
  if v_available <> 1 then raise exception 'Choose reject items from one koli'; end if;

  select coalesce(sum(greatest(line.qty::bigint - coalesce(outbound.qty, 0), 0)), 0)
  into v_available
  from public.arkline_qc_rejection_storage_lines line
  left join lateral (
    select sum(released.qty)::bigint as qty from public.warehouse_reject_storage_outbounds released
    where released.arkline_line_id = line.id
  ) outbound on true
  where line.id = any(v_source_ids);
  if v_available < p_qty then raise exception 'Only % unit(s) remain in the selected reject koli', v_available; end if;

  v_label := 'Reject Storage / ' || case when v_koli ~* '^koli([[:space:]]|$)' then v_koli else 'Koli ' || v_koli end;
  for v_line in
    select line.id, greatest(line.qty - coalesce(outbound.qty, 0), 0)::integer as available
    from public.arkline_qc_rejection_storage_lines line
    left join lateral (
      select sum(released.qty)::integer as qty from public.warehouse_reject_storage_outbounds released
      where released.arkline_line_id = line.id
    ) outbound on true
    where line.id = any(v_source_ids) order by line.id
  loop
    exit when v_remaining = 0;
    v_take := least(v_remaining, v_line.available);
    if v_take > 0 then
      insert into public.warehouse_reject_storage_outbounds(arkline_line_id, qty, reason, destination, released_by)
      values(v_line.id, v_take, btrim(p_reason), btrim(p_destination), v_actor);
      v_remaining := v_remaining - v_take;
    end if;
  end loop;
  if v_remaining > 0 then raise exception 'Reject koli balance changed; refresh and try again'; end if;

  update public.restock_request
  set take_from = v_label, storage_id = null, source_sku_id = coalesce(source_sku_id, search_term),
      fulfilled_qty = p_qty, request_status = 'completed', completed_at = now(), completed_by = v_actor
  where id = p_request_id;
  return p_request_id;
end;
$$;

revoke all on function public.complete_arkline_restock_from_reject(uuid, uuid[], integer, text, text) from public, anon;
grant execute on function public.complete_arkline_restock_from_reject(uuid, uuid[], integer, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
