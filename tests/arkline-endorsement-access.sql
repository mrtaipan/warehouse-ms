-- Run against a database with an arkline_staff profile. All changes roll back.
begin;
do $$
declare actor uuid;
begin
 select authenticated_id into actor from public.dir_user_profiles
 where role='arkline_staff' and authenticated_id is not null limit 1;
 if actor is null then raise exception 'Test requires an Arkline Staff profile'; end if;
 perform set_config('request.jwt.claim.sub',actor::text,true);
end $$;
set local role authenticated;
do $$
begin
 if not public.can_access_arkline_endorsement('view') or not public.can_access_arkline_endorsement('add') then
   raise exception 'Staff endorsement permissions were not granted';
 end if;
 if not exists(select 1 from public.arkline_dir_deliverables) then
   raise exception 'Staff cannot read deliverable types';
 end if;
end $$;
insert into public.arkline_dir_deliverables(code,name)
values('T' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,11)),'Rollback access test');
reset role;
delete from public.dir_user_roles where role='arkline_staff'
and permission_code in ('arkline.progress_snapshot.endorsement.view','arkline.progress_snapshot.endorsement.add');
set local role authenticated;
do $$
begin
 if public.can_access_arkline_endorsement('view') or public.can_access_arkline_endorsement('add') then
   raise exception 'Removed permissions still grant access';
 end if;
 if exists(select 1 from public.arkline_endorsements)
 or exists(select 1 from public.arkline_endorsement_items)
 or exists(select 1 from public.arkline_endorsement_deliverables)
 or exists(select 1 from public.arkline_dir_deliverables) then
   raise exception 'RLS permits endorsement reads without access';
 end if;
 begin
   insert into public.arkline_dir_deliverables(code,name)
   values('T' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,11)),'Unauthorized test');
   raise exception 'Deliverable creation allowed without Add';
 exception when insufficient_privilege then null;
 end;
 begin
   perform public.submit_arkline_endorsement(gen_random_uuid(),'{}','[]');
   raise exception 'Registration allowed without Add';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
