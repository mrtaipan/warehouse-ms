-- Manual approval only. Does not schedule or approve existing requests.
create or replace function public.hrga_set_leave_request_status(p_request_id uuid, p_next_status text)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_request public.hrga_leave_requests%rowtype;
  v_profile record;
  v_days integer;
begin
  if auth.uid() is null or not coalesce(public.hrga_is_approver(), false) then
    raise exception 'Only HRGA approvers can update leave requests.' using errcode = '42501';
  end if;
  if upper(coalesce(p_next_status, '')) not in ('APPROVED', 'REJECTED') then
    raise exception 'Invalid leave request status.';
  end if;

  select * into v_request from public.hrga_leave_requests where id = p_request_id for update;
  if not found then raise exception 'Leave request not found or access denied.'; end if;
  if upper(coalesce(v_request.status, '')) <> 'SUBMITTED' then return false; end if;

  if upper(p_next_status) = 'APPROVED' then
    if v_request.start_date is null or v_request.end_date is null or v_request.end_date < v_request.start_date then
      raise exception 'Leave request dates are invalid.';
    end if;
    select profile.id, profile.role, profile.leave_used into v_profile
    from public.dir_user_profiles profile
    where (v_request.employee_authenticated_id is not null and profile.authenticated_id = v_request.employee_authenticated_id)
       or (nullif(trim(v_request.employee_email_snapshot), '') is not null
           and lower(profile.email) = lower(trim(v_request.employee_email_snapshot)))
    order by case when profile.authenticated_id = v_request.employee_authenticated_id then 0 else 1 end, profile.id
    limit 1 for update of profile;
    if not found then raise exception 'Could not find the person profile for this leave request.'; end if;

    select count(*)::integer into v_days
    from generate_series(v_request.start_date::timestamp, v_request.end_date::timestamp, interval '1 day') days(day_value)
    where extract(isodow from days.day_value) between 1 and 5
      and not exists (select 1 from public.hrga_public_holidays holiday where holiday.holiday_date = days.day_value::date);

    if lower(coalesce(v_profile.role, '')) <> 'admin' and v_days > 0 then
      update public.dir_user_profiles set leave_used = coalesce(v_profile.leave_used, 0) + v_days where id = v_profile.id;
      if not found then raise exception 'Cannot update leave balance. Approval was not saved.'; end if;
    end if;
  end if;

  update public.hrga_leave_requests
  set status = upper(p_next_status), approved_at = clock_timestamp(), approved_by = auth.uid()
  where id = p_request_id and status = 'SUBMITTED';
  if not found then raise exception 'Cannot update leave request. Approval was not saved.'; end if;
  return true;
end;
$$;

revoke all on function public.hrga_set_leave_request_status(uuid, text) from public, anon;
grant execute on function public.hrga_set_leave_request_status(uuid, text) to authenticated;
notify pgrst, 'reload schema';
