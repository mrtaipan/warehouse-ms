-- Consolidate Shelving Queue identity into sku_id.
-- Keep upstream source_variant_code columns unchanged.
begin;

lock table public.warehouse_shelving_queue in access exclusive mode;

do $guard$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public.complete_arkline_restock_request(uuid, bigint, integer)'::regprocedure) is distinct from '84d2a9f75728a92976bbc75f0d0a1cf4' then
    raise exception 'Function public.complete_arkline_restock_request(uuid, bigint, integer) changed; regenerate the Shelving Queue migration';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.complete_delivery_return_cases(jsonb)'::regprocedure) is distinct from '1cca4acd2e94ff4df67652da7eeddb0d' then
    raise exception 'Function public.complete_delivery_return_cases(jsonb) changed; regenerate the Shelving Queue migration';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.confirm_reqc_grade_a_to_shelving(uuid, text)'::regprocedure) is distinct from 'b25810afd24d4e6b13bcfeed8ecd08d1' then
    raise exception 'Function public.confirm_reqc_grade_a_to_shelving(uuid, text) changed; regenerate the Shelving Queue migration';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.receive_warehouse_loan_return(uuid, integer, text, bigint)'::regprocedure) is distinct from '1ebbf2beb5b7df708e5f4050081355e7' then
    raise exception 'Function public.receive_warehouse_loan_return(uuid, integer, text, bigint) changed; regenerate the Shelving Queue migration';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.store_arkline_delivery_rejects(bigint[])'::regprocedure) is distinct from '89ff700ca3a89c2188afd0f9f658e460' then
    raise exception 'Function public.store_arkline_delivery_rejects(bigint[]) changed; regenerate the Shelving Queue migration';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.store_mob_oi_delivery_rejects(bigint[])'::regprocedure) is distinct from '6798aa2e18888036e390aac4b4b94039' then
    raise exception 'Function public.store_mob_oi_delivery_rejects(bigint[]) changed; regenerate the Shelving Queue migration';
  end if;
  if exists (
    select 1 from public.warehouse_shelving_queue
    where nullif(btrim(sku_id), '') is not null
      and nullif(btrim(source_variant_code), '') is not null
      and btrim(sku_id) <> btrim(source_variant_code)
  ) then
    raise exception 'Shelving Queue has conflicting SKU and source variant values; reconcile before migration';
  end if;
end;
$guard$;

update public.warehouse_shelving_queue
set sku_id = nullif(btrim(source_variant_code), '')
where nullif(btrim(sku_id), '') is null
  and nullif(btrim(source_variant_code), '') is not null;

