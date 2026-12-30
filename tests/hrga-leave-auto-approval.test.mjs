import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create table public.dir_user_profiles (
    id text primary key, authenticated_id uuid, email text,
    role text, leave_used integer, leave_allocation integer
  );
  create table public.hrga_leave_requests (
    id uuid primary key, employee_authenticated_id uuid,
    employee_email_snapshot text, start_date date, end_date date,
    status text not null, approved_at timestamptz, approved_by uuid
  );
  create table public.hrga_public_holidays (holiday_date date);
`)

const sql = await readFile(new URL('../supabase/hrga_leave_auto_approval.sql', import.meta.url), 'utf8')
await db.exec(sql.split('-- pg_cron is configured')[0])

test('overdue submitted leave deducts working days once and skips holidays', async () => {
  await db.exec(`
    insert into dir_user_profiles values
      ('staff','00000000-0000-0000-0000-000000000001','staff@example.com','warehouse_staff',1,12),
      ('admin','00000000-0000-0000-0000-000000000002','admin@example.com','admin',0,12);
    insert into hrga_public_holidays values ('2020-12-22');
    insert into hrga_leave_requests values
      ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',null,'2020-12-21','2020-12-23','SUBMITTED',null,null),
      ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000002',null,'2020-12-21','2020-12-21','SUBMITTED',null,null),
      ('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000001',null,'2999-12-21','2999-12-21','SUBMITTED',null,null),
      ('00000000-0000-0000-0000-000000000014','00000000-0000-0000-0000-000000000001',null,'2020-12-21','2020-12-21','APPROVED',now(),null);
  `)

  const first = (await db.query('select app_private.auto_approve_overdue_hrga_leave_requests() as result')).rows[0].result
  assert.deepEqual(first, { approved: 2, skipped: 0 })
  assert.equal((await db.query("select leave_used from dir_user_profiles where id='staff'")).rows[0].leave_used, 3)
  assert.equal((await db.query("select leave_used from dir_user_profiles where id='admin'")).rows[0].leave_used, 0)
  assert.equal((await db.query("select status from hrga_leave_requests where id='00000000-0000-0000-0000-000000000013'")).rows[0].status, 'SUBMITTED')
  assert.equal((await db.query("select status from hrga_leave_requests where id='00000000-0000-0000-0000-000000000011'")).rows[0].status, 'APPROVED')

  const second = (await db.query('select app_private.auto_approve_overdue_hrga_leave_requests() as result')).rows[0].result
  assert.deepEqual(second, { approved: 0, skipped: 0 })
  assert.equal((await db.query("select leave_used from dir_user_profiles where id='staff'")).rows[0].leave_used, 3)
})

test('leave is approved on its first day before its end date', async () => {
  const before = (await db.query("select leave_used from dir_user_profiles where id='staff'")).rows[0].leave_used
  await db.exec(`insert into hrga_leave_requests values
    ('00000000-0000-0000-0000-000000000016','00000000-0000-0000-0000-000000000001',null,
     (now() at time zone 'Asia/Jakarta')::date,
     (now() at time zone 'Asia/Jakarta')::date + 2,'SUBMITTED',null,null);`)
  const expectedDays = (await db.query(`select count(*)::int as days from generate_series(
    ((now() at time zone 'Asia/Jakarta')::date)::timestamp,
    ((now() at time zone 'Asia/Jakarta')::date + 2)::timestamp,
    interval '1 day'
  ) d(day_value) where extract(isodow from d.day_value) between 1 and 5`)).rows[0].days

  const result = (await db.query('select app_private.auto_approve_overdue_hrga_leave_requests() as result')).rows[0].result
  assert.deepEqual(result, { approved: 1, skipped: 0 })
  assert.equal((await db.query("select status from hrga_leave_requests where id='00000000-0000-0000-0000-000000000016'")).rows[0].status, 'APPROVED')
  assert.equal((await db.query("select leave_used from dir_user_profiles where id='staff'")).rows[0].leave_used, before + expectedDays)
})

test('missing profile leaves the request submitted without changing balances', async () => {
  await db.exec(`insert into hrga_leave_requests values
    ('00000000-0000-0000-0000-000000000015',null,'missing@example.com','2020-12-21','2020-12-21','SUBMITTED',null,null);`)
  const result = (await db.query('select app_private.auto_approve_overdue_hrga_leave_requests() as result')).rows[0].result
  assert.deepEqual(result, { approved: 0, skipped: 1 })
  assert.equal((await db.query("select status from hrga_leave_requests where id='00000000-0000-0000-0000-000000000015'")).rows[0].status, 'SUBMITTED')
})
