begin;

-- Stock-opname creation already takes this lock exclusively. Outbound writes
-- take it shared so a new session cannot snapshot halfway through a reduction.
create or replace function public.guard_stock_opname_outbound()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_session bigint;
  v_posting text := current_setting('app.stock_opname_post_session', true);
begin
  if not old.is_active or (tg_op = 'DELETE' and coalesce(old.qty, 0) <= 0) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.is_active and new.rack_location_id is not distinct from old.rack_location_id
      and upper(btrim(coalesce(new.sku_id, ''))) = upper(btrim(coalesce(old.sku_id, '')))
      and upper(btrim(coalesce(new.size, ''))) = upper(btrim(coalesce(old.size, '')))
      and upper(btrim(coalesce(new.source_variant_code, ''))) = upper(btrim(coalesce(old.source_variant_code, '')))
      and (nullif(btrim(old.sku_id), '') is not null or
        upper(btrim(coalesce(new.item_name, ''))) = upper(btrim(coalesce(old.item_name, ''))))
      and coalesce(new.qty, 0) >= old.qty then
      return new;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtext('arkline_stock_opname_create')::bigint);
  select s.id into v_session
  from public.warehouse_stock_opname_sessions s
  join public.warehouse_stock_opname_lines loc on loc.session_id = s.id
    and loc.line_kind = 'LOCATION' and loc.rack_location_id = old.rack_location_id
  where s.status in ('IN_PROGRESS', 'REVIEW')
    and not (s.status = 'REVIEW' and s.id::text = coalesce(v_posting, '')
      and public.reqc_has_permission('storage.stock_opname.post'))
    and (s.selection_mode = 'LOCATION' or exists (
      select 1 from unnest(coalesce(s.selected_skus, '{}'::text[])) as selected(sku)
      where upper(btrim(selected.sku)) = upper(btrim(coalesce(nullif(btrim(old.sku_id), ''), old.source_variant_code, '')))
    ))
  order by s.id limit 1;

  if v_session is not null then
    raise exception 'Stock is in active Stock Opname SO-ARK-%. Complete and post or cancel the session before reducing stock.',
      lpad(v_session::text, 5, '0') using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.guard_stock_opname_outbound() from public, anon, authenticated;
drop trigger if exists stock_opname_outbound_guard on public.warehouse_storage;
create trigger stock_opname_outbound_guard before update or delete on public.warehouse_storage
  for each row execute function public.guard_stock_opname_outbound();

-- Keep the existing posting implementation private. Only the authorized
-- posting RPC may exempt its own REVIEW session from the outbound guard.
alter function public.stock_opname_post_session(bigint) rename to stock_opname_post_session_internal;
revoke all on function public.stock_opname_post_session_internal(bigint) from public, anon, authenticated;

create function public.stock_opname_post_session(p_session_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_previous text := current_setting('app.stock_opname_post_session', true);
begin
  if auth.uid() is null or not public.reqc_has_permission('storage.stock_opname.post') then
    raise exception 'Not allowed to post stock opname';
  end if;
  perform set_config('app.stock_opname_post_session', p_session_id::text, true);
  perform public.stock_opname_post_session_internal(p_session_id);
  perform set_config('app.stock_opname_post_session', coalesce(v_previous, ''), true);
end;
$$;
revoke all on function public.stock_opname_post_session(bigint) from public, anon;
grant execute on function public.stock_opname_post_session(bigint) to authenticated;

commit;
