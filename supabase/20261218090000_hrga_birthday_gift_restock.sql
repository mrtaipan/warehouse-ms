-- Approval creates one pick task; only completion consumes warehouse stock.
alter table public.restock_request
  add column if not exists birthday_gift_request_id bigint references public.hrga_birthday_gift(id);

create unique index if not exists restock_request_birthday_gift_unique
  on public.restock_request (birthday_gift_request_id)
  where birthday_gift_request_id is not null;

create or replace function public.guard_birthday_gift_decision()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and current_setting('warehouse.birthday_gift_decision_id', true) is distinct from old.id::text then
    raise exception 'Decide birthday gifts through the HRGA approval action.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_birthday_gift_decision_trigger on public.hrga_birthday_gift;
create trigger guard_birthday_gift_decision_trigger
before update of status on public.hrga_birthday_gift
for each row execute function public.guard_birthday_gift_decision();
revoke all on function public.guard_birthday_gift_decision() from public, anon, authenticated;

create or replace function public.guard_birthday_gift_restock_task()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.birthday_gift_request_id is not null then
      raise exception 'Birthday Gift pick tasks cannot be deleted.' using errcode = '42501';
    end if;
    return old;
  end if;
  if old.birthday_gift_request_id is null then return new; end if;
  if old.request_status = 'open' and new.request_status = 'open'
     and to_jsonb(new) - 'take_from' is not distinct from to_jsonb(old) - 'take_from' then
    return new;
  end if;
  if old.request_status = 'open' and new.request_status = 'completed'
     and current_setting('warehouse.birthday_gift_completion_id', true) = old.id::text
     and new.fulfilled_qty = 1 and nullif(new.storage_id, '') is not null then
    return new;
  end if;
  raise exception 'Complete this Birthday Gift through the stock pick action.' using errcode = '42501';
end;
$$;

drop trigger if exists guard_birthday_gift_restock_task_trigger on public.restock_request;
create trigger guard_birthday_gift_restock_task_trigger
before update or delete on public.restock_request
for each row execute function public.guard_birthday_gift_restock_task();
revoke all on function public.guard_birthday_gift_restock_task() from public, anon, authenticated;

