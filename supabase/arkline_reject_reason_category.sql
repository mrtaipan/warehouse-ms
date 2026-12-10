begin;

alter table public.arkline_qc_reject_reasons
  add column if not exists category text;

create or replace function public.update_arkline_qc_reject_reason(
  p_reason_id uuid,
  p_reason_name text,
  p_category text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason public.arkline_qc_reject_reasons%rowtype;
  v_name text := btrim(coalesce(p_reason_name, ''));
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
begin
  if auth.uid() is null or lower(coalesce(auth.jwt() ->> 'email', '')) <> 'mr.peneliti@gmail.com' then
    raise exception 'Only admin can edit reject reasons';
  end if;
  if v_name = '' or length(v_name) > 160 then
    raise exception 'Reject reason name must be between 1 and 160 characters';
  end if;
  if length(coalesce(v_category, '')) > 80 then
    raise exception 'Reject category must be 80 characters or fewer';
  end if;

  select * into v_reason
  from public.arkline_qc_reject_reasons
  where id = p_reason_id
  for update;
  if not found then
    raise exception 'Reject reason not found';
  end if;
  if exists (
    select 1 from public.arkline_qc_reject_reasons
    where lower(reason_name) = lower(v_name) and id <> p_reason_id
  ) then
    raise exception 'A reject reason with this name already exists. Use Merge instead.';
  end if;

  update public.arkline_qc_reject_reasons
  set reason_name = v_name, category = v_category
  where id = p_reason_id;

  if v_name is distinct from v_reason.reason_name then
    update public.arkline_cmt_inspection_defects
    set reject_reason_name = v_name
    where reject_reason_id = p_reason_id;

    update public.arkline_qc_rejection_storage_lines
    set reason_snapshot = v_name
    where reject_reason_id = p_reason_id;
  end if;
end;
$$;

revoke all on function public.update_arkline_qc_reject_reason(uuid, text, text) from public, anon;
grant execute on function public.update_arkline_qc_reject_reason(uuid, text, text) to authenticated;

commit;
