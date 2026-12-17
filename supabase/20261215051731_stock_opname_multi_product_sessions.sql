begin;

alter table public.warehouse_stock_opname_sessions
  add column if not exists selected_skus text[] not null default '{}';
update public.warehouse_stock_opname_sessions
set selected_skus = array[upper(btrim(selected_sku))]
where selection_mode = 'PRODUCT' and selected_sku is not null and cardinality(selected_skus) = 0;

create or replace function public.stock_opname_create_targeted_session_multi(
  p_mode text, p_scope text, p_skus text[], p_location_ids bigint[], p_notes text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_mode text := upper(btrim(coalesce(p_mode, '')));
  v_scope text := upper(btrim(coalesce(p_scope, '')));
  v_skus text[];
  v_locations bigint[];
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.count') then
    raise exception 'Not allowed to create stock opname';
  end if;
  if v_mode not in ('PRODUCT', 'LOCATION') or
     v_scope not in ('FULL', 'PALLET', 'SHELVING') or
     (v_mode = 'LOCATION' and v_scope = 'FULL') then
    raise exception 'Choose a valid stock opname mode and location type';
  end if;

  if v_mode = 'PRODUCT' then
    select array_agg(distinct upper(btrim(sku))) into v_skus from unnest(p_skus) input(sku);
    if coalesce(cardinality(v_skus), 0) = 0 or '' = any(v_skus) or
       exists (select 1 from unnest(v_skus) input(sku)
         where not exists (select 1 from public.arkline_dir_products product
           where upper(btrim(product.sku_induk)) = input.sku and product.is_active)) then
      raise exception 'Choose active Arkline products';
    end if;
    select array_agg(distinct rack.id) into v_locations
    from public.dir_rack_locations rack
    join public.warehouse_storage stock on stock.rack_location_id = rack.id
    where upper(rack.group_code) = 'ARKLINE' and rack.is_active and stock.is_active
      and upper(rack.location_type) in ('PALLET', 'SHELVING')
      and (v_scope = 'FULL' or upper(rack.location_type) = v_scope)
      and upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = any(v_skus);
  else
    v_skus := '{}';
    if coalesce(array_length(p_location_ids, 1), 0) = 0 or
       exists (select 1 from unnest(p_location_ids) requested(id)
         left join public.dir_rack_locations rack on rack.id = requested.id
         where rack.id is null or not rack.is_active or upper(rack.group_code) <> 'ARKLINE'
           or upper(rack.location_type) <> v_scope) then
      raise exception 'Choose active Arkline locations of the selected type';
    end if;
    select array_agg(distinct requested.id) into v_locations from unnest(p_location_ids) requested(id);
  end if;

  if coalesce(cardinality(v_locations), 0) = 0 then
    raise exception 'No matching stock locations were found for this session';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('arkline_stock_opname_create')::bigint);
  if exists (
    select 1 from public.warehouse_stock_opname_lines line
    join public.warehouse_stock_opname_sessions session on session.id = line.session_id
    where line.line_kind = 'LOCATION' and line.rack_location_id = any(v_locations)
      and session.status in ('IN_PROGRESS', 'REVIEW')
  ) then raise exception 'A selected location already has an active Arkline stock opname'; end if;

  insert into public.warehouse_stock_opname_sessions(scope, selection_mode, selected_sku, selected_skus, notes, created_by)
  values(v_scope, v_mode, case when cardinality(v_skus) = 1 then v_skus[1] end,
    v_skus, nullif(btrim(p_notes), ''), auth.uid())
  returning id into v_id;

  insert into public.warehouse_stock_opname_lines(session_id, rack_location_id, line_kind)
  select v_id, unnest(v_locations), 'LOCATION';

  insert into public.warehouse_stock_opname_lines(
    session_id, rack_location_id, line_kind, sku_id, item_name, size, system_qty
  )
  select v_id, stock.rack_location_id, 'ITEM',
    max(nullif(btrim(coalesce(stock.sku_id, stock.source_variant_code)), '')),
    max(stock.item_name), nullif(upper(btrim(coalesce(stock.size, ''))), ''), sum(stock.qty)
  from public.warehouse_storage stock
  where stock.is_active and stock.rack_location_id = any(v_locations)
    and (v_mode = 'LOCATION' or
      upper(btrim(coalesce(stock.sku_id, stock.source_variant_code, ''))) = any(v_skus))
  group by stock.rack_location_id,
    upper(coalesce(nullif(btrim(coalesce(stock.sku_id, stock.source_variant_code)), ''), 'NAME:' || btrim(stock.item_name))),
    upper(btrim(coalesce(stock.size, '')));

  return v_id;
