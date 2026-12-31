begin;
drop trigger if exists validate_new_arkline_deliverable_code on public.arkline_dir_deliverables;
drop function if exists public.validate_new_arkline_deliverable_code();
commit;
