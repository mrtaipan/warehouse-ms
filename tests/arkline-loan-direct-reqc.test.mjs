import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('Arkline loan allocation records only the allocated return and prevents over-allocation', async () => {
  const db = new PGlite()
  const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${id(1)}'::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select '{"email":"qc@example.com"}'::jsonb $$;
      create function public.reqc_has_permission(text) returns boolean language sql as $$ select true $$;
      create table warehouse_loans(id uuid primary key, loan_number text, group_code text);
      create table warehouse_loan_items(id uuid primary key default gen_random_uuid(), loan_id uuid,
        request_item_id uuid, event_type text, sku_id text, item_name text, size text,
        category_id bigint, brand_code text, qty integer, destination_type text, actor_id uuid,
        actor_email text, created_at timestamptz default now());
      create table reqc_queue(id uuid primary key default gen_random_uuid(), sku_id text,
        source_variant_code text, item_name text, size text, category_id bigint, brand_code text,
        group_code text, qty integer, status text, notes text, created_by text,
        source_loan_receive_id uuid, created_at timestamptz default now());
      create table test_tasks(id bigint generated always as identity, queue_id uuid, qty integer);
      create function create_reqc_qc_task(uuid,text,integer) returns bigint language sql as $$
        insert into public.test_tasks(queue_id,qty) values ($1,$3) returning id $$;
      create function warehouse_loan_refresh_status(uuid) returns void language sql as $$ select $$;
      insert into warehouse_loans values ('${id(2)}','AL1','ARKLINE'), ('${id(3)}','OTHER','MOB');
      insert into warehouse_loan_items(id,loan_id,request_item_id,event_type,sku_id,item_name,size,qty) values
        ('${id(4)}','${id(2)}',null,'REQUEST','SKU','Shirt','M',10),
        ('${id(5)}','${id(2)}','${id(4)}','ISSUE','SKU','Shirt','M',10),
        ('${id(6)}','${id(3)}',null,'REQUEST','OTHER','Other','S',5),
        ('${id(7)}','${id(3)}','${id(6)}','ISSUE','OTHER','Other','S',5),
        ('${id(8)}','${id(2)}',null,'REQUEST','SKU2','Jacket','L',3),
        ('${id(9)}','${id(2)}','${id(8)}','ISSUE','SKU2','Jacket','L',3);
    `)
    const migration = await readFile(new URL('../supabase/migrations/20261229093708_arkline_loan_direct_reqc_allocation.sql', import.meta.url), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    const loans = await db.query('select * from list_arkline_reqc_loan_sources()')
    assert.equal(loans.rows.length, 1)
    assert.equal(loans.rows[0].loan_number, 'AL1')
    const allocate = (request, qty) => db.query('select allocate_arkline_loan_reqc($1, $2, $3)', [id(request), 'qc@example.com', qty])
    await allocate(4, 4)
    const remaining = await db.query('select * from list_arkline_loan_outstanding_items($1)', [id(2)])
    assert.equal(Number(remaining.rows.find((row) => row.request_item_id === id(4)).available_qty), 6)
    await assert.rejects(() => allocate(4, 7), /exceeds outstanding/)
    await assert.rejects(() => allocate(6, 1), /Arkline loan/)
    const plan = (secondQty) => db.query('select save_arkline_loan_reqc_plan($1::jsonb)', [JSON.stringify([
      { request_item_id: id(4), inspector: 'qc@example.com', qty: 6 },
      { request_item_id: id(8), inspector: 'qc@example.com', qty: secondQty },
    ])])
    await assert.rejects(() => plan(4), /exceeds outstanding/)
    assert.equal((await db.query("select sum(qty)::integer qty from warehouse_loan_items where event_type='RECEIVE'")).rows[0].qty, 4)
    await plan(3)
    assert.equal((await db.query('select sum(qty)::integer qty from test_tasks')).rows[0].qty, 13)
    assert.equal((await db.query("select sum(qty)::integer qty from warehouse_loan_items where event_type='RECEIVE'")).rows[0].qty, 13)
  } finally {
    await db.close()
  }
})
