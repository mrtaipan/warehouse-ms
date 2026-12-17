import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('stock opname summaries qualify session columns and return active sessions first', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function public.reqc_has_permission(text) returns boolean language sql stable as $$ select true $$;
      create table public.warehouse_stock_opname_sessions (
        id bigint primary key, scope text, status text, notes text,
        created_at timestamptz, posted_at timestamptz, created_by uuid
      );
      create table public.warehouse_stock_opname_lines (
        id bigint primary key, session_id bigint, line_kind text,
        completed_at timestamptz, counted_qty numeric, system_qty numeric
      );
      insert into public.warehouse_stock_opname_sessions values
        (1, 'FULL', 'IN_PROGRESS', null, '2026-12-01', null, null),
        (2, 'PALLET', 'POSTED', null, '2026-12-02', '2026-12-02', null);
      insert into public.warehouse_stock_opname_lines values
        (10, 1, 'LOCATION', null, null, null),
        (11, 1, 'ITEM', null, 7, 5);
    `)
    const sql = await readFile(new URL('../supabase/20261215043446_stock_opname_summary_status_alias.sql', import.meta.url), 'utf8')
    await db.exec(sql)
    const result = await db.query('select id, status, location_count, added_qty from public.stock_opname_summaries(10)')
    assert.deepEqual(result.rows.map((row) => ({
      id: Number(row.id), status: row.status, location_count: Number(row.location_count), added_qty: Number(row.added_qty),
    })), [
      { id: 1, status: 'IN_PROGRESS', location_count: 1, added_qty: 2 },
      { id: 2, status: 'POSTED', location_count: 0, added_qty: 0 },
    ])
  } finally {
    await db.close()
  }
})
