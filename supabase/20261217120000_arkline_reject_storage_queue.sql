-- Run after arkline_reject_release.sql and the storage movement migrations.
begin;

alter table public.warehouse_reject_storage_outbounds
  drop constraint if exists warehouse_reject_outbounds_target_check;
alter table public.warehouse_reject_storage_outbounds
  add constraint warehouse_reject_outbounds_target_check
  check (release_target is null or release_target in ('GRADE_A', 'OTHER', 'STORAGE_QUEUE'));

alter table public.warehouse_reject_storage_outbounds
  add column if not exists arkline_queue_group_id uuid;
create index if not exists arkline_reject_queue_group_idx
  on public.warehouse_reject_storage_outbounds(arkline_queue_group_id)
  where arkline_queue_group_id is not null;

create table if not exists public.arkline_reject_queue_allocations (
  id uuid primary key default gen_random_uuid(),
  outbound_id uuid not null references public.warehouse_reject_storage_outbounds(id) on delete restrict,
  rack_location_id bigint not null references public.dir_rack_locations(id),
  warehouse_storage_id bigint,
  qty integer not null check (qty > 0),
  stored_by text not null,
  stored_at timestamptz not null default now()
);
create index if not exists arkline_reject_queue_allocations_outbound_idx
  on public.arkline_reject_queue_allocations(outbound_id);
alter table public.arkline_reject_queue_allocations enable row level security;
revoke all on public.arkline_reject_queue_allocations from public, anon, authenticated;

