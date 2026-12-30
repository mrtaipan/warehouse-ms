-- Run once as postgres. The leave request key and approved_by are UUIDs.
-- A submitted request is approved at 00:10 WIB on its start date.
-- Existing overdue requests are caught up by calling the function once after setup.

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

drop index if exists public.hrga_leave_requests_submitted_end_date_idx;
create index if not exists hrga_leave_requests_submitted_start_date_idx
  on public.hrga_leave_requests (start_date, id)
  where status = 'SUBMITTED';

create or replace function app_private.auto_approve_overdue_hrga_leave_requests()
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request public.hrga_leave_requests%rowtype;
  v_profile record;
  v_working_days integer;
  v_updated integer;
  v_approved integer := 0;
  v_skipped integer := 0;
begin
  for v_request in
    select request.*
    from public.hrga_leave_requests request
    where request.status = 'SUBMITTED'
      and request.start_date <= (now() at time zone 'Asia/Jakarta')::date
    order by request.start_date, request.id
    for update of request skip locked
  loop
    begin
      if v_request.start_date is null or v_request.end_date < v_request.start_date then
        raise exception 'Invalid leave dates';
      end if;

      select profile.id, profile.role into v_profile
      from public.dir_user_profiles profile
      where (v_request.employee_authenticated_id is not null
             and profile.authenticated_id = v_request.employee_authenticated_id)
         or (nullif(trim(v_request.employee_email_snapshot), '') is not null
             and lower(profile.email) = lower(trim(v_request.employee_email_snapshot)))
      order by case when profile.authenticated_id = v_request.employee_authenticated_id then 0 else 1 end,
               profile.id
      limit 1 for update of profile;
      if not found then
        raise exception 'Person profile not found';
      end if;

      select count(*)::integer into v_working_days
      from generate_series(
        v_request.start_date::timestamp,
        v_request.end_date::timestamp,
        interval '1 day'
      ) days(day_value)
      where extract(isodow from days.day_value) between 1 and 5
        and not exists (
          select 1 from public.hrga_public_holidays holiday
          where holiday.holiday_date = days.day_value::date
        );

      if lower(coalesce(v_profile.role, '')) <> 'admin' and v_working_days > 0 then
        update public.dir_user_profiles
        set leave_used = coalesce(leave_used, 0) + v_working_days
        where id = v_profile.id;
        get diagnostics v_updated = row_count;
        if v_updated <> 1 then raise exception 'Leave balance could not be updated'; end if;
      end if;

      update public.hrga_leave_requests
      set status = 'APPROVED', approved_at = clock_timestamp(), approved_by = null
      where id = v_request.id and status = 'SUBMITTED';
      get diagnostics v_updated = row_count;
      if v_updated <> 1 then raise exception 'Leave status could not be updated'; end if;

      v_approved := v_approved + 1;
    exception when others then
      v_skipped := v_skipped + 1;
      raise warning 'Skipped overdue leave request %: %', v_request.id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('approved', v_approved, 'skipped', v_skipped);
end;
$$;

revoke all on function app_private.auto_approve_overdue_hrga_leave_requests()
  from public, anon, authenticated, service_role;
grant execute on function app_private.auto_approve_overdue_hrga_leave_requests()
  to postgres;

-- pg_cron is configured in GMT/UTC; 17:10 UTC is 00:10 WIB the next day.
do $$
declare
  existing_job record;
begin
  if current_setting('cron.timezone', true) not in ('GMT', 'UTC') then
    raise exception 'Check cron.timezone before scheduling the WIB leave job';
  end if;
  for existing_job in
    select jobid from cron.job
    where jobname = 'hrga-auto-approve-overdue-leaves-0010-wib'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'hrga-auto-approve-overdue-leaves-0010-wib',
  '10 17 * * *',
  'select app_private.auto_approve_overdue_hrga_leave_requests();'
);
