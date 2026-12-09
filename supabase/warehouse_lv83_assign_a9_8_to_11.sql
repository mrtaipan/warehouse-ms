-- Activate the four reserved A9 shelving slots after their rack locations exist.
begin;

do $$
declare
  v_elements jsonb;
  v_pending integer;
  v_assigned integer;
  v_locations integer;
begin
  select elements into v_elements
  from public.warehouse_map_layouts
  where warehouse_key = 'LV83'
  for update;
  if v_elements is null then
    raise exception 'LV83 map layout not found';
  end if;

  select count(*) into v_assigned
  from jsonb_array_elements(v_elements) as saved(element)
  where saved.element->>'type' = 'shelving'
    and saved.element->>'code' in ('A9.8', 'A9.9', 'A9.10', 'A9.11');

  select count(*) into v_pending
  from jsonb_array_elements(v_elements) as saved(element)
  where saved.element->>'type' = 'shelving'
    and saved.element->>'id' = 'shelving-LV83-A9-' || split_part(saved.element->>'plannedCode', '.', 2)
    and saved.element->>'plannedCode' in ('A9.8', 'A9.9', 'A9.10', 'A9.11')
    and coalesce(saved.element->>'code', '') = ''
    and (saved.element->>'x')::numeric = 27
    and (saved.element->>'y')::numeric = 2 + (11 - split_part(saved.element->>'plannedCode', '.', 2)::integer) * 2.6;

  if v_pending = 0 and v_assigned = 4 then
    return;
  end if;
  if v_pending <> 4 or v_assigned <> 0 then
    raise exception 'Expected four unassigned A9 placeholders and no duplicate assignments';
  end if;

  select count(*) into v_locations
  from public.dir_rack_locations as location
  where location.group_code = 'ARKLINE'
    and location.location_type = 'SHELVING'
    and location.location_id = 'A9'
    and location.location_code in ('8', '9', '10', '11')
    and location.sub_location in ('A', 'B', 'C', 'D', 'E', 'F');
  if v_locations <> 24 then
    raise exception 'A9.8-A9.11 must each have levels A-F in dir_rack_locations';
  end if;

  update public.warehouse_map_layouts
  set elements = (
    select jsonb_agg(
      case
        when saved.element->>'id' in (
          'shelving-LV83-A9-8', 'shelving-LV83-A9-9',
          'shelving-LV83-A9-10', 'shelving-LV83-A9-11'
        ) then jsonb_set(saved.element, '{code}', to_jsonb(saved.element->>'plannedCode')) - 'plannedCode'
        else saved.element
      end order by saved.position
    )
    from jsonb_array_elements(v_elements) with ordinality as saved(element, position)
  ), updated_by = 'CODEX'
  where warehouse_key = 'LV83';
end;
$$;

commit;