-- Existing GRADE_A shelving entries are left untouched; only new releases use the queue.
create or replace function public.release_arkline_reject(
  p_source_ids uuid[], p_qty integer, p_reason text, p_target text,
  p_destination text default null
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_line record;
  v_first record;
  v_seen integer := 0;
  v_left integer := p_qty;
  v_available integer;
  v_take integer;
  v_outbound uuid;
  v_queue_group uuid := gen_random_uuid();
begin
  if (select auth.uid()) is null or not exists (
    select 1 from public.dir_user_profiles profile
    left join public.dir_user_roles role_map on role_map.role = profile.role
    where profile.authenticated_id = (select auth.uid())
      and (profile.role in ('admin', 'qc_coordinator', 'storage_coordinator')
        or role_map.permission_code in ('storage.location.add', 'storage.location.edit'))
  ) then raise exception 'Not allowed to release reject storage items'; end if;
  if p_source_ids is null or cardinality(p_source_ids) = 0
    or array_position(p_source_ids, null) is not null
    or (select count(distinct id) from unnest(p_source_ids) as ids(id)) <> cardinality(p_source_ids)
  then raise exception 'Choose valid, distinct reject items'; end if;
  if p_qty is null or p_qty < 1 or nullif(btrim(p_reason), '') is null then
    raise exception 'A positive quantity and release reason are required';
  end if;
  if p_target is null or p_target not in ('GRADE_A', 'OTHER') then
    raise exception 'Choose Grade A or Other';
  end if;
  if p_target = 'OTHER' and nullif(btrim(p_destination), '') is null then
    raise exception 'A destination is required for Other';
  end if;

  perform batch.id from public.arkline_qc_rejection_storage_batches batch
  where batch.id in (select line.storage_batch_id from public.arkline_qc_rejection_storage_lines line
    where line.id = any(p_source_ids)) order by batch.id for update;
  perform line.id from public.arkline_qc_rejection_storage_lines line
  where line.id = any(p_source_ids) order by line.id for update;

  for v_line in
    select line.id, line.qty, line.size, line.grade, batch.sku_induk,
      batch.storage_number, batch.source_type, batch.status
    from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
    where line.id = any(p_source_ids) order by line.id
  loop
    v_seen := v_seen + 1;
    if v_line.status is distinct from 'STORED' then
      raise exception 'Only stored Arkline reject items can be released';
    end if;
    if v_seen = 1 then
      v_first := v_line;
      if nullif(btrim(v_line.sku_induk), '') is null or nullif(btrim(v_line.size), '') is null then
        raise exception 'SKU and size are required';
      end if;
    elsif upper(btrim(v_line.sku_induk)) is distinct from upper(btrim(v_first.sku_induk))
      or upper(btrim(v_line.size)) is distinct from upper(btrim(v_first.size))
      or v_line.storage_number is distinct from v_first.storage_number
      or v_line.grade is distinct from v_first.grade
      or v_line.source_type is distinct from v_first.source_type then
      raise exception 'Choose items from the same koli, SKU, size, grade and source';
    end if;
    select greatest(v_line.qty - coalesce(sum(o.qty), 0), 0)::integer into v_available
    from public.warehouse_reject_storage_outbounds o where o.arkline_line_id = v_line.id;
    v_take := least(v_left, v_available);
    if v_take > 0 then
      v_outbound := public.release_reject_storage_item('ARKLINE', v_line.id::text, v_take,
        p_reason, case when p_target = 'GRADE_A' then 'Storage Queue' else btrim(p_destination) end);
      update public.warehouse_reject_storage_outbounds
      set release_target = case when p_target = 'GRADE_A' then 'STORAGE_QUEUE' else 'OTHER' end,
        arkline_queue_group_id = case when p_target = 'GRADE_A' then v_queue_group else null end
      where id = v_outbound;
      v_left := v_left - v_take;
    end if;
  end loop;
  if v_seen <> cardinality(p_source_ids) then raise exception 'Reject item not found'; end if;
  if v_left > 0 then raise exception 'Only % unit(s) remain in the selected reject items', p_qty - v_left; end if;
  return p_qty;
end;
$$;

create or replace function public.arkline_reject_storage_queue()
returns table (outbound_id uuid, sku text, item_name text, size text, koli text, qty integer, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not (
    public.reqc_has_permission('storage.queue.view')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.view')
    or public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then raise exception 'Not allowed to read Storage Queue'; end if;
  return query
    select o.arkline_queue_group_id, b.sku_induk::text,
      coalesce(nullif(b.model_name_snapshot, ''), b.sku_induk)::text,
      l.size::text, b.storage_number::text, sum(o.qty - coalesce(a.qty, 0))::integer,
      min(o.released_at)
    from public.warehouse_reject_storage_outbounds o
    join public.arkline_qc_rejection_storage_lines l on l.id = o.arkline_line_id
    join public.arkline_qc_rejection_storage_batches b on b.id = l.storage_batch_id
    left join lateral (select sum(x.qty) as qty from public.arkline_reject_queue_allocations x
      where x.outbound_id = o.id) a on true
    where o.release_target = 'STORAGE_QUEUE' and o.arkline_queue_group_id is not null
    group by o.arkline_queue_group_id, b.sku_induk, b.model_name_snapshot, l.size, b.storage_number
    having sum(o.qty - coalesce(a.qty, 0)) > 0;
end;
$$;

create or replace function public.store_arkline_reject_queue_qty(
  p_outbound_id uuid, p_rack_location_id bigint, p_qty integer, p_notes text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_source record;
  v_line record;
  v_location public.dir_rack_locations%rowtype;
  v_available integer;
  v_left integer := p_qty;
  v_take integer;
  v_storage_id bigint;
  v_actor text := coalesce(auth.jwt()->>'email', auth.uid()::text);
begin
  if (select auth.uid()) is null or not (
    public.reqc_has_permission('storage.queue.edit')
    or public.reqc_has_permission('storage.location.queue_area.storage_queue.edit')
  ) then raise exception 'Not allowed to store Storage Queue items'; end if;
  if p_qty is null or p_qty < 1 or length(coalesce(p_notes, '')) > 500 then
    raise exception 'Enter a positive quantity and notes up to 500 characters';
  end if;
  select * into v_location from public.dir_rack_locations where id = p_rack_location_id;
  if not found or upper(coalesce(v_location.group_code, '')) <> 'ARKLINE'
    or upper(coalesce(v_location.location_type, '')) not in ('PALLET', 'SHELVING') then
    raise exception 'Choose an Arkline pallet or shelving location';
  end if;

  perform o.id from public.warehouse_reject_storage_outbounds o
    where o.arkline_queue_group_id = p_outbound_id and o.release_target = 'STORAGE_QUEUE'
    order by o.id for update;
  select o.id, b.sku_induk, b.model_name_snapshot, l.size, b.storage_number
    into v_source from public.warehouse_reject_storage_outbounds o
    join public.arkline_qc_rejection_storage_lines l on l.id = o.arkline_line_id
    join public.arkline_qc_rejection_storage_batches b on b.id = l.storage_batch_id
    where o.arkline_queue_group_id = p_outbound_id and o.release_target = 'STORAGE_QUEUE'
    order by o.id limit 1;
  if not found then raise exception 'Arkline reject queue entry not found'; end if;
  select coalesce(sum(o.qty - coalesce(a.qty, 0)), 0)::integer into v_available
    from public.warehouse_reject_storage_outbounds o
    left join lateral (select sum(x.qty) as qty from public.arkline_reject_queue_allocations x
      where x.outbound_id = o.id) a on true
    where o.arkline_queue_group_id = p_outbound_id and o.release_target = 'STORAGE_QUEUE';
  if p_qty > v_available then raise exception 'Only % pcs remain in Storage Queue', v_available; end if;

  insert into public.warehouse_storage (rack_location_id, sku_id, source_variant_code, item_name,
    size, qty, brand_code, notes, updated_by)
  values (p_rack_location_id, v_source.sku_induk, v_source.sku_induk,
    coalesce(nullif(v_source.model_name_snapshot, ''), v_source.sku_induk),
    v_source.size, p_qty, 'ARKLINE',
    concat_ws(' | ', 'Stored from Reject Storage / ' || v_source.storage_number, nullif(btrim(p_notes), '')), v_actor)
  returning id into v_storage_id;

  for v_line in
    select o.id, (o.qty - coalesce(a.qty, 0))::integer as available
    from public.warehouse_reject_storage_outbounds o
    left join lateral (select sum(x.qty) as qty from public.arkline_reject_queue_allocations x
      where x.outbound_id = o.id) a on true
    where o.arkline_queue_group_id = p_outbound_id and o.release_target = 'STORAGE_QUEUE'
    order by o.id
  loop
    exit when v_left = 0;
    v_take := least(v_left, v_line.available);
    if v_take > 0 then
      insert into public.arkline_reject_queue_allocations
        (outbound_id, rack_location_id, warehouse_storage_id, qty, stored_by)
      values (v_line.id, p_rack_location_id, v_storage_id, v_take, v_actor);
      v_left := v_left - v_take;
    end if;
  end loop;
  insert into public.warehouse_storage_movements (warehouse_storage_id, movement_type, qty,
    from_location_label, to_location_label, item_name, size, sku_id, created_by)
  values (v_storage_id, 'STORE_QUEUE', p_qty, 'Reject Storage / ' || v_source.storage_number,
    concat_ws(' / ', v_location.location_type, v_location.location_id, v_location.location_code,
      nullif(v_location.sub_location, '')),
    coalesce(nullif(v_source.model_name_snapshot, ''), v_source.sku_induk),
    v_source.size, v_source.sku_induk, v_actor);
  return jsonb_build_object('stored_qty', p_qty, 'remaining_qty', v_available - p_qty);
end;
$$;

revoke all on function public.release_arkline_reject(uuid[], integer, text, text, text) from public, anon;
grant execute on function public.release_arkline_reject(uuid[], integer, text, text, text) to authenticated;
revoke all on function public.arkline_reject_storage_queue() from public, anon;
grant execute on function public.arkline_reject_storage_queue() to authenticated;
revoke all on function public.store_arkline_reject_queue_qty(uuid, bigint, integer, text) from public, anon;
grant execute on function public.store_arkline_reject_queue_qty(uuid, bigint, integer, text) to authenticated;
notify pgrst, 'reload schema';
commit;
