begin;
create function public.can_pick_arkline_endorsement() returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.dir_user_profiles p
 where p.authenticated_id=auth.uid() and (p.role='admin' or exists(select 1 from public.dir_user_roles r where r.role=p.role and r.permission_code='storage.restock_picker.edit')));
$$;
revoke all on function public.can_pick_arkline_endorsement() from public,anon;
grant execute on function public.can_pick_arkline_endorsement() to authenticated;
create table public.arkline_endorsement_pick_tasks(
 id uuid primary key default gen_random_uuid(),
 endorsement_item_id uuid not null unique references public.arkline_endorsement_items(id) on delete restrict,
 requested_qty integer not null check(requested_qty>0),
 fulfilled_qty integer not null default 0 check(fulfilled_qty>=0 and fulfilled_qty<=requested_qty),
 created_at timestamptz not null default now(), completed_at timestamptz,
 check ((fulfilled_qty=requested_qty)=(completed_at is not null))
);
create table public.arkline_endorsement_picks(
 id uuid primary key,
 task_id uuid not null references public.arkline_endorsement_pick_tasks(id),
 source_storage_id bigint not null,
 qty integer not null check(qty>0),
 movement_id bigint not null unique references public.warehouse_storage_movements(id),
 picked_by uuid not null, picked_at timestamptz not null default now()
);
create index on public.arkline_endorsement_pick_tasks(created_at) where completed_at is null;
create index on public.arkline_endorsement_picks(task_id);
create trigger endorsement_pick_realtime after insert or update or delete on public.arkline_endorsement_pick_tasks
for each statement execute function public.broadcast_warehouse_ms_change('warehouse:restock');
alter table public.arkline_endorsement_pick_tasks enable row level security;
alter table public.arkline_endorsement_picks enable row level security;
revoke all on public.arkline_endorsement_pick_tasks,public.arkline_endorsement_picks from public,anon,authenticated;
grant select on public.arkline_endorsement_pick_tasks,public.arkline_endorsement_picks to authenticated;
create policy endorsement_pick_read on public.arkline_endorsement_pick_tasks for select to authenticated using(public.can_pick_arkline_endorsement());
create policy endorsement_pick_history_read on public.arkline_endorsement_picks for select to authenticated using(public.can_pick_arkline_endorsement());

create function public.queue_arkline_endorsement_pick() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.arkline_endorsement_pick_tasks(endorsement_item_id,requested_qty) values(new.id,new.qty);
 return new;
end $$;
revoke all on function public.queue_arkline_endorsement_pick() from public,anon,authenticated;
create trigger queue_arkline_endorsement_pick after insert on public.arkline_endorsement_items
for each row execute function public.queue_arkline_endorsement_pick();

