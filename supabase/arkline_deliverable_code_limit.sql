begin;
-- Preserve existing master codes such as IGR, while accepting a single letter.
alter table public.arkline_dir_deliverables drop constraint arkline_dir_deliverables_code_check;
alter table public.arkline_dir_deliverables add constraint arkline_dir_deliverables_code_check
check(code ~ '^[A-Z][A-Z0-9]{0,11}$');
create function public.validate_new_arkline_deliverable_code() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
   if new.code !~ '^[A-Z]{1,2}$' then raise exception 'Deliverable code must contain 1-2 uppercase letters'; end if;
 elsif new.code is distinct from old.code and new.code !~ '^[A-Z]{1,2}$' then
   raise exception 'Deliverable code must contain 1-2 uppercase letters';
 end if;
 return new;
end $$;
revoke all on function public.validate_new_arkline_deliverable_code() from public,anon,authenticated;
create trigger validate_new_arkline_deliverable_code before insert or update of code on public.arkline_dir_deliverables
for each row execute function public.validate_new_arkline_deliverable_code();
commit;
