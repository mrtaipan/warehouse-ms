begin;

create or replace function public.transfer_product_bundle_group(
  p_source_type text,
  p_target_type text,
  p_selections jsonb,
  p_actor text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_source_type text := upper(btrim(coalesce(p_source_type, '')));
  v_target_type text := upper(btrim(coalesce(p_target_type, '')));
  v_selection jsonb;
  v_bundle public.product_bundles%rowtype;
  v_component public.product_bundle_components%rowtype;
  v_contributor record;
  v_result jsonb;
  v_events jsonb := '[]'::jsonb;
  v_seen text[] := array[]::text[];
  v_size text;
  v_key text;
  v_original_total integer;
  v_original_bundles integer;
  v_per_bundle integer;
  v_requested integer;
  v_remaining integer;
  v_available integer;
  v_take integer;
  v_total_bundles integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to transfer product groups.';
  end if;
  if v_source_type not in ('MOB', 'OI') or v_target_type not in ('MOB', 'OI')
    or v_source_type = v_target_type then
    raise exception 'Bundle transfer must move between MOB and OI.';
  end if;
  if jsonb_typeof(p_selections) <> 'array' or jsonb_array_length(p_selections) = 0 then
    raise exception 'Select at least one bundle quantity.';
  end if;

  for v_selection in
    select value from jsonb_array_elements(p_selections) as entry(value)
    order by (value ->> 'bundle_id')::bigint, upper(btrim(coalesce(value ->> 'size', '-')))
  loop
    v_requested := (v_selection ->> 'qty')::integer;
    if v_requested is null or v_requested <= 0 then
      raise exception 'Bundle transfer quantity must be greater than 0.';
    end if;

    select * into v_bundle from public.product_bundles
    where id = (v_selection ->> 'bundle_id')::bigint;
    if not found or lower(v_bundle.status) = 'cancelled' then
      raise exception 'Selected bundle is unavailable.';
    end if;
    v_size := case when v_bundle.is_size_dependent
      then upper(btrim(coalesce(v_selection ->> 'size', '-')))
      else '-' end;
    v_key := v_bundle.id::text || ':' || v_size;
    if v_key = any(v_seen) then
      raise exception 'Select each bundle size only once.';
    end if;
    v_seen := array_append(v_seen, v_key);

    perform pg_advisory_xact_lock(-v_bundle.id);
    select coalesce(sum(allocated_qty), 0)::integer into v_original_total
    from public.product_bundle_components
    where bundle_id = v_bundle.id
      and (not v_bundle.is_size_dependent or upper(btrim(coalesce(size_label, '-'))) = v_size);
    if v_original_total = 0 or v_original_total % v_bundle.bundle_unit_qty <> 0 then
      raise exception 'Bundle component quantities do not form whole bundles.';
    end if;
    v_original_bundles := v_original_total / v_bundle.bundle_unit_qty;

    for v_contributor in
      select coalesce(nullif(upper(btrim(sku)), ''), 'COMPONENT:' || id::text) as sku_key,
        sum(allocated_qty)::integer as original_qty
      from public.product_bundle_components
      where bundle_id = v_bundle.id
        and (not v_bundle.is_size_dependent or upper(btrim(coalesce(size_label, '-'))) = v_size)
      group by 1
      order by 1
    loop
      if v_contributor.original_qty % v_original_bundles <> 0 then
        raise exception 'Bundle composition is not consistent for %.', v_contributor.sku_key;
      end if;
      v_per_bundle := v_contributor.original_qty / v_original_bundles;
      v_remaining := v_requested * v_per_bundle;

      for v_component in
        select * from public.product_bundle_components
        where bundle_id = v_bundle.id
          and (not v_bundle.is_size_dependent or upper(btrim(coalesce(size_label, '-'))) = v_size)
          and coalesce(nullif(upper(btrim(sku)), ''), 'COMPONENT:' || id::text) = v_contributor.sku_key
        order by id
      loop
        select (case when upper(btrim(v_bundle.storing_type)) = v_source_type
          then v_component.allocated_qty else 0 end)
          + coalesce(sum(case
            when target_type = v_source_type then transfer_qty
            when source_type = v_source_type then -transfer_qty
            else 0 end), 0)::integer
        into v_available
        from public.product_group_transfer_events
        where product_bundle_component_id = v_component.id;

        v_take := least(v_remaining, greatest(0, v_available));
        if v_take > 0 then
          v_result := public.transfer_product_bundle_component_group(
            v_component.id, v_source_type, v_take, v_target_type, p_actor
          );
          v_events := v_events || jsonb_build_array(v_result -> 'event');
          v_remaining := v_remaining - v_take;
        end if;
        exit when v_remaining = 0;
      end loop;

      if v_remaining <> 0 then
        raise exception 'Not enough complete bundles for % / % in %.',
          v_bundle.bundle_code, v_size, v_source_type;
      end if;
    end loop;

    v_total_bundles := v_total_bundles + v_requested;
  end loop;

  return jsonb_build_object('events', v_events, 'bundle_qty', v_total_bundles);
end;
$$;

revoke all on function public.transfer_product_bundle_group(text, text, jsonb, text) from public, anon;
grant execute on function public.transfer_product_bundle_group(text, text, jsonb, text) to authenticated;

comment on function public.transfer_product_bundle_group(text, text, jsonb, text) is
  'Atomically moves complete bundle compositions between MOB and OI, recording one event per source component.';

notify pgrst, 'reload schema';

commit;
