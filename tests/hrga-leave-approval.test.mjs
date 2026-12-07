import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('UUID leave approval is atomic, authorized and cannot deduct twice', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function hrga_is_approver() returns boolean language sql as $$ select current_setting('test.approver', true) = 'yes' $$;
      set test.approver = 'yes';
      create table dir_user_profiles (id text primary key, role text, leave_used smallint, email text, authenticated_id uuid);
      create table hrga_public_holidays (holiday_date date);
      create table hrga_leave_requests (
        id uuid primary key, employee_authenticated_id uuid, employee_email_snapshot text,
        start_date date, end_date date, status text, approved_at timestamptz, approved_by uuid
      );
      insert into dir_user_profiles values ('person', 'staff', 2, 'test@example.invalid', '00000000-0000-0000-0000-000000000002');
      insert into hrga_public_holidays values ('2026-12-07');
      insert into hrga_leave_requests values ('00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000002', null, '2026-12-04', '2026-12-08', 'SUBMITTED', null, null);
    `)
    await db.exec(await readFile(new URL('../supabase/hrga_leave_manual_approval_uuid.sql', import.meta.url), 'utf8'))
    const approve = () => db.query("select hrga_set_leave_request_status('00000000-0000-0000-0000-000000000010', 'APPROVED') as updated")
    assert.equal((await approve()).rows[0].updated, true)
    assert.equal((await db.query('select leave_used from dir_user_profiles')).rows[0].leave_used, 4)
    assert.equal((await approve()).rows[0].updated, false)
    assert.equal((await db.query('select leave_used from dir_user_profiles')).rows[0].leave_used, 4)
    assert.equal((await db.query('select approved_by from hrga_leave_requests')).rows[0].approved_by, '00000000-0000-0000-0000-000000000001')

    await db.exec("update hrga_leave_requests set status='SUBMITTED'; update dir_user_profiles set role='admin';")
    await approve()
    assert.equal((await db.query('select leave_used from dir_user_profiles')).rows[0].leave_used, 4)
    await db.exec("update hrga_leave_requests set status='SUBMITTED';")
    await db.query("select hrga_set_leave_request_status('00000000-0000-0000-0000-000000000010', 'REJECTED')")
    assert.equal((await db.query('select leave_used from dir_user_profiles')).rows[0].leave_used, 4)

    await db.exec("set test.approver='no';")
    await assert.rejects(approve(), /Only HRGA approvers/)
    await db.exec("set test.approver='yes'; update hrga_leave_requests set status='SUBMITTED'; delete from dir_user_profiles;")
    await assert.rejects(approve(), /Could not find the person profile/)
    assert.equal((await db.query('select status from hrga_leave_requests')).rows[0].status, 'SUBMITTED')

    await db.exec(`
      insert into dir_user_profiles values ('person', 'staff', 4, '', '00000000-0000-0000-0000-000000000002');
      alter table hrga_leave_requests add constraint simulate_failed_save check (status <> 'APPROVED');
    `)
    await assert.rejects(approve(), /simulate_failed_save/)
    assert.equal((await db.query('select leave_used from dir_user_profiles')).rows[0].leave_used, 4)
  } finally {
    await db.close()
  }
})
