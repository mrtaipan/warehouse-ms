-- Run after reject_storage_outbound.sql and warehouse_shelving_queue.sql.
-- A release only creates a queue entry; stock is credited when putaway is completed.
begin;

alter table public.warehouse_reject_storage_outbounds
  add column if not exists release_target text,
  add column if not exists shelving_queue_id bigint references public.warehouse_shelving_queue(id);

alter table public.warehouse_reject_storage_outbounds
  drop constraint if exists warehouse_reject_outbounds_target_check;
alter table public.warehouse_reject_storage_outbounds
  add constraint warehouse_reject_outbounds_target_check
  check (release_target is null or release_target in ('GRADE_A', 'OTHER'));

create index if not exists warehouse_reject_outbounds_shelving_queue_idx
  on public.warehouse_reject_storage_outbounds(shelving_queue_id)
  where shelving_queue_id is not null;

create or replace function public.release_arkline_reject(
  p_source_ids uuid[], p_qty integer, p_reason text, p_target text,
  p_destination text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line record;
  v_actor text;
  v_sku text;
  v_size text;
  v_name text;
  v_koli text;
  v_grade text;
  v_source_type text;
  v_seen integer := 0;
  v_left integer := p_qty;
  v_take integer;
  v_available integer;
  v_outbound_id uuid;
  v_outbound_ids uuid[] := array[]::uuid[];
  v_queue_id bigint;
begin
  if (select auth.uid()) is null or not exists (
    select 1 from public.dir_user_profiles profile
    left join public.dir_user_roles role_map on role_map.role = profile.role
    where profile.authenticated_id = (select auth.uid())
      and (profile.role in ('admin', 'qc_coordinator', 'storage_coordinator')
        or role_map.permission_code in ('storage.location.add', 'storage.location.edit'))
  ) then
    raise exception 'Not allowed to release reject storage items';
  end if;
  if p_source_ids is null or cardinality(p_source_ids) = 0
     or array_position(p_source_ids, null) is not null
     or (select count(distinct id) from unnest(p_source_ids) as ids(id)) <> cardinality(p_source_ids) then
    raise exception 'Choose valid, distinct reject items';
  end if;
  if p_qty is null or p_qty < 1 then raise exception 'Release quantity must be positive'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'A release reason is required'; end if;
  if p_target is null or p_target not in ('GRADE_A', 'OTHER') then
    raise exception 'Choose Grade A or Other';
  end if;
  if p_target = 'OTHER' and nullif(btrim(p_destination), '') is null then
    raise exception 'A destination is required for Other';
  end if;

  v_actor := coalesce(nullif((select auth.jwt()) ->> 'email', ''), (select auth.uid())::text);

  -- Lock batches before lines so concurrent selections use the same lock order.
  perform batch.id
  from public.arkline_qc_rejection_storage_batches batch
  where batch.id in (
    select line.storage_batch_id from public.arkline_qc_rejection_storage_lines line
    where line.id = any(p_source_ids)
  )
  order by batch.id
  for update;

  perform line.id
  from public.arkline_qc_rejection_storage_lines line
  where line.id = any(p_source_ids)
  order by line.id
  for update;

  for v_line in
    select line.id, line.qty, line.size, line.grade, batch.sku_induk, batch.model_name_snapshot,
      batch.storage_number, batch.source_type, batch.status
    from public.arkline_qc_rejection_storage_lines line
    join public.arkline_qc_rejection_storage_batches batch on batch.id = line.storage_batch_id
    where line.id = any(p_source_ids)
    order by line.id
  loop
    v_seen := v_seen + 1;
    if v_line.status is distinct from 'STORED' then
      raise exception 'Only stored Arkline reject items can be released';
    end if;
    if v_seen = 1 then
      v_sku := nullif(btrim(v_line.sku_induk), '');
      v_size := nullif(btrim(v_line.size), '');
      v_name := v_line.model_name_snapshot;
      v_koli := v_line.storage_number;
      v_grade := v_line.grade;
      v_source_type := v_line.source_type;
      if v_sku is null or v_size is null then raise exception 'SKU and size are required'; end if;
    elsif upper(btrim(v_line.sku_induk)) is distinct from upper(v_sku)
       or upper(btrim(v_line.size)) is distinct from upper(v_size)
       or v_line.storage_number is distinct from v_koli
       or v_line.grade is distinct from v_grade
       or v_line.source_type is distinct from v_source_type then
      raise exception 'Choose items from the same koli, SKU, size, grade and source';
    end if;

    select greatest(v_line.qty - coalesce(sum(outbound.qty), 0), 0)::integer
    into v_available
    from public.warehouse_reject_storage_outbounds outbound
    where outbound.arkline_line_id = v_line.id;
    v_take := least(v_left, v_available);
    if v_take > 0 then
      v_outbound_id := public.release_reject_storage_item(
        'ARKLINE', v_line.id::text, v_take, p_reason,
        case when p_target = 'GRADE_A' then 'Shelving Queue' else btrim(p_destination) end
      );
      v_outbound_ids := array_append(v_outbound_ids, v_outbound_id);
      v_left := v_left - v_take;
    end if;
  end loop;

  if v_seen <> cardinality(p_source_ids) then raise exception 'Reject item not found'; end if;
  if v_left > 0 then raise exception 'Only % unit(s) remain in the selected reject items', p_qty - v_left; end if;

  if p_target = 'GRADE_A' then
    insert into public.warehouse_shelving_queue (
      source_location_label, sku_id, item_name, size,
      group_code, qty, notes, created_by
    ) values (
      'Reject Storage / ' || v_koli, v_sku, coalesce(nullif(v_name, ''), v_sku), v_size,
      'ARKLINE', p_qty, btrim(p_reason), v_actor
    ) returning id into v_queue_id;
  end if;

  update public.warehouse_reject_storage_outbounds
  set release_target = p_target, shelving_queue_id = v_queue_id
  where id = any(v_outbound_ids);
  return p_qty;
end;
$$;

revoke all on function public.release_arkline_reject(uuid[], integer, text, text, text) from public, anon;
grant execute on function public.release_arkline_reject(uuid[], integer, text, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
