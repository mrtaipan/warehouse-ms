begin;

alter table public.warehouse_stock_opname_lines
  add column if not exists is_manual boolean not null default false;

create or replace function public.stock_opname_add_item(
  p_session_id bigint, p_rack_location_id bigint, p_sku text, p_size text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_product record;
  v_id bigint;
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.count') then
    raise exception 'Not allowed to count stock opname';
  end if;
  perform 1 from public.warehouse_stock_opname_sessions
    where id = p_session_id and status in ('IN_PROGRESS', 'REVIEW') for update;
  if not found then raise exception 'Session is no longer editable'; end if;
  perform 1 from public.warehouse_stock_opname_lines
    where session_id = p_session_id and rack_location_id = p_rack_location_id and line_kind = 'LOCATION';
  if not found then raise exception 'Location is outside this session'; end if;
  if upper(btrim(coalesce(p_size, ''))) not in ('XS','S','M','L','XL','XXL') then
    raise exception 'Choose an Arkline size';
  end if;
  select sku_induk, nama_produk into v_product from public.arkline_dir_products
    where upper(btrim(sku_induk)) = upper(btrim(p_sku)) and is_active limit 1;
  if not found then raise exception 'Arkline SKU not found in Product Directory'; end if;
  insert into public.warehouse_stock_opname_lines(
    session_id, rack_location_id, line_kind, sku_id, item_name, size, system_qty, is_manual
  ) values(p_session_id, p_rack_location_id, 'ITEM', v_product.sku_induk,
    v_product.nama_produk, upper(btrim(p_size)), 0, true) returning id into v_id;
  update public.warehouse_stock_opname_lines set completed_at = null
    where session_id = p_session_id and rack_location_id = p_rack_location_id and line_kind = 'LOCATION';
  update public.warehouse_stock_opname_sessions set status = 'IN_PROGRESS' where id = p_session_id;
  return v_id;
end;
$$;

create or replace function public.stock_opname_cancel_session(p_session_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_session public.warehouse_stock_opname_sessions%rowtype;
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.count') then
    raise exception 'Not allowed to cancel stock opname';
  end if;
  select * into v_session from public.warehouse_stock_opname_sessions where id = p_session_id for update;
  if not found or v_session.status not in ('IN_PROGRESS','REVIEW') then
    raise exception 'Session cannot be cancelled';
  end if;
  if v_session.created_by <> auth.uid() and not public.reqc_has_permission('storage.stock_opname.post') then
    raise exception 'Only the creator or approver can cancel this session';
  end if;
  if exists (
    select 1 from public.warehouse_stock_opname_lines
    where session_id = p_session_id
      and (counted_qty is not null or counted_at is not null or completed_at is not null
        or reason is not null or is_manual)
  ) then
    raise exception 'Only untouched stock opname sessions can be cancelled';
  end if;
  delete from public.warehouse_stock_opname_sessions where id = p_session_id;
end;
$$;

delete from public.warehouse_stock_opname_sessions where status = 'CANCELLED';

commit;
