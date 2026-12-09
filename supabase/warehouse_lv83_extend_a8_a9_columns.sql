-- Make room for A8.8-A8.11 and reserve matching A9 slots on the shared LV83 map.
begin;

do $$
declare
  v_elements jsonb;
  v_updated jsonb;
  v_additions jsonb;
  v_count integer;
begin
  select elements into v_elements
  from public.warehouse_map_layouts
  where warehouse_key = 'LV83'
  for update;
  if v_elements is null then
    raise exception 'LV83 map layout not found';
  end if;

  select count(*) into v_count
  from jsonb_array_elements(v_elements) as saved(element)
  where saved.element->>'type' = 'shelving'
    and saved.element->>'code' ~ '^A[89]\.[1-7]$'
    and (saved.element->>'x')::numeric = case left(saved.element->>'code', 2) when 'A8' then 21 else 27 end
    and (saved.element->>'y')::numeric = 2 + (7 - split_part(saved.element->>'code', '.', 2)::integer) * 2.6
    and (saved.element->>'w')::numeric = 6
    and (saved.element->>'h')::numeric = 2.5;
  if v_count <> 14 then
    raise exception 'A8/A9 shelving positions changed; review LV83 before shifting';
  end if;

  select count(*) into v_count
  from jsonb_array_elements(v_elements) as saved(element)
  where saved.element->>'type' = 'pallet'
    and (saved.element->>'x')::numeric in (19, 27)
    and (saved.element->>'y')::numeric in (23, 28, 33, 38, 43)
    and (saved.element->>'w')::numeric = 8
    and (saved.element->>'h')::numeric = 5;
  if v_count <> 10 then
    raise exception 'ARK.L pallet block changed; review LV83 before shifting';
  end if;

  select count(*) into v_count
  from jsonb_array_elements(v_elements) as saved(element)
  where saved.element->>'id' ~ '^shelving-LV83-A[89]-(8|9|10|11)$';
  if v_count <> 0 then
    raise exception 'A8/A9 extension slots already exist';
  end if;

  select count(distinct location.location_code) into v_count
  from public.dir_rack_locations as location
  where location.group_code = 'ARKLINE'
    and location.location_type = 'SHELVING'
    and location.location_id = 'A8'
    and location.location_code in ('8', '9', '10', '11');
  if v_count <> 4 then
    raise exception 'A8.8-A8.11 are not all registered in dir_rack_locations';
  end if;

  select jsonb_agg(
    case
      when saved.element->>'type' = 'shelving'
        and saved.element->>'code' ~ '^A[89]\.[1-7]$'
        then jsonb_set(saved.element, '{y}', to_jsonb((saved.element->>'y')::numeric + 10.4))
      when saved.element->>'type' = 'pallet'
        and (saved.element->>'x')::numeric in (19, 27)
        and (saved.element->>'y')::numeric in (23, 28, 33, 38, 43)
        and (saved.element->>'w')::numeric = 8
        and (saved.element->>'h')::numeric = 5
        then jsonb_set(saved.element, '{y}', to_jsonb((saved.element->>'y')::numeric + 10.4))
      else saved.element
    end order by saved.position
  ) into v_updated
  from jsonb_array_elements(v_elements) with ordinality as saved(element, position);

  select jsonb_agg(
    jsonb_build_object(
      'id', 'shelving-LV83-' || slot.prefix || '-' || slot.number,
      'type', 'shelving',
      'code', case when slot.prefix = 'A8' then slot.prefix || '.' || slot.number else '' end,
      'plannedCode', case when slot.prefix = 'A9' then slot.prefix || '.' || slot.number else null end,
      'x', slot.x,
      'y', round(2 + (11 - slot.number) * 2.6, 2),
      'w', 6,
      'h', 2.5,
      'rotation', 0
    ) order by slot.prefix, slot.number desc
  ) into v_additions
  from (
    select column_slot.prefix, column_slot.x, number
    from (values ('A8', 21), ('A9', 27)) as column_slot(prefix, x)
    cross join generate_series(8, 11) as level(number)
  ) as slot;

  update public.warehouse_map_layouts
  set elements = v_updated || v_additions,
      updated_by = 'CODEX'
  where warehouse_key = 'LV83';
end;
$$;

commit;
