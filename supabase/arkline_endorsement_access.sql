begin;

insert into public.dir_user_permissions(code,label,description) values
 ('arkline.progress_snapshot.endorsement.view','View Endorsement Snapshot','View Endorsement Hub, charts and history.'),
 ('arkline.progress_snapshot.endorsement.add','Add Endorsement Snapshot','Register endorsements and create deliverable types.')
on conflict(code) do update set label=excluded.label,description=excluded.description;
insert into public.dir_user_roles(role,permission_code)
select 'arkline_staff',code from public.dir_user_permissions
where code in ('arkline.progress_snapshot.endorsement.view','arkline.progress_snapshot.endorsement.add')
and not exists(select 1 from public.dir_user_roles r where r.role='arkline_staff' and r.permission_code=code);

create or replace function public.can_access_arkline_endorsement(p_action text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and p_action in ('view','add') and exists(
   select 1 from public.dir_user_profiles p
   where p.authenticated_id=auth.uid() and p.role<>'external' and (
     p.role='admin' or exists(
       select 1 from public.dir_user_roles r where r.role=p.role and (
         r.permission_code='arkline.progress_snapshot.endorsement.' || p_action
         or (p_action='view' and r.permission_code='arkline.progress_snapshot.endorsement.add')
       )
     )
   )
 );
$$;
revoke all on function public.can_access_arkline_endorsement(text) from public,anon;
grant execute on function public.can_access_arkline_endorsement(text) to authenticated;

-- Reads follow the explicit snapshot permission; writes remain restricted to the RPC.
alter policy endorsement_admin_read on public.arkline_endorsements
 using ((select public.can_access_arkline_endorsement('view')));
alter policy endorsement_items_admin_read on public.arkline_endorsement_items
 using ((select public.can_access_arkline_endorsement('view')));
alter policy endorsement_deliverables_read on public.arkline_endorsement_deliverables
 using ((select public.can_access_arkline_endorsement('view')));
alter policy deliverable_master_read on public.arkline_dir_deliverables
 using ((select public.can_access_arkline_endorsement('view')));
alter policy deliverable_master_create on public.arkline_dir_deliverables
 with check ((select public.can_access_arkline_endorsement('add')));

-- Preserve the live submit implementation; only replace its former admin-only guard.
do $$
declare definition text; old_guard text := $guard$select email into actor_email from public.dir_user_profiles where authenticated_id=actor and role='admin';
 if actor is null or actor_email is null then raise exception 'Admin access required'; end if;$guard$;
 new_guard text := $guard$select email into actor_email from public.dir_user_profiles where authenticated_id=actor;
 if not public.can_access_arkline_endorsement('add') or actor_email is null then
   raise exception 'Endorsement registration access required' using errcode='42501';
 end if;$guard$;
begin
 definition := pg_get_functiondef('public.submit_arkline_endorsement(uuid,jsonb,jsonb,jsonb)'::regprocedure);
 if position(old_guard in definition)>0 then
   execute replace(definition,old_guard,new_guard);
 elsif position('public.can_access_arkline_endorsement(''add'')' in definition)=0 then
   raise exception 'Submit function guard changed; review migration before applying';
 end if;
end $$;
revoke all on function public.submit_arkline_endorsement(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.submit_arkline_endorsement(uuid,jsonb,jsonb,jsonb) to authenticated;

commit;
