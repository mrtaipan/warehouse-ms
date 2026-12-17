begin;

create or replace function public.stock_opname_remove_item(
  p_session_id bigint, p_rack_location_id bigint, p_line_id bigint
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_line public.warehouse_stock_opname_lines%rowtype;
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.count') then
    raise exception 'Not allowed to count stock opname';
  end if;
  perform 1 from public.warehouse_stock_opname_sessions
    where id = p_session_id and status in ('IN_PROGRESS', 'REVIEW') for update;
  if not found then raise exception 'Session is no longer editable'; end if;
  select * into v_line from public.warehouse_stock_opname_lines
    where id = p_line_id and session_id = p_session_id
      and rack_location_id = p_rack_location_id and line_kind = 'ITEM' for update;
  if not found or not v_line.is_manual then
    raise exception 'Only manually added items can be removed';
  end if;
  delete from public.warehouse_stock_opname_lines where id = v_line.id;
  update public.warehouse_stock_opname_lines set completed_at = null
    where session_id = p_session_id and rack_location_id = p_rack_location_id and line_kind = 'LOCATION';
  update public.warehouse_stock_opname_sessions set status = 'IN_PROGRESS' where id = p_session_id;
end;
$$;

revoke all on function public.stock_opname_remove_item(bigint,bigint,bigint) from public, anon;
grant execute on function public.stock_opname_remove_item(bigint,bigint,bigint) to authenticated;

commit;