CREATE OR REPLACE FUNCTION public.complete_arkline_restock_request(p_request_id uuid, p_source_storage_id bigint, p_fulfilled_qty integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_request public.restock_request%rowtype;
  v_source public.warehouse_storage%rowtype;
  v_source_location public.dir_rack_locations%rowtype;
  v_destination public.warehouse_storage%rowtype;
  v_destination_location public.dir_rack_locations%rowtype;
  v_source_sku text;
  v_source_size text;
  v_sku_key text;
  v_size_key text;
  v_source_size_key text;
  v_source_label text := 'Location is not found';
  v_actor text;
  v_excess integer;
  v_location_count integer := 0;
  v_destination_type text := 'NONE';
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication is required';
  end if;
  if p_fulfilled_qty is null or p_fulfilled_qty <= 0 then
    raise exception 'Actual take qty must be greater than zero';
  end if;
  if p_source_storage_id is null then
    raise exception 'Choose an Arkline pallet as the restock source';
  end if;

  select * into v_request
  from public.restock_request
  where id = p_request_id;
  if not found then
    raise exception 'Restock request not found';
  end if;

  if p_source_storage_id is not null then
    select coalesce(nullif(trim(sku_id), ''), nullif(trim(source_variant_code), '')), size
    into v_source_sku, v_source_size
    from public.warehouse_storage
    where id = p_source_storage_id;
  end if;
  v_sku_key := substring(
    pg_catalog.regexp_replace(upper(coalesce(v_source_sku, v_request.search_term, '')), '[^A-Z0-9]', '', 'g')
    from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
  );
  v_size_key := (public.warehouse_size_aliases(coalesce(nullif(trim(v_request.size), ''), v_source_size)))[1];

  -- Use the same SKU/size lock as upload settlement before touching stock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(coalesce(v_sku_key, p_request_id::text)),
    pg_catalog.hashtext(v_size_key)
  );

  select * into v_request
  from public.restock_request
  where id = p_request_id
  for update;
  if upper(coalesce(v_request.source_type, '')) <> 'ARKLINE' then
    raise exception 'Only Arkline requests use this completion flow';
  end if;
  if v_request.request_status <> 'open' then
    raise exception 'This restock request has already been completed';
  end if;
  if pg_catalog.regexp_replace(upper(coalesce(v_request.size, '')), '[^A-Z0-9]', '', 'g') = '' then
    raise exception 'Arkline request size is required before completion';
  end if;

  v_actor := coalesce(nullif((select auth.jwt()) ->> 'email', ''), (select auth.uid())::text);
  v_excess := greatest(p_fulfilled_qty - v_request.qty, 0);

  if p_source_storage_id is not null then
    select * into v_source
    from public.warehouse_storage
    where id = p_source_storage_id
    for update;
    if not found then
      raise exception 'Source storage item is no longer available';
    end if;
    select * into v_source_location
    from public.dir_rack_locations
    where id = v_source.rack_location_id;
    if upper(coalesce(v_source_location.group_code, '')) <> 'ARKLINE' then
      raise exception 'Selected source is not an Arkline location';
    end if;
    if upper(coalesce(v_source_location.location_type, '')) not in ('PALLET', 'SHELVING') or v_source_location.is_picking_shelf then
      raise exception 'Arkline restock can only take from a pallet';
    end if;
    if v_source.qty < p_fulfilled_qty then
      raise exception 'Source storage quantity is no longer enough';
    end if;
    v_source_label := pg_catalog.concat_ws(' / ',
      nullif(trim(v_source_location.location_type), ''),
      nullif(trim(v_source_location.location_id::text), ''),
      nullif(trim(v_source_location.location_code), ''),
      nullif(trim(v_source_location.sub_location), '')
    );
    v_source_sku := coalesce(nullif(trim(v_source.sku_id), ''), nullif(trim(v_source.source_variant_code), ''));
    v_sku_key := substring(
      pg_catalog.regexp_replace(upper(coalesce(v_source_sku, '')), '[^A-Z0-9]', '', 'g')
      from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
    );
    v_source_size_key := (public.warehouse_size_aliases(v_source.size))[1];
    if v_source_size_key <> '' and v_size_key <> '' and v_source_size_key <> v_size_key then
      raise exception 'Selected source size does not match the request';
    end if;
    v_size_key := coalesce(nullif(v_source_size_key, ''), v_size_key);

    if v_source.qty = p_fulfilled_qty then
      delete from public.warehouse_storage where id = v_source.id;
    else
      update public.warehouse_storage
      set qty = qty - p_fulfilled_qty, updated_by = v_actor, updated_at = now()
      where id = v_source.id;
    end if;
  end if;

  if v_excess > 0 then
    -- The selected Take From row is the only row whose stock is deducted.
    -- If no source row was found, we can still place the fulfilled excess
    -- directly into the one matching Arkline shelving location.
    if (p_source_storage_id is null
        or not v_source_location.is_picking_shelf)
       and v_sku_key is not null and v_size_key <> '' then
      select count(distinct storage.rack_location_id)
      into v_location_count
      from public.warehouse_storage storage
      join public.dir_rack_locations location on location.id = storage.rack_location_id
      where upper(coalesce(location.group_code, '')) = 'ARKLINE'
        and upper(coalesce(location.location_type, '')) = 'SHELVING' and location.is_picking_shelf
        and substring(
          pg_catalog.regexp_replace(upper(coalesce(storage.sku_id, storage.source_variant_code, '')), '[^A-Z0-9]', '', 'g')
          from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
        ) = v_sku_key
        and (public.warehouse_size_aliases(storage.size))[1] = v_size_key;

      if v_location_count = 1 then
        select storage.*
        into v_destination
        from public.warehouse_storage storage
        join public.dir_rack_locations location on location.id = storage.rack_location_id
        where upper(coalesce(location.group_code, '')) = 'ARKLINE'
          and upper(coalesce(location.location_type, '')) = 'SHELVING' and location.is_picking_shelf
          and substring(
            pg_catalog.regexp_replace(upper(coalesce(storage.sku_id, storage.source_variant_code, '')), '[^A-Z0-9]', '', 'g')
            from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
          ) = v_sku_key
          and (public.warehouse_size_aliases(storage.size))[1] = v_size_key
        order by storage.id
        limit 1
        for update of storage;

        if v_destination.id is not null then
          select * into v_destination_location
          from public.dir_rack_locations
          where id = v_destination.rack_location_id;
        end if;
      end if;
    end if;

    if v_destination.id is not null then
      update public.warehouse_storage
      set qty = qty + v_excess, updated_by = v_actor, updated_at = now()
      where id = v_destination.id;

      insert into public.warehouse_storage_movements (
        warehouse_storage_id, movement_type, qty, from_location_label,
        to_location_label, item_name, size, sku_id, created_by
      ) values (
        v_destination.id, 'PUTAWAY_IN', v_excess, v_source_label,
        pg_catalog.concat_ws(' / ',
          nullif(trim(v_destination_location.location_type), ''),
          nullif(trim(v_destination_location.location_id::text), ''),
          nullif(trim(v_destination_location.location_code), ''),
          nullif(trim(v_destination_location.sub_location), '')
        ),
        coalesce(v_source.item_name, v_request.item_name),
        coalesce(v_source.size, v_request.size),
        coalesce(v_source_sku, v_request.search_term),
        v_actor
      );
      v_destination_type := 'SHELVING';
    else
      insert into public.warehouse_shelving_queue (
        restock_request_id, source_storage_id, source_location_label,
        source_pl_packing_item_id, sku_id,
        item_name, size, group_code, qty, notes, created_by
      ) values (
        p_request_id, p_source_storage_id, v_source_label,
        v_source.source_pl_packing_item_id, coalesce(v_source_sku, v_request.search_term),
        coalesce(v_source.item_name, v_request.item_name),
        coalesce(v_source.size, v_request.size), 'ARKLINE', v_excess,
        'Excess from restock request ' || p_request_id::text, v_actor
      );
      v_destination_type := 'QUEUE';
    end if;
  end if;

  update public.restock_request
  set take_from = v_source_label,
      storage_id = p_source_storage_id,
      source_sku_id = coalesce(v_source_sku, v_request.search_term),
      fulfilled_qty = p_fulfilled_qty,
      request_status = 'completed',
      completed_at = now(),
      completed_by = v_actor
  where id = p_request_id;

  return pg_catalog.jsonb_build_object(
    'request_id', p_request_id,
    'excess_qty', v_excess,
    'excess_destination', v_destination_type
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_delivery_return_cases(p_cases jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_payload jsonb;
  v_lines jsonb;
  v_line jsonb;
  v_case public.delivery_error_retur_cases%rowtype;
  v_actor text;
  v_role text;
  v_group text;
  v_source_count integer;
  v_source_line text;
  v_declared_qty integer;
  v_line_no integer;
  v_expected_qty integer;
  v_stored_qty integer;
  v_reject_qty integer;
  v_lost_qty integer;
  v_item_id bigint;
  v_sku text;
  v_sku_key text;
  v_product_name text;
  v_size text;
  v_size_key text;
  v_reject_reason text;
  v_lost_reason text;
  v_location_count integer;
  v_shelving_location_id bigint;
  v_routed_to_shelving boolean;
  v_destination record;
  v_replacement record;
  v_stock record;
  v_area_type text;
  v_remaining numeric;
  v_take numeric;
  v_external_replacement_notes text;
  v_completed integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'A signed-in user is required to complete a return';
  end if;

  if jsonb_typeof(p_cases) is distinct from 'array'
     or jsonb_array_length(p_cases) not between 1 and 50 then
    raise exception 'Select between 1 and 50 receiving cases';
  end if;

  select nullif(btrim(display_name), ''), lower(btrim(role))
  into v_actor, v_role
  from public.dir_user_profiles
  where authenticated_id = (select auth.uid())
  limit 1;

  v_actor := coalesce(v_actor, nullif(btrim((select auth.jwt() ->> 'email')), ''), (select auth.uid())::text);

  for v_payload in select value from jsonb_array_elements(p_cases) loop
    v_external_replacement_notes := '';
    select * into v_case
    from public.delivery_error_retur_cases
    where id = (v_payload ->> 'case_id')::bigint
    for update;

    if not found then
      raise exception 'Return case was not found';
    end if;
    if v_case.status_barang <> 'Sending' then
      raise exception 'Case % is no longer Sending', v_case.kode_kejadian;
    end if;
    if v_case.stock_applied_at is not null then
      raise exception 'Stock for case % has already been processed', v_case.kode_kejadian;
    end if;
    if exists (select 1 from public.delivery_return_items where case_id = v_case.id) then
      raise exception 'Case % already has return decisions', v_case.kode_kejadian;
    end if;

    v_group := upper(btrim(coalesce(v_case.group_order, '')));
    if v_group not in ('ARKLINE', 'MOB', 'OI') then
      raise exception 'Case % has an unsupported group', v_case.kode_kejadian;
    end if;
    if (v_role = 'arkline_cs' and v_group <> 'ARKLINE')
       or (v_role = 'mob_cs' and v_group <> 'MOB')
       or (v_role = 'oi_cs' and v_group <> 'OI') then
      raise exception 'Your role cannot complete case %', v_case.kode_kejadian;
    end if;

    v_lines := v_payload -> 'lines';
    if jsonb_typeof(v_lines) is distinct from 'array' then
      raise exception 'Case % needs a product inspection list', v_case.kode_kejadian;
    end if;

    select count(*) into v_source_count
    from unnest(pg_catalog.string_to_array(pg_catalog.replace(coalesce(v_case.produk_diretur, ''), chr(13), ''), chr(10))) as source_line(value)
    where btrim(value) <> '';

    if jsonb_array_length(v_lines) <> v_source_count then
      raise exception 'The returned product list changed for case %. Reopen inspection.', v_case.kode_kejadian;
    end if;

    for v_line, v_line_no in
      select value, ordinal::integer
      from jsonb_array_elements(v_lines) with ordinality as inspection(value, ordinal)
    loop
      v_expected_qty := (v_line ->> 'expected_qty')::integer;
      v_stored_qty := coalesce((v_line ->> 'stored_qty')::integer, 0);
      v_reject_qty := coalesce((v_line ->> 'reject_qty')::integer, 0);
      v_lost_qty := coalesce((v_line ->> 'lost_qty')::integer, 0);
      v_sku := nullif(upper(btrim(v_line ->> 'sku')), '');
      v_product_name := nullif(btrim(v_line ->> 'product_name'), '');
      v_size := nullif(upper(btrim(v_line ->> 'size')), '');
      v_reject_reason := nullif(btrim(v_line ->> 'reject_reason'), '');
      v_lost_reason := nullif(btrim(v_line ->> 'lost_reason'), '');
      v_shelving_location_id := nullif(btrim(v_line ->> 'shelving_location_id'), '')::bigint;
      v_location_count := 0;
      v_routed_to_shelving := false;

      select source.value into v_source_line
      from (
        select value, row_number() over (order by ordinal) as line_no
        from unnest(pg_catalog.string_to_array(pg_catalog.replace(coalesce(v_case.produk_diretur, ''), chr(13), ''), chr(10)))
          with ordinality as source_line(value, ordinal)
        where btrim(value) <> ''
      ) source
      where source.line_no = v_line_no;
      v_declared_qty := coalesce(substring(upper(v_source_line) from 'QTY:[[:space:]]*([0-9]+)')::integer, 1);

      if v_expected_qty is null or v_expected_qty <= 0 or v_expected_qty <> v_declared_qty
         or v_product_name is null
         or v_stored_qty < 0 or v_reject_qty < 0 or v_lost_qty < 0
         or v_stored_qty + v_reject_qty + v_lost_qty <> v_expected_qty then
        raise exception 'Inspect all quantities for case %, product %', v_case.kode_kejadian, v_line_no;
      end if;
      if v_reject_qty > 0 and v_reject_reason is null then
        raise exception 'Reject reason is required for case %, product %', v_case.kode_kejadian, v_line_no;
      end if;
      if v_lost_qty > 0 and v_lost_reason is null then
        raise exception 'Lost reason is required for case %, product %', v_case.kode_kejadian, v_line_no;
      end if;

      if v_stored_qty > 0 then
        if v_sku is null then
          raise exception 'SKU is required to store case %, product %', v_case.kode_kejadian, v_line_no;
        end if;

        insert into public.delivery_return_items (
          case_id, source_line_no, group_code, sku, product_name, size,
          expected_qty, outcome, qty, route_status, created_by, updated_by,
          handled_at, handled_by
        ) values (
          v_case.id, v_line_no, v_group, v_sku, v_product_name, v_size,
          v_expected_qty, 'STORED', v_stored_qty,
          'WAITING_SHELVING', v_actor, v_actor, null, null
        ) returning id into v_item_id;

        if v_group in ('ARKLINE', 'MOB') then
          if v_group = 'ARKLINE' then
            v_sku_key := substring(pg_catalog.regexp_replace(v_sku, '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}');
            v_size_key := pg_catalog.regexp_replace(coalesce(v_size, ''), '[^A-Z0-9]', '', 'g');
            if v_sku_key is null or v_size_key = '' then
              raise exception 'Arkline SKU and size are required for case %, product %', v_case.kode_kejadian, v_line_no;
            end if;
          else
            v_sku_key := pg_catalog.regexp_replace(upper(v_sku), '[^A-Z0-9]', '', 'g');
            if v_sku_key = '' then
              raise exception 'A valid MOB SKU is required for case %, product %', v_case.kode_kejadian, v_line_no;
            end if;
          end if;

          select count(distinct stock.rack_location_id) into v_location_count
          from public.warehouse_storage stock
          join public.dir_rack_locations location on location.id = stock.rack_location_id
          where upper(location.group_code) = v_group
            and upper(location.location_type) = 'SHELVING'
            and location.is_picking_shelf is true
            and (
              (v_group = 'ARKLINE' and substring(pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku_key)
              or (v_group = 'MOB' and pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') = v_sku_key)
            )
            and public.warehouse_sizes_match(stock.size, v_size);

          if v_shelving_location_id is not null and v_location_count = 0 then
            raise exception 'The selected shelving location no longer matches case %, product %', v_case.kode_kejadian, v_line_no;
          end if;
          if v_location_count > 1 and v_shelving_location_id is null then
            raise exception 'Choose a shelving location for case %, product %', v_case.kode_kejadian, v_line_no;
          end if;

          if v_shelving_location_id is not null or v_location_count = 1 then
            select stock.id as storage_id, location.location_type, location.location_id,
                   location.location_code, location.sub_location
            into v_destination
            from public.warehouse_storage stock
            join public.dir_rack_locations location on location.id = stock.rack_location_id
            where upper(location.group_code) = v_group
              and upper(location.location_type) = 'SHELVING'
              and location.is_picking_shelf is true
              and (v_shelving_location_id is null or location.id = v_shelving_location_id)
              and (
                (v_group = 'ARKLINE' and substring(pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku_key)
                or (v_group = 'MOB' and pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') = v_sku_key)
              )
              and public.warehouse_sizes_match(stock.size, v_size)
            order by stock.id
            limit 1
            for update of stock;

            if not found then
              raise exception 'Shelving changed while processing case %, product %', v_case.kode_kejadian, v_line_no;
            end if;

            update public.warehouse_storage
            set qty = coalesce(qty, 0) + v_stored_qty, updated_by = v_actor, updated_at = now()
            where id = v_destination.storage_id;

            update public.delivery_return_items
            set route_status = 'STORED', handled_at = now(), handled_by = v_actor
            where id = v_item_id;

            insert into public.warehouse_storage_movements (
              warehouse_storage_id, delivery_return_item_id, movement_type, qty,
              from_location_label, to_location_label, item_name, size, sku_id, created_by
            ) values (
              v_destination.storage_id, v_item_id, 'CUSTOMER_RETURN_IN', v_stored_qty,
              'CUSTOMER RETURN / ' || v_case.kode_kejadian,
              pg_catalog.concat_ws(' / ', v_destination.location_type, v_destination.location_id,
                v_destination.location_code, nullif(v_destination.sub_location, '')),
              v_product_name, v_size, v_sku, v_actor
            );
            v_routed_to_shelving := true;
          end if;
        end if;

        if not v_routed_to_shelving then
          insert into public.warehouse_shelving_queue (
            delivery_return_item_id, source_location_label, sku_id,
            item_name, size, group_code, qty, notes, created_by
          ) values (
            v_item_id, 'CUSTOMER RETURN / ' || v_case.kode_kejadian, v_sku,
            v_product_name, v_size, v_group, v_stored_qty,
            'Return case ' || v_case.kode_kejadian, v_actor
          );
        end if;
      end if;

      if v_reject_qty > 0 then
        insert into public.delivery_return_items (
          case_id, source_line_no, group_code, sku, product_name, size,
          expected_qty, outcome, qty, route_status, reason, created_by, updated_by
        ) values (
          v_case.id, v_line_no, v_group, v_sku, v_product_name, v_size,
          v_expected_qty, 'REJECT', v_reject_qty, 'PENDING_ARRANGEMENT',
          v_reject_reason, v_actor, v_actor
        );
      end if;

      if v_lost_qty > 0 then
        insert into public.delivery_return_items (
          case_id, source_line_no, group_code, sku, product_name, size,
          expected_qty, outcome, qty, route_status, reason,
          created_by, updated_by, handled_at, handled_by
        ) values (
          v_case.id, v_line_no, v_group, v_sku, v_product_name, v_size,
          v_expected_qty, 'LOST', v_lost_qty, 'RECORDED', v_lost_reason,
          v_actor, v_actor,
          now(), v_actor
        );
      end if;
    end loop;

    -- The case row remains locked until both the return and replacement commit.
    for v_replacement in select * from public.delivery_return_product_lines(v_case.produk_pengganti) loop
      v_remaining := v_replacement.qty;
      foreach v_area_type in array array['RETUR_KEEPING', 'SALES'] loop
        for v_stock in
          select t.* from public.warehouse_temporary_sales_items t
          left join public.restock_request linked_request on linked_request.id = t.restock_request_id
          where t.status = 'IN_TEMPORARY_AREA'
            and coalesce(t.area_type, 'SALES') = v_area_type
            and upper(btrim(coalesce(t.group_code, 'MOB'))) = v_group
            and t.qty_in_area > 0
            and public.delivery_stock_product_matches(t.sku_id, t.source_variant_code, t.item_name,
              v_replacement.sku, v_replacement.product_name)
            and public.warehouse_sizes_match(t.size, v_replacement.size)
          order by case when linked_request.return_case_id = v_case.id
              and linked_request.return_line_no = v_replacement.line_no then 0 else 1 end,
            t.entered_at, t.id
          for update of t
        loop
          exit when v_remaining <= 0;
          v_take := least(v_remaining, v_stock.qty_in_area);
          update public.warehouse_temporary_sales_items
          set qty_in_area = qty_in_area - v_take,
              status = case when qty_in_area = v_take then 'COMPLETED' else 'IN_TEMPORARY_AREA' end,
              updated_at = now()
          where id = v_stock.id;
          insert into public.warehouse_storage_movements (
            temporary_sales_item_id, movement_type, qty, from_location_label, to_location_label,
            item_name, size, sku_id, created_by
          ) values (
            v_stock.id, 'CUSTOMER_REPLACEMENT_OUT', v_take,
            case when v_area_type = 'RETUR_KEEPING' then 'TEMP. RETUR KEEPING'
              else 'TEMPORARY SALES AREA' end,
            'CUSTOMER REPLACEMENT / ' || v_case.kode_kejadian,
            v_stock.item_name, v_stock.size, v_stock.sku_id, v_actor
          );
          v_remaining := v_remaining - v_take;
        end loop;
      end loop;

      if v_remaining > 0 then
        for v_stock in
          select s.*, r.location_id, r.location_code, r.sub_location
          from public.warehouse_storage s
          join public.dir_rack_locations r on r.id = s.rack_location_id
          where upper(btrim(r.location_type)) = 'SHELVING'
            and upper(btrim(coalesce(r.group_code, 'MOB'))) = v_group and s.qty > 0
            and public.delivery_stock_product_matches(s.sku_id, s.source_variant_code, s.item_name,
              v_replacement.sku, v_replacement.product_name)
            and public.warehouse_sizes_match(s.size, v_replacement.size)
          order by s.created_at, s.id
          for update of s
        loop
          exit when v_remaining <= 0;
          v_take := least(v_remaining, v_stock.qty);
          insert into public.warehouse_storage_movements (
            warehouse_storage_id, movement_type, qty, from_location_label, to_location_label,
            item_name, size, sku_id, created_by
          ) values (
            v_stock.id, 'CUSTOMER_REPLACEMENT_OUT', v_take,
            concat_ws(' / ', 'SHELVING', v_stock.location_id, v_stock.location_code, nullif(v_stock.sub_location, '')),
            'CUSTOMER REPLACEMENT / ' || v_case.kode_kejadian,
            v_stock.item_name, v_stock.size, v_stock.sku_id, v_actor
          );
          if v_stock.qty = v_take and v_group <> 'ARKLINE' then
            delete from public.warehouse_storage where id = v_stock.id;
          else
            update public.warehouse_storage
            set qty = qty - v_take, updated_at = now(), updated_by = v_actor
            where id = v_stock.id;
          end if;
          v_remaining := v_remaining - v_take;
        end loop;
      end if;
      if v_remaining > 0 then
        -- Record the uncovered quantity only. Its external source is not verified,
        -- and may already have been deducted by a separate restock/pick operation.
        v_external_replacement_notes := concat_ws(chr(10), nullif(v_external_replacement_notes, ''),
          '[REPLACEMENT OUTSIDE STOCK] SKU: ' || coalesce(v_replacement.sku, '-')
          || ' || PRODUCT: ' || v_replacement.product_name
          || ' || SIZE: ' || coalesce(v_replacement.size, '-')
          || ' || QTY: ' || v_remaining::text);
      end if;
    end loop;

    update public.delivery_error_retur_cases
    set status_barang = 'Completed', updated_at = now(), updated_by = v_actor,
        stock_applied_at = now(),
        keterangan_tambahan = case when v_external_replacement_notes <> ''
          then concat_ws(chr(10), nullif(v_case.keterangan_tambahan, ''), v_external_replacement_notes)
          else v_case.keterangan_tambahan end
    where id = v_case.id;

    v_completed := v_completed + 1;
  end loop;

  return v_completed;
end;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_reqc_grade_a_to_shelving(p_result_id uuid, p_confirmed_by text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  result_row public.reqc_results%rowtype;
  queue_row public.reqc_queue%rowtype;
  shelving_id bigint;
begin
  if not public.reqc_has_permission('qc.confirmation.edit') then
    raise exception 'Not authorized to verify Re-QC results';
  end if;
  select * into result_row
  from public.reqc_results
  where id = p_result_id
  for update;
  if result_row.id is null or result_row.grade <> 'A' then
    raise exception 'Only a Re-QC Grade A result can be confirmed to shelving';
  end if;
  if result_row.status <> 'PENDING_REVIEW' then
    raise exception 'Re-QC result has already been reviewed';
  end if;

  select * into queue_row from public.reqc_queue where id = result_row.reqc_queue_id;
  insert into public.warehouse_shelving_queue (
    source_storage_id, source_location_label, source_pl_packing_item_id,
    sku_id, item_name, size, group_code, qty,
    status, notes, created_by, reqc_result_id
  ) values (
    queue_row.source_warehouse_storage_id, queue_row.source_location_label,
    queue_row.source_pl_packing_item_id, coalesce(nullif(btrim(queue_row.sku_id), ''), nullif(btrim(queue_row.source_variant_code), '')),
    queue_row.item_name, queue_row.size,
    queue_row.group_code, result_row.qty, 'WAITING_SHELVING',
    'Confirmed Re-QC Grade A', nullif(trim(coalesce(p_confirmed_by, '')), ''), result_row.id
  ) returning id into shelving_id;

  update public.reqc_results
  set status = 'SHELVING_QUEUE', reviewed_by = p_confirmed_by,
      reviewed_at = now(), updated_at = now()
  where id = result_row.id;

  return shelving_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.receive_warehouse_loan_return(p_declaration_id uuid, p_qty integer, p_destination text, p_rack_location_id bigint DEFAULT NULL::bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_declaration public.warehouse_loan_items%rowtype;
  v_request public.warehouse_loan_items%rowtype;
  v_loan public.warehouse_loans%rowtype;
  v_location public.dir_rack_locations%rowtype;
  v_request_id uuid;
  v_issued integer;
  v_received integer;
  v_closed integer;
  v_declaration_received integer;
  v_id uuid;
  v_reqc_queue_id uuid;
  v_new_storage_id bigint;
  v_email text := coalesce(auth.jwt()->>'email', '');
  v_category_id bigint;
  v_brand_code text;
  v_pl_source_id bigint;
begin
  if (select auth.uid()) is null or not public.warehouse_loan_can_manage() then
    raise exception 'Not allowed to receive loans';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Qty must be positive'; end if;

  select * into v_declaration from public.warehouse_loan_items
  where id = p_declaration_id and event_type = 'DECLARE_RETURN' for update;
  v_request_id := coalesce(v_declaration.request_item_id, p_declaration_id);
  select * into v_request from public.warehouse_loan_items
  where id = v_request_id and event_type = 'REQUEST' for update;
  if not found then raise exception 'Loan item not found'; end if;
  select * into v_loan from public.warehouse_loans where id = v_request.loan_id for update;

  select coalesce(sum(qty) filter (where event_type = 'ISSUE'), 0),
    coalesce(sum(qty) filter (where event_type = 'RECEIVE'), 0),
    coalesce(sum(qty) filter (where event_type = 'CLOSE'), 0)
  into v_issued, v_received, v_closed
  from public.warehouse_loan_items where request_item_id = v_request.id;
  if p_qty > v_issued - v_received - v_closed then
    raise exception 'Receive qty exceeds the outstanding loan balance';
  end if;
  if v_declaration.id is not null then
    select coalesce(sum(qty), 0) into v_declaration_received
    from public.warehouse_loan_items
    where declaration_id = v_declaration.id and event_type = 'RECEIVE';
    if v_declaration_received + p_qty > v_declaration.qty then
      raise exception 'Qty exceeds declared return';
    end if;
  end if;
  if p_destination not in ('STORAGE','SHELVING_QUEUE','STORAGE_QUEUE','TEMP_SALES','RE_QC') then
    raise exception 'Choose a return destination';
  end if;
  if p_destination = 'STORAGE_QUEUE' and (
    not exists (select 1 from public.warehouse_loan_items where request_item_id = v_request.id
      and event_type = 'ISSUE' and source_type = 'PL_QUEUE')
    or exists (select 1 from public.warehouse_loan_items where request_item_id = v_request.id
      and event_type = 'ISSUE' and source_type <> 'PL_QUEUE')
  ) then raise exception 'Storage Queue return requires this item to be borrowed only from Storage Queue'; end if;

  select category_id, brand_code into v_category_id, v_brand_code
  from public.warehouse_loan_items where request_item_id = v_request.id and event_type = 'ISSUE'
    and category_id is not null order by created_at desc limit 1;
  if not exists (select 1 from public.warehouse_loan_items where request_item_id = v_request.id
      and event_type = 'ISSUE' and source_type = 'STORAGE') then
    select source_pl_packing_item_id into v_pl_source_id
    from public.warehouse_loan_items where request_item_id = v_request.id and event_type = 'ISSUE'
    order by created_at desc limit 1;
  end if;

  if p_destination = 'STORAGE' then
    select * into v_location from public.dir_rack_locations where id = p_rack_location_id;
    if not found or upper(coalesce(v_location.group_code, '')) <> v_loan.group_code
      or upper(coalesce(v_location.location_type, '')) not in ('PALLET','SHELVING') then
      raise exception 'Choose a pallet or shelving location in the same group';
    end if;
    insert into public.warehouse_storage(
      rack_location_id, source_pl_packing_item_id, sku_id, source_variant_code,
      item_name, size, category_id, brand_code, qty, notes, updated_by
    ) values (
      v_location.id, v_pl_source_id, v_request.sku_id, v_request.sku_id,
      v_request.item_name, v_request.size, v_category_id, v_brand_code, p_qty,
      'Returned from loan ' || v_loan.id::text, v_email
    ) returning id into v_new_storage_id;
    insert into public.warehouse_storage_movements(
      warehouse_storage_id, movement_type, qty, from_location_label,
      to_location_label, item_name, size, sku_id, created_by
    ) values (
      v_new_storage_id, 'LOAN_RETURN', p_qty, 'Peminjaman ' || v_loan.id::text,
      concat_ws(' / ', v_location.location_type, v_location.location_id,
        v_location.location_code, nullif(v_location.sub_location, '')),
      v_request.item_name, v_request.size, v_request.sku_id, v_email
    );
  elsif p_destination = 'TEMP_SALES' then
    insert into public.warehouse_temporary_sales_items(
      source_pl_packing_item_id, sku_id, source_variant_code, item_name, size,
      category_id, group_code, area_type, source_location_label, qty_in_area, status, created_by
    ) values (
      v_pl_source_id, v_request.sku_id, v_request.sku_id, v_request.item_name,
      v_request.size, v_category_id, v_loan.group_code, 'SALES',
      'Returned from loan ' || v_loan.id::text, p_qty, 'IN_TEMPORARY_AREA', v_email
    );
  elsif p_destination = 'SHELVING_QUEUE' then
    insert into public.warehouse_shelving_queue(
      sku_id, item_name, size, group_code, qty,
      status, notes, created_by
    ) values (
      v_request.sku_id, v_request.item_name, v_request.size,
      v_loan.group_code, p_qty, 'WAITING_SHELVING',
      'Returned from loan ' || v_loan.id::text, v_email
    );
  elsif p_destination = 'RE_QC' then
    insert into public.reqc_queue(
      sku_id, source_variant_code, item_name, size, category_id, brand_code,
      group_code, qty, status, notes, created_by
    ) values (
      v_request.sku_id, v_request.sku_id, v_request.item_name, v_request.size,
      v_category_id, v_brand_code, v_loan.group_code, p_qty, 'WAITING_QC',
      'Returned from loan ' || v_loan.id::text, v_email
    ) returning id into v_reqc_queue_id;
  end if;

  insert into public.warehouse_loan_items(
    loan_id, request_item_id, declaration_id, event_type, sku_id, item_name,
    size, category_id, brand_code, source_pl_packing_item_id, qty,
    destination_type, destination_rack_location_id, actor_id, actor_email
  ) values (
    v_loan.id, v_request.id, v_declaration.id, 'RECEIVE', v_request.sku_id,
    v_request.item_name, v_request.size, v_category_id, v_brand_code,
    v_pl_source_id, p_qty, p_destination, p_rack_location_id,
    (select auth.uid()), v_email
  ) returning id into v_id;
  if v_reqc_queue_id is not null then
    update public.reqc_queue set source_loan_receive_id = v_id where id = v_reqc_queue_id;
  end if;
  perform public.warehouse_loan_refresh_status(v_loan.id);
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.store_arkline_delivery_rejects(p_return_item_ids bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_item public.delivery_return_items%rowtype;
  v_id bigint;
  v_case_code text;
  v_sku text;
  v_sku_key text;
  v_location_count integer;
  v_stock_id bigint;
  v_location_label text;
  v_actor text;
  v_stored integer := 0;
  v_queued integer := 0;
begin
  if (select auth.uid()) is null or not public.reqc_has_permission('qc.retur_report.add') then
    raise exception 'You cannot store Delivery rejects';
  end if;
  if coalesce(array_length(p_return_item_ids, 1), 0) = 0 then
    raise exception 'Select at least one Delivery reject';
  end if;
  select coalesce(nullif(btrim(email), ''), (select auth.uid())::text)
  into v_actor from public.dir_user_profiles
  where authenticated_id = (select auth.uid()) limit 1;
  v_actor := coalesce(v_actor, (select auth.uid())::text);

  for v_id in select distinct unnest(p_return_item_ids) order by 1 loop
    select * into v_item from public.delivery_return_items
    where id = v_id for update;
    if not found or v_item.outcome <> 'REJECT' or v_item.route_status <> 'PENDING_ARRANGEMENT' then
      raise exception 'Delivery reject % is no longer available', v_id;
    end if;
    v_sku := pg_catalog.regexp_replace(upper(coalesce(v_item.sku, '')), '[^A-Z0-9]', '', 'g');
    if v_item.group_code <> 'ARKLINE' and v_sku !~ '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
      and not exists (
        select 1 from public.arkline_dir_products product
        where v_sku <> '' and pg_catalog.regexp_replace(upper(coalesce(product.sku_induk, '')), '[^A-Z0-9]', '', 'g') = v_sku
      ) then
      raise exception 'Product % is not in the Arkline Delivery route', v_id;
    end if;
    if v_sku = '' then
      raise exception 'Arkline product % needs a SKU before it can be stored', v_id;
    end if;
    v_sku_key := substring(v_sku from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}');
    select kode_kejadian into v_case_code
    from public.delivery_error_retur_cases where id = v_item.case_id;
    if not found then
      raise exception 'Delivery case for product % was not found', v_id;
    end if;

    select count(distinct stock.rack_location_id) into v_location_count
    from public.warehouse_storage stock
    join public.dir_rack_locations location on location.id = stock.rack_location_id
    where upper(location.group_code) = 'ARKLINE'
      and upper(location.location_type) = 'SHELVING' and location.is_picking_shelf
      and substring(pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku_key
      and public.warehouse_sizes_match(stock.size, v_item.size);

    if v_location_count = 1 then
      select stock.id,
        pg_catalog.concat_ws(' / ', location.location_type, location.location_id,
          location.location_code, nullif(location.sub_location, ''))
      into v_stock_id, v_location_label
      from public.warehouse_storage stock
      join public.dir_rack_locations location on location.id = stock.rack_location_id
      where upper(location.group_code) = 'ARKLINE'
        and upper(location.location_type) = 'SHELVING' and location.is_picking_shelf
        and substring(pg_catalog.regexp_replace(upper(coalesce(stock.sku_id, stock.source_variant_code, '')), '[^A-Z0-9]', '', 'g') from '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}') = v_sku_key
        and public.warehouse_sizes_match(stock.size, v_item.size)
      order by stock.id limit 1 for update of stock;
      if v_stock_id is null then
        raise exception 'Arkline shelving changed while processing Delivery reject %', v_id;
      end if;

      update public.warehouse_storage
      set qty = qty + v_item.qty, updated_by = v_actor, updated_at = now()
      where id = v_stock_id;

      insert into public.warehouse_storage_movements (
        warehouse_storage_id, delivery_return_item_id, movement_type, qty,
        from_location_label, to_location_label, item_name, size, sku_id, created_by
      ) values (
        v_stock_id, v_item.id, 'CUSTOMER_RETURN_IN', v_item.qty,
        'DELIVERY REJECT APPROVED / ' || v_case_code,
        v_location_label,
        v_item.product_name, v_item.size, v_item.sku, v_actor
      );
      update public.delivery_return_items
      set route_status = 'STORED', handled_at = now(), handled_by = v_actor,
          updated_at = now(), updated_by = v_actor
      where id = v_item.id;
      v_stored := v_stored + 1;
    else
      insert into public.warehouse_shelving_queue (
        delivery_return_item_id, source_location_label, sku_id,
        item_name, size, group_code, qty, notes, created_by
      ) values (
        v_item.id, 'DELIVERY REJECT APPROVED / ' || v_case_code,
        v_item.sku, v_item.product_name, v_item.size,
        'ARKLINE', v_item.qty, 'Return case ' || v_case_code, v_actor
      );
      update public.delivery_return_items
      set route_status = 'WAITING_SHELVING', handled_at = now(), handled_by = v_actor,
          updated_at = now(), updated_by = v_actor
      where id = v_item.id;
      v_queued := v_queued + 1;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('stored', v_stored, 'waiting_shelving', v_queued);
end;
$function$;

CREATE OR REPLACE FUNCTION public.store_mob_oi_delivery_rejects(p_return_item_ids bigint[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_item public.delivery_return_items%rowtype;
  v_id bigint;
  v_sku text;
  v_case_code text;
  v_actor text;
  v_count integer := 0;
begin
  if (select auth.uid()) is null or not public.reqc_has_permission('qc.retur_report.add') then
    raise exception 'You cannot store Delivery rejects';
  end if;
  if coalesce(array_length(p_return_item_ids, 1), 0) = 0 then
    raise exception 'Select at least one Delivery reject';
  end if;
  select coalesce(nullif(btrim(email), ''), (select auth.uid())::text)
  into v_actor from public.dir_user_profiles
  where authenticated_id = (select auth.uid()) limit 1;
  v_actor := coalesce(v_actor, (select auth.uid())::text);

  for v_id in select distinct unnest(p_return_item_ids) order by 1 loop
    select * into v_item from public.delivery_return_items
    where id = v_id for update;
    if not found or v_item.outcome <> 'REJECT' or v_item.route_status <> 'PENDING_ARRANGEMENT'
      or v_item.group_code not in ('MOB', 'OI') then
      raise exception 'MOB/OI Delivery reject % is no longer available', v_id;
    end if;
    v_sku := pg_catalog.regexp_replace(upper(coalesce(v_item.sku, '')), '[^A-Z0-9]', '', 'g');
    if v_sku = '' then
      raise exception 'Product % needs a SKU before it can return to shelving', v_id;
    end if;
    if v_sku ~ '^ARK[0-9]{2}[A-Z]{3}[0-9]{3}'
      or exists (
        select 1 from public.arkline_dir_products product
        where pg_catalog.regexp_replace(upper(coalesce(product.sku_induk, '')), '[^A-Z0-9]', '', 'g') = v_sku
      ) then
      raise exception 'Arkline products must be reviewed in the Delivery Arkline tab';
    end if;

    select kode_kejadian into v_case_code
    from public.delivery_error_retur_cases
    where id = v_item.case_id and upper(btrim(group_order)) = v_item.group_code;
    if not found then
      raise exception 'The Delivery return case does not match product %', v_id;
    end if;

    insert into public.warehouse_shelving_queue (
      delivery_return_item_id, source_location_label, sku_id,
      item_name, size, group_code, qty, notes, created_by
    ) values (
      v_item.id, 'DELIVERY REJECT APPROVED / ' || v_case_code,
      v_item.sku, v_item.product_name, v_item.size,
      v_item.group_code, v_item.qty, 'Return case ' || v_case_code, v_actor
    );

    update public.delivery_return_items
    set route_status = 'WAITING_SHELVING', handled_at = now(), handled_by = v_actor,
        updated_at = now(), updated_by = v_actor
    where id = v_item.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

alter table public.warehouse_shelving_queue drop column source_variant_code;

commit;
