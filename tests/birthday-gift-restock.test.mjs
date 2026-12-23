import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const actor = '00000000-0000-0000-0000-000000000001'

await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.actor', true), '')::uuid $$;
  create function auth.jwt() returns jsonb language sql as $$ select '{"email":"picker@example.com"}'::jsonb $$;
  create function public.hrga_is_approver() returns boolean language sql as $$ select auth.uid() is not null $$;
  create function public.warehouse_size_aliases(p_size text) returns text[] language sql as $$ select array[upper(trim(p_size))] $$;
  create function public.submit_signed_hrga_request(text,text,date,date,text,date,text,text) returns jsonb language sql as $$ select '{}'::jsonb $$;
  create table public.dir_user_profiles (authenticated_id uuid, role text);
  create table public.dir_user_roles (role text, permission_code text);
  insert into public.dir_user_profiles values ('${actor}', 'admin');
  create table public.hrga_birthday_gift (
    id bigint primary key, employee_name_snapshot text, item_name text, size text,
    status text not null, approved_at timestamptz, approved_by text
  );
  create table public.restock_request (
    id uuid primary key default gen_random_uuid(), requester_user_id uuid,
    requester_name text not null, item_name text not null, size text,
    qty integer not null, take_from text not null, search_term text not null,
    source_type text not null, note text, request_status text not null default 'open',
    storage_id text, source_sku_id text, fulfilled_qty integer,
    completed_at timestamptz, completed_by text
  );
  create table public.dir_rack_locations (
    id bigint primary key, group_code text, is_picking_shelf boolean,
    location_type text, location_id text, location_code text, sub_location text
  );
  create table public.warehouse_storage (
    id bigint primary key, rack_location_id bigint, item_name text, sku_id text,
    source_variant_code text, size text, qty numeric, updated_by text, updated_at timestamptz
  );
  create table public.warehouse_storage_movements (
    warehouse_storage_id bigint, movement_type text, qty integer,
    from_location_label text, to_location_label text, item_name text,
    size text, sku_id text, created_by text
  );
  set test.actor = '${actor}';
`)

const migration = await readFile(new URL('../supabase/20261218090000_hrga_birthday_gift_restock.sql', import.meta.url), 'utf8')
await db.exec(migration)

test('approving creates one Birthday Gift task without changing stock', async () => {
  await db.exec(`
    insert into hrga_birthday_gift (id,employee_name_snapshot,item_name,size,status)
    values (1,'Gift Recipient','ABC123 Gift Shirt','M','SUBMITTED');
    insert into dir_rack_locations values (1,'MOB',false,'PALLET','A1','A1','');
    insert into warehouse_storage (id,rack_location_id,item_name,sku_id,size,qty)
    values (1,1,'ABC123 Gift Shirt','ABC123','M',3);
  `)
  await assert.rejects(db.query("update hrga_birthday_gift set status='APPROVED' where id=1"), /HRGA approval action/)
  const approved = await db.query("select public.hrga_decide_birthday_gift(1,'APPROVED','MOB') as task_id")
  assert.ok(approved.rows[0].task_id)
  const task = await db.query('select requester_name,qty,note,source_type,request_status from restock_request where birthday_gift_request_id=1')
  assert.deepEqual(task.rows[0], { requester_name: 'Warehouse Leader', qty: 1, note: 'Birthday Gift untuk Gift Recipient', source_type: 'MOB', request_status: 'open' })
  assert.equal(Number((await db.query('select qty from warehouse_storage where id=1')).rows[0].qty), 3)
  await assert.rejects(db.query("select public.hrga_decide_birthday_gift(1,'APPROVED','MOB')"), /no longer submitted/)
  assert.equal((await db.query('select count(*)::int as count from restock_request where birthday_gift_request_id=1')).rows[0].count, 1)
})

test('completion requires a matching stocked location and deducts exactly one', async () => {
  const taskId = (await db.query('select id from restock_request where birthday_gift_request_id=1')).rows[0].id
  await assert.rejects(db.query(`update restock_request set request_status='completed',fulfilled_qty=1,storage_id='1' where id='${taskId}'`), /stock pick action/)
  await assert.rejects(db.query(`delete from restock_request where id='${taskId}'`), /cannot be deleted/)
  await assert.rejects(db.query(`select public.complete_birthday_gift_restock('${taskId}',999)`), /no longer available/)
  assert.equal(Number((await db.query('select qty from warehouse_storage where id=1')).rows[0].qty), 3)
  await db.query(`select public.complete_birthday_gift_restock('${taskId}',1)`)
  assert.equal(Number((await db.query('select qty from warehouse_storage where id=1')).rows[0].qty), 2)
  const task = (await db.query(`select request_status,fulfilled_qty,storage_id from restock_request where id='${taskId}'`)).rows[0]
  assert.deepEqual(task, { request_status: 'completed', fulfilled_qty: 1, storage_id: '1' })
  const movement = (await db.query("select movement_type,qty,to_location_label from warehouse_storage_movements")).rows[0]
  assert.deepEqual(movement, { movement_type: 'RESTOCK_OUT', qty: 1, to_location_label: 'Warehouse Leader / Birthday Gift untuk Gift Recipient' })
  await assert.rejects(db.query(`select public.complete_birthday_gift_restock('${taskId}',1)`), /not found/)
  assert.equal(Number((await db.query('select qty from warehouse_storage where id=1')).rows[0].qty), 2)
})

test('rejected gifts do not create stock tasks', async () => {
  await db.exec("insert into hrga_birthday_gift (id,employee_name_snapshot,item_name,size,status) values (2,'Another Person','Gift','L','SUBMITTED')")
  await db.query("select public.hrga_decide_birthday_gift(2,'REJECTED',null)")
  assert.equal((await db.query('select count(*)::int as count from restock_request where birthday_gift_request_id=2')).rows[0].count, 0)
})