end;
$$;

revoke all on function public.stock_opname_create_targeted_session_multi(text,text,text[],bigint[],text) from public, anon;
grant execute on function public.stock_opname_create_targeted_session_multi(text,text,text[],bigint[],text) to authenticated;

create or replace function public.stock_opname_restrict_product_item()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_session public.warehouse_stock_opname_sessions%rowtype;
begin
  if new.line_kind <> 'ITEM' then return new; end if;
  select * into v_session from public.warehouse_stock_opname_sessions where id = new.session_id;
  if v_session.selection_mode = 'PRODUCT' and
     not (upper(btrim(coalesce(new.sku_id, ''))) = any(v_session.selected_skus)) then
    raise exception 'Only selected SKUs may be added to this product-based session';
  end if;
  return new;
end;
$$;

create or replace function public.stock_opname_post_session(p_session_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_session public.warehouse_stock_opname_sessions%rowtype;
  v_line public.warehouse_stock_opname_lines%rowtype;
  v_stock record;
  v_current numeric;
  v_delta numeric;
  v_remaining numeric;
  v_take numeric;
  v_stock_id bigint;
  v_label text;
  v_actor text := coalesce(nullif(auth.jwt() ->> 'email', ''), auth.uid()::text);
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.post') then
    raise exception 'Not allowed to post stock opname';
  end if;
  select * into v_session from public.warehouse_stock_opname_sessions where id=p_session_id for update;
  if not found or v_session.status <> 'REVIEW' then raise exception 'Session is not ready to post'; end if;
  if exists (select 1 from public.warehouse_stock_opname_lines
    where session_id=p_session_id and ((line_kind='LOCATION' and completed_at is null)
      or (line_kind='ITEM' and counted_qty is null))) then
    raise exception 'Count and complete every location first';
  end if;

  perform 1 from public.warehouse_storage s
  join public.warehouse_stock_opname_lines loc on loc.rack_location_id=s.rack_location_id
    and loc.session_id=p_session_id and loc.line_kind='LOCATION'
  where s.is_active and (v_session.selection_mode='LOCATION' or
    upper(btrim(coalesce(s.sku_id, s.source_variant_code, ''))) = any(v_session.selected_skus))
  order by s.id for update of s;

  if exists (
    select 1 from public.warehouse_storage s
    join public.warehouse_stock_opname_lines loc on loc.rack_location_id=s.rack_location_id
      and loc.session_id=p_session_id and loc.line_kind='LOCATION'
    where s.is_active
      and (v_session.selection_mode='LOCATION' or
        upper(btrim(coalesce(s.sku_id, s.source_variant_code, ''))) = any(v_session.selected_skus))
      and not exists (
        select 1 from public.warehouse_stock_opname_lines item
        where item.session_id=p_session_id and item.rack_location_id=s.rack_location_id
          and item.line_kind='ITEM'
          and upper(coalesce(nullif(btrim(item.sku_id),''),'NAME:'||btrim(item.item_name)))
            = upper(coalesce(nullif(btrim(s.sku_id),''),'NAME:'||btrim(s.item_name)))
          and upper(coalesce(btrim(item.size),''))=upper(coalesce(btrim(s.size),''))
      )
  ) then raise exception 'New stock appeared during counting. Cancel and start a fresh session'; end if;

  for v_line in select * from public.warehouse_stock_opname_lines
    where session_id=p_session_id and line_kind='ITEM' order by rack_location_id,id
  loop
    select coalesce(sum(s.qty),0) into v_current from public.warehouse_storage s
    where s.rack_location_id=v_line.rack_location_id and s.is_active
      and upper(coalesce(nullif(btrim(s.sku_id),''),'NAME:'||btrim(s.item_name)))
        = upper(coalesce(nullif(btrim(v_line.sku_id),''),'NAME:'||btrim(v_line.item_name)))
      and upper(coalesce(btrim(s.size),''))=upper(coalesce(btrim(v_line.size),''));
    if v_current <> v_line.system_qty then
      raise exception 'Stock changed during counting for SKU % at location %. Recount this session',
        v_line.sku_id, v_line.rack_location_id;
    end if;
    v_delta := v_line.counted_qty - v_line.system_qty;
    if v_delta = 0 then continue; end if;
    select l.location_type || ' / ' || l.location_id || ' / ' || l.location_code ||
      coalesce(' / ' || l.sub_location, '') into v_label
    from public.dir_rack_locations l where l.id=v_line.rack_location_id;
    v_stock_id := null;

    if v_delta > 0 then
      select s.id into v_stock_id from public.warehouse_storage s
      where s.rack_location_id=v_line.rack_location_id and s.is_active
        and upper(coalesce(nullif(btrim(s.sku_id),''),'NAME:'||btrim(s.item_name)))
          = upper(coalesce(nullif(btrim(v_line.sku_id),''),'NAME:'||btrim(v_line.item_name)))
        and upper(coalesce(btrim(s.size),''))=upper(coalesce(btrim(v_line.size),''))
      order by s.qty,s.id limit 1;
      if v_stock_id is null then
        insert into public.warehouse_storage(rack_location_id,sku_id,item_name,size,qty,brand_code,updated_by)
        values(v_line.rack_location_id,v_line.sku_id,v_line.item_name,v_line.size,v_delta,'ARK',v_actor)
        returning id into v_stock_id;
      else
        update public.warehouse_storage set qty=qty+v_delta,updated_at=now(),updated_by=v_actor
          where id=v_stock_id;
      end if;
    else
      v_remaining := -v_delta;
      for v_stock in select s.id,s.qty from public.warehouse_storage s
        where s.rack_location_id=v_line.rack_location_id and s.is_active and s.qty>0
          and upper(coalesce(nullif(btrim(s.sku_id),''),'NAME:'||btrim(s.item_name)))
            = upper(coalesce(nullif(btrim(v_line.sku_id),''),'NAME:'||btrim(v_line.item_name)))
          and upper(coalesce(btrim(s.size),''))=upper(coalesce(btrim(v_line.size),''))
        order by s.id
      loop
        v_take := least(v_stock.qty,v_remaining);
        update public.warehouse_storage set qty=qty-v_take,updated_at=now(),updated_by=v_actor
          where id=v_stock.id;
        v_stock_id := coalesce(v_stock_id,v_stock.id);
        v_remaining := v_remaining-v_take;
        exit when v_remaining=0;
      end loop;
      if v_remaining<>0 then raise exception 'Insufficient source stock for SKU %',v_line.sku_id; end if;
    end if;

    insert into public.warehouse_storage_movements(
      warehouse_storage_id,stock_opname_line_id,movement_type,qty,
      from_location_label,to_location_label,item_name,size,sku_id,created_by
    ) values(
      v_stock_id,v_line.id,case when v_delta>0 then 'STOCK_OPNAME_IN' else 'STOCK_OPNAME_OUT' end,
      abs(v_delta),case when v_delta<0 then v_label else 'Stock Opname' end,
      case when v_delta>0 then v_label else 'Stock Opname' end,
      v_line.item_name,v_line.size,v_line.sku_id,v_actor
    );
  end loop;

  update public.warehouse_stock_opname_sessions set status='POSTED',posted_by=auth.uid(),posted_at=now()
  where id=p_session_id;
end;
$$;

commit;
