import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const migration = readFileSync(new URL('../supabase/20270101000000_stock_opname_outbound_guard.sql', import.meta.url), 'utf8')

test('blocks outbound during SO but allows authorized posting and unrelated stock', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role authenticated; create role anon;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '11111111-1111-4111-8111-111111111111'::uuid $$;
      create function public.reqc_has_permission(text) returns boolean language sql as $$ select true $$;
      create table public.warehouse_storage(id bigint primary key, rack_location_id bigint, sku_id text,
        source_variant_code text, item_name text, size text, qty numeric, is_active boolean);
      create table public.warehouse_stock_opname_sessions(id bigint primary key, status text, selection_mode text, selected_skus text[]);
      create table public.warehouse_stock_opname_lines(session_id bigint, rack_location_id bigint, line_kind text);
      create function public.stock_opname_post_session(bigint) returns void language plpgsql as $$ begin
        update public.warehouse_storage set qty=qty-2 where id=1;
        update public.warehouse_stock_opname_sessions set status='POSTED' where id=$1;
      end $$;
      insert into public.warehouse_storage values (1,10,'ARK1',null,'A','M',10,true),(2,10,'ARK2',null,'B','M',5,true);
      insert into public.warehouse_stock_opname_sessions values (1,'REVIEW','PRODUCT',array['ARK1']);
      insert into public.warehouse_stock_opname_lines values (1,10,'LOCATION');
    `)
    await db.exec(migration)
    await assert.rejects(db.exec('update public.warehouse_storage set qty=9 where id=1'), /active Stock Opname SO-ARK-00001/i)
    await assert.rejects(db.exec('delete from public.warehouse_storage where id=1'), /active Stock Opname/i)
    await db.exec('update public.warehouse_storage set qty=4 where id=2')
    await db.exec('select public.stock_opname_post_session(1)')
    await db.exec('update public.warehouse_storage set qty=7 where id=1')
    assert.equal(Number((await db.query('select qty from public.warehouse_storage where id=1')).rows[0].qty), 7)
  } finally {
    await db.close()
  }
})
