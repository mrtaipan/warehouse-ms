begin;

-- The live column already allows NULL; keep this repeatable for older environments.
alter table public.arkline_qc_reject_reasons
  alter column is_repairable drop not null,
  alter column is_repairable drop default;

create table if not exists public.arkline_qc_reject_reason_merges (
  id uuid primary key default gen_random_uuid(),
  source_reason_id uuid not null,
  source_reason_name text not null,
  target_reason_id uuid not null,
  target_reason_name text not null,
  merged_by text not null,
  merged_at timestamptz not null default now()
);

alter table public.arkline_qc_reject_reason_merges enable row level security;
revoke all on public.arkline_qc_reject_reason_merges from public, anon, authenticated;
grant select on public.arkline_qc_reject_reason_merges to authenticated;

drop policy if exists arkline_reject_reason_merges_admin_select on public.arkline_qc_reject_reason_merges;
create policy arkline_reject_reason_merges_admin_select
on public.arkline_qc_reject_reason_merges for select to authenticated
using (lower((select auth.jwt() ->> 'email')) = 'mr.peneliti@gmail.com');

-- QC staff may still register a new reason, but classification and deletion
-- of existing reasons are reserved for Settings admins.
drop policy if exists arkline_qc_reject_reasons_authenticated_update on public.arkline_qc_reject_reasons;
create policy arkline_qc_reject_reasons_authenticated_update
on public.arkline_qc_reject_reasons for update to authenticated
using (lower((select auth.jwt() ->> 'email')) = 'mr.peneliti@gmail.com')
with check (lower((select auth.jwt() ->> 'email')) = 'mr.peneliti@gmail.com');

drop policy if exists arkline_qc_reject_reasons_authenticated_delete on public.arkline_qc_reject_reasons;
create policy arkline_qc_reject_reasons_authenticated_delete
on public.arkline_qc_reject_reasons for delete to authenticated
using (lower((select auth.jwt() ->> 'email')) = 'mr.peneliti@gmail.com');

create or replace function public.merge_arkline_qc_reject_reasons(p_source_id uuid, p_target_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_source public.arkline_qc_reject_reasons%rowtype;
  v_target public.arkline_qc_reject_reasons%rowtype;
  v_defect record;
  v_existing uuid;
begin
  if auth.uid() is null or lower(coalesce(auth.jwt() ->> 'email', '')) <> 'mr.peneliti@gmail.com' then
    raise exception 'Only admin can merge reject reasons';
  end if;
  if p_source_id is null or p_target_id is null or p_source_id = p_target_id then
    raise exception 'Choose two different reject reasons';
  end if;

  -- Lock both master rows consistently so concurrent merges cannot interleave.
  perform id from public.arkline_qc_reject_reasons
  where id in (p_source_id, p_target_id) order by id for update;
  select * into v_source from public.arkline_qc_reject_reasons where id = p_source_id;
  select * into v_target from public.arkline_qc_reject_reasons where id = p_target_id;
  if v_source.id is null or v_target.id is null or not v_target.is_active then
    raise exception 'Source or active destination reject reason not found';
  end if;

  update public.arkline_qc_reject_details set reject_reason_id = p_target_id where reject_reason_id = p_source_id;
  update public.arkline_qc_return_batch_lines set reject_reason_id = p_target_id where reject_reason_id = p_source_id;
  update public.arkline_qc_rejection_storage_lines
  set reject_reason_id = p_target_id, reason_snapshot = v_target.reason_name
  where reject_reason_id = p_source_id;

  -- CMT defects are unique per inspection and name: fold quantities on collision.
  for v_defect in
    select id, cmt_inspection_id, major_qty, minor_qty
    from public.arkline_cmt_inspection_defects
    where reject_reason_id = p_source_id
    for update
  loop
    select id into v_existing
    from public.arkline_cmt_inspection_defects
    where cmt_inspection_id = v_defect.cmt_inspection_id
      and reject_reason_name = v_target.reason_name
      and id <> v_defect.id
    for update;
    if v_existing is not null then
      update public.arkline_cmt_inspection_defects
      set major_qty = major_qty + v_defect.major_qty,
          minor_qty = minor_qty + v_defect.minor_qty
      where id = v_existing;
      delete from public.arkline_cmt_inspection_defects where id = v_defect.id;
    else
      update public.arkline_cmt_inspection_defects
      set reject_reason_id = p_target_id, reject_reason_name = v_target.reason_name
      where id = v_defect.id;
    end if;
  end loop;

  insert into public.arkline_qc_reject_reason_merges
    (source_reason_id, source_reason_name, target_reason_id, target_reason_name, merged_by)
  values (v_source.id, v_source.reason_name, v_target.id, v_target.reason_name, auth.jwt() ->> 'email');
  delete from public.arkline_qc_reject_reasons where id = p_source_id;
end;
$$;

revoke all on function public.merge_arkline_qc_reject_reasons(uuid, uuid) from public, anon;
grant execute on function public.merge_arkline_qc_reject_reasons(uuid, uuid) to authenticated;

commit;
