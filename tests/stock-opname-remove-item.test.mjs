import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('only manual items in an editable SO location can be removed', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function public.reqc_has_permission(text) returns boolean language sql as $$ select true $$;
      create table warehouse_stock_opname_sessions(id bigint primary key, status text);
      create table warehouse_stock_opname_lines(
        id bigint primary key, session_id bigint, rack_location_id bigint,
        line_kind text, is_manual boolean not null default false, completed_at timestamptz
      );
      insert into warehouse_stock_opname_sessions values (1, 'REVIEW'), (2, 'POSTED');
      insert into warehouse_stock_opname_lines values
        (10, 1, 5, 'LOCATION', false, now()),
        (11, 1, 5, 'ITEM', false, null),
        (12, 1, 5, 'ITEM', true, null),
        (13, 2, 5, 'ITEM', true, null);
    `)
    await db.exec(await readFile(new URL('../supabase/20261217120000_stock_opname_remove_manual_item.sql', import.meta.url), 'utf8'))
    await assert.rejects(db.exec('select stock_opname_remove_item(1,5,11)'), /Only manually added/)
    await assert.rejects(db.exec('select stock_opname_remove_item(1,6,12)'), /Only manually added/)
    await assert.rejects(db.exec('select stock_opname_remove_item(2,5,13)'), /no longer editable/)
    await db.exec('select stock_opname_remove_item(1,5,12)')
    const { rows } = await db.query('select id from warehouse_stock_opname_lines order by id')
    assert.deepEqual(rows.map((row) => Number(row.id)), [10, 11, 13])
    const session = await db.query('select status from warehouse_stock_opname_sessions where id=1')
    assert.equal(session.rows[0].status, 'IN_PROGRESS')
    const location = await db.query('select completed_at from warehouse_stock_opname_lines where id=10')
    assert.equal(location.rows[0].completed_at, null)
  } finally {
    await db.close()
  }
})