create function public.list_arkline_endorsement_pick_tasks()
returns table(id uuid,sku_id text,item_name text,size text,qty integer,requested_qty integer,fulfilled_qty integer,recipient_name text,username text,created_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if not public.can_pick_arkline_endorsement() then raise exception 'Restock picker access required' using errcode='42501'; end if;
 return query select t.id,i.sku,i.product_name,i.size,t.requested_qty-t.fulfilled_qty,t.requested_qty,t.fulfilled_qty,e.recipient_name,e.username,t.created_at
 from public.arkline_endorsement_pick_tasks t
 join public.arkline_endorsement_items i on i.id=t.endorsement_item_id
 join public.arkline_endorsements e on e.id=i.endorsement_id
 where t.completed_at is null order by t.created_at;
end $$;
revoke all on function public.list_arkline_endorsement_pick_tasks() from public,anon;
grant execute on function public.list_arkline_endorsement_pick_tasks() to authenticated;

create function public.list_arkline_endorsement_pick_sources(p_task_id uuid)
returns table(storage_id bigint,label text,qty numeric)
language plpgsql security definer set search_path='' as $$
begin
 if not public.can_pick_arkline_endorsement() then raise exception 'Restock picker access required' using errcode='42501'; end if;
 return query select s.id,concat_ws(' / ',l.location_type,l.location_id::text,nullif(l.location_code,''),nullif(l.sub_location,'')),s.qty
 from public.arkline_endorsement_pick_tasks t
 join public.arkline_endorsement_items i on i.id=t.endorsement_item_id
 join public.warehouse_storage s on upper(btrim(coalesce(s.sku_id,s.source_variant_code,'')))=upper(btrim(i.sku))
  and coalesce((public.warehouse_size_aliases(s.size))[1],'')=coalesce((public.warehouse_size_aliases(i.size))[1],'')
 join public.dir_rack_locations l on l.id=s.rack_location_id
 where t.id=p_task_id and t.completed_at is null and s.is_active and s.qty>0
 and upper(coalesce(l.group_code,''))='ARKLINE' and upper(l.location_type) in ('PALLET','SHELVING')
 order by l.location_type,s.id;
end $$;
revoke all on function public.list_arkline_endorsement_pick_sources(uuid) from public,anon;
grant execute on function public.list_arkline_endorsement_pick_sources(uuid) to authenticated;

create function public.complete_arkline_endorsement_pick(p_pick_id uuid,p_task_id uuid,p_source_storage_id bigint,p_qty integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.arkline_endorsement_pick_tasks%rowtype; i public.arkline_endorsement_items%rowtype;
 e public.arkline_endorsements%rowtype; s public.warehouse_storage%rowtype; l public.dir_rack_locations%rowtype;
 previous public.arkline_endorsement_picks%rowtype; movement bigint; actor text; source_label text;
begin
 if not public.can_pick_arkline_endorsement() then raise exception 'Restock picker access required' using errcode='42501'; end if;
 if p_pick_id is null or p_qty is null or p_qty<=0 then raise exception 'Valid pick ID and positive quantity required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_pick_id::text,0));
 select * into previous from public.arkline_endorsement_picks where id=p_pick_id;
 if found then
   if previous.task_id<>p_task_id or previous.source_storage_id<>p_source_storage_id or previous.qty<>p_qty or previous.picked_by<>auth.uid() then raise exception 'Pick ID already used'; end if;
   return jsonb_build_object('id',previous.id,'qty',previous.qty,'already_completed',true);
 end if;
 select * into t from public.arkline_endorsement_pick_tasks where id=p_task_id for update;
 if not found or t.completed_at is not null then raise exception 'Open endorsement pick not found'; end if;
 if p_qty>t.requested_qty-t.fulfilled_qty then raise exception 'Quantity exceeds remaining endorsement request'; end if;
 select * into i from public.arkline_endorsement_items where id=t.endorsement_item_id;
 select * into e from public.arkline_endorsements where id=i.endorsement_id;
 select * into s from public.warehouse_storage where id=p_source_storage_id for update;
 if not found or not s.is_active or s.qty<p_qty then raise exception 'Insufficient source stock'; end if;
 select * into l from public.dir_rack_locations where id=s.rack_location_id;
 if upper(coalesce(l.group_code,''))<>'ARKLINE' or upper(coalesce(l.location_type,'')) not in ('PALLET','SHELVING') then raise exception 'Choose Arkline shelving or pallet stock'; end if;
 if upper(btrim(coalesce(s.sku_id,s.source_variant_code,'')))<>upper(btrim(i.sku))
 or coalesce((public.warehouse_size_aliases(s.size))[1],'')<>coalesce((public.warehouse_size_aliases(i.size))[1],'') then raise exception 'Source SKU/size does not match endorsement'; end if;
 actor:=auth.uid()::text;
 source_label:=concat_ws(' / ',l.location_type,l.location_id::text,nullif(l.location_code,''),nullif(l.sub_location,''));
 -- This is a physical stock take only. Never update Upload or restock_request.
 update public.warehouse_storage set qty=qty-p_qty,updated_at=now(),updated_by=actor where id=s.id;
 insert into public.warehouse_storage_movements(warehouse_storage_id,movement_type,qty,from_location_label,to_location_label,item_name,size,sku_id,created_by)
 values(s.id,'TAKE_OUT',p_qty,source_label,'For Endorse: '||e.recipient_name||' / '||e.username||' / '||t.id,i.product_name,i.size,i.sku,actor)
 returning id into movement;
 insert into public.arkline_endorsement_picks values(p_pick_id,t.id,s.id,p_qty,movement,auth.uid(),now());
 update public.arkline_endorsement_pick_tasks set fulfilled_qty=fulfilled_qty+p_qty,
 completed_at=case when fulfilled_qty+p_qty=requested_qty then now() else null end where id=t.id;
 return jsonb_build_object('id',p_pick_id,'qty',p_qty,'remaining',t.requested_qty-t.fulfilled_qty-p_qty);
end $$;
revoke all on function public.complete_arkline_endorsement_pick(uuid,uuid,bigint,integer) from public,anon;
grant execute on function public.complete_arkline_endorsement_pick(uuid,uuid,bigint,integer) to authenticated;
commit;
