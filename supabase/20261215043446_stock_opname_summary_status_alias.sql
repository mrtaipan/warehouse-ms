-- Qualify the session columns that share names with RETURNS TABLE outputs.
create or replace function public.stock_opname_summaries(p_limit integer default 50)
returns table(
  id bigint, scope text, status text, notes text, created_at timestamptz, posted_at timestamptz,
  created_by uuid, location_count bigint, completed_locations bigint, item_count bigint,
  counted_items bigint, added_qty numeric, removed_qty numeric, difference_items bigint
) language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.view') then
    raise exception 'Not allowed to view stock opname';
  end if;
  return query
  select s.id,s.scope,s.status,s.notes,s.created_at,s.posted_at,s.created_by,
    count(l.id) filter(where l.line_kind='LOCATION'),
    count(l.id) filter(where l.line_kind='LOCATION' and l.completed_at is not null),
    count(l.id) filter(where l.line_kind='ITEM'),
    count(l.id) filter(where l.line_kind='ITEM' and l.counted_qty is not null),
    coalesce(sum(greatest(l.counted_qty-l.system_qty,0)) filter(where l.line_kind='ITEM'),0),
    coalesce(sum(greatest(l.system_qty-l.counted_qty,0)) filter(where l.line_kind='ITEM'),0),
    count(l.id) filter(where l.line_kind='ITEM' and l.counted_qty<>l.system_qty)
  from (select * from public.warehouse_stock_opname_sessions session
        order by (session.status in ('IN_PROGRESS','REVIEW')) desc,session.created_at desc,session.id desc
        limit least(greatest(coalesce(p_limit,50),1),200)) s
  left join public.warehouse_stock_opname_lines l on l.session_id=s.id
  group by s.id,s.scope,s.status,s.notes,s.created_at,s.posted_at,s.created_by
  order by (s.status in ('IN_PROGRESS','REVIEW')) desc,s.created_at desc,s.id desc;
end;
$$;