create or replace function public.hrga_decide_birthday_gift(
  p_request_id bigint,
  p_next_status text,
  p_source_type text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  gift public.hrga_birthday_gift%rowtype;
  task_id uuid;
  source_group text := upper(trim(coalesce(p_source_type, '')));
begin
  if auth.uid() is null or not public.hrga_is_approver() then
    raise exception 'Only HRGA approvers can decide birthday gift requests.' using errcode = '42501';
  end if;
  if coalesce(p_next_status, '') not in ('APPROVED', 'REJECTED') then
    raise exception 'Invalid birthday gift status.';
  end if;
  if p_next_status = 'APPROVED' and source_group not in ('MOB', 'OI', 'ARKLINE') then
    raise exception 'Choose the stock group before approving the gift.';
  end if;

  select * into gift
  from public.hrga_birthday_gift
  where id = p_request_id
  for update;
  if not found or gift.status <> 'SUBMITTED' then
    raise exception 'This birthday gift request is no longer submitted.';
  end if;

  perform pg_catalog.set_config('warehouse.birthday_gift_decision_id', gift.id::text, true);
  update public.hrga_birthday_gift
  set status = p_next_status,
      approved_at = now(),
      approved_by = auth.uid()::text
  where id = gift.id;

  if p_next_status = 'APPROVED' then
    insert into public.restock_request (
      requester_user_id, requester_name, item_name, size, qty,
      take_from, search_term, source_type, note, request_status,
      birthday_gift_request_id
    ) values (
      auth.uid(), 'Warehouse Leader',
      gift.item_name, coalesce(nullif(trim(gift.size), ''), '-'), 1,
      'Location is not found', gift.item_name, source_group,
      'Birthday Gift untuk ' || coalesce(nullif(trim(gift.employee_name_snapshot), ''), 'pemohon'), 'open',
      gift.id
    ) returning id into task_id;
  end if;

  return task_id;
end;
$$;

revoke all on function public.hrga_decide_birthday_gift(bigint, text, text) from public, anon;
grant execute on function public.hrga_decide_birthday_gift(bigint, text, text) to authenticated;

-- A birthday gift is an issue, never an unrecorded or excess restock.
create or replace function public.complete_birthday_gift_restock(
  p_request_id uuid,
  p_source_storage_id bigint
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  task public.restock_request%rowtype;
  stock public.warehouse_storage%rowtype;
  location public.dir_rack_locations%rowtype;
  source_label text;
  stock_token text;
  actor text;
  changed integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.dir_user_profiles p
    where p.authenticated_id = auth.uid()
      and (p.role = 'admin' or exists (
        select 1 from public.dir_user_roles r
        where r.role = p.role and r.permission_code = 'storage.restock_picker.edit'
      ))
  ) then
    raise exception 'Restock picker access is required.' using errcode = '42501';
  end if;

  select * into task from public.restock_request
  where id = p_request_id for update;
  if not found or task.birthday_gift_request_id is null or task.request_status <> 'open' then
    raise exception 'Open birthday gift task not found.';
  end if;

  select * into stock from public.warehouse_storage
  where id = p_source_storage_id for update;
  if not found or stock.qty < 1 then
    raise exception 'Selected stock is no longer available.';
  end if;
  select * into location from public.dir_rack_locations
  where id = stock.rack_location_id;
  if not found or upper(coalesce(location.group_code, '')) <> task.source_type then
    raise exception 'Selected stock is not in the gift stock group.';
  end if;
  if task.source_type = 'ARKLINE' and location.is_picking_shelf then
    raise exception 'Choose an Arkline pallet location.';
  end if;
  if coalesce(nullif(trim(task.size), ''), '-') <> '-'
     and (public.warehouse_size_aliases(task.size))[1]
         is distinct from (public.warehouse_size_aliases(stock.size))[1] then
    raise exception 'Selected stock size does not match the gift.';
  end if;
  stock_token := upper(split_part(trim(task.search_term), ' ', 1));
  if length(stock_token) >= 4
     and upper(coalesce(stock.sku_id, '')) not like stock_token || '%'
     and upper(coalesce(stock.item_name, '')) not like '%' || stock_token || '%'
     and upper(coalesce(stock.source_variant_code, '')) not like stock_token || '%' then
    raise exception 'Selected stock item does not match the gift.';
  end if;

  source_label := pg_catalog.concat_ws(' / ',
    nullif(trim(location.location_type), ''),
    nullif(trim(location.location_id::text), ''),
    nullif(trim(location.location_code), ''),
    nullif(trim(location.sub_location), '')
  );
  actor := coalesce(nullif(auth.jwt() ->> 'email', ''), auth.uid()::text);

  if stock.qty = 1 then
    delete from public.warehouse_storage where id = stock.id;
  else
    update public.warehouse_storage
    set qty = qty - 1, updated_by = actor, updated_at = now()
    where id = stock.id and qty >= 1;
  end if;
  get diagnostics changed = row_count;
  if changed <> 1 then
    raise exception 'Stock could not be updated; gift task remains open.';
  end if;

  insert into public.warehouse_storage_movements (
    warehouse_storage_id, movement_type, qty, from_location_label,
    to_location_label, item_name, size, sku_id, created_by
  ) values (
    stock.id, 'RESTOCK_OUT', 1, source_label,
    task.requester_name || ' / ' || task.note,
    stock.item_name, stock.size,
    coalesce(stock.sku_id, stock.source_variant_code), actor
  );

  perform pg_catalog.set_config('warehouse.birthday_gift_completion_id', task.id::text, true);
  update public.restock_request
  set take_from = source_label,
      storage_id = stock.id::text,
      source_sku_id = coalesce(stock.sku_id, stock.source_variant_code),
      fulfilled_qty = 1,
      request_status = 'completed',
      completed_at = now(),
      completed_by = actor
  where id = task.id and request_status = 'open';
  get diagnostics changed = row_count;
  if changed <> 1 then
    raise exception 'Gift task could not be completed; stock change was rolled back.';
  end if;
  return true;
end;
$$;

revoke all on function public.complete_birthday_gift_restock(uuid, bigint) from public, anon;
grant execute on function public.complete_birthday_gift_restock(uuid, bigint) to authenticated;

-- All staff now submit through MyARKLIFE; previously issued public links are retired.
revoke all on function public.submit_signed_hrga_request(text, text, date, date, text, date, text, text)
  from public, anon, authenticated;
