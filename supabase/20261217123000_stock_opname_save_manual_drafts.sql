begin;

create or replace function public.stock_opname_save_location_with_manual(
  p_session_id bigint, p_rack_location_id bigint, p_counts jsonb, p_complete boolean,
  p_manual_items jsonb, p_remove_line_ids jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_count jsonb;
  v_id bigint;
  v_id_map jsonb := '{}'::jsonb;
  v_counts jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.count') then
    raise exception 'Not allowed to count stock opname';
  end if;
  if jsonb_typeof(p_counts) is distinct from 'array'
    or jsonb_typeof(p_manual_items) is distinct from 'array'
    or jsonb_typeof(p_remove_line_ids) is distinct from 'array' then
    raise exception 'Counts and manual changes must be arrays';
  end if;
  perform 1 from public.warehouse_stock_opname_sessions
    where id = p_session_id and status in ('IN_PROGRESS', 'REVIEW') for update;
  if not found then raise exception 'Session is no longer editable'; end if;

  for v_item in select value from jsonb_array_elements(p_remove_line_ids) loop
    perform public.stock_opname_remove_item(p_session_id, p_rack_location_id, (v_item #>> '{}')::bigint);
  end loop;

  for v_item in select value from jsonb_array_elements(p_manual_items) loop
    if coalesce(v_item->>'client_id', '') not like 'manual-%'
      or v_id_map ? (v_item->>'client_id') then
      raise exception 'Invalid manual item reference';
    end if;
    v_id := public.stock_opname_add_item(p_session_id, p_rack_location_id, v_item->>'sku', v_item->>'size');
    v_id_map := v_id_map || jsonb_build_object(v_item->>'client_id', v_id);
  end loop;

  for v_count in select value from jsonb_array_elements(p_counts) loop
    if v_id_map ? (v_count->>'id') then
      v_count := jsonb_set(v_count, '{id}', v_id_map -> (v_count->>'id'));
    end if;
    v_counts := v_counts || jsonb_build_array(v_count);
  end loop;
  perform public.stock_opname_save_location(p_session_id, p_rack_location_id, v_counts, p_complete);
end;
$$;

revoke all on function public.stock_opname_save_location_with_manual(bigint,bigint,jsonb,boolean,jsonb,jsonb) from public, anon;
grant execute on function public.stock_opname_save_location_with_manual(bigint,bigint,jsonb,boolean,jsonb,jsonb) to authenticated;

commit;
