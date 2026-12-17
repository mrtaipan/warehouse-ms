import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('manual draft changes map to saved lines and roll back on failure', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as
        $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function reqc_has_permission(text) returns boolean language sql as $$ select true $$;
      create table warehouse_stock_opname_sessions(id bigint primary key, status text);
      create table lines(id bigint generated always as identity primary key, sku text, qty numeric);
      insert into warehouse_stock_opname_sessions values (1, 'IN_PROGRESS');
      create function stock_opname_add_item(bigint,bigint,text,text) returns bigint language plpgsql as $$
        declare v_id bigint;
        begin
          insert into public.lines(sku) values ($3) returning id into v_id;
          return v_id;
        end $$;
      create function stock_opname_remove_item(bigint,bigint,bigint) returns void language sql as
        $$ delete from public.lines where id = $3 $$;
      create function stock_opname_save_location(bigint,bigint,jsonb,boolean) returns void language plpgsql as $$
        declare v jsonb;
        begin
          for v in select value from jsonb_array_elements($3) loop
            if (v->>'counted_qty')::numeric < 0 then raise exception 'Invalid count'; end if;
            update public.lines set qty=(v->>'counted_qty')::numeric where id=(v->>'id')::bigint;
          end loop;
        end $$;
    `)
    await db.exec(await readFile(new URL('../supabase/20261217123000_stock_opname_save_manual_drafts.sql', import.meta.url), 'utf8'))
    await db.exec(`select stock_opname_save_location_with_manual(1,5,
      '[{"id":"manual-1","counted_qty":4}]',false,
      '[{"client_id":"manual-1","sku":"ARK1","size":"M"}]','[]')`)
    const saved = await db.query('select sku,qty from lines')
    assert.equal(saved.rows[0].sku, 'ARK1')
    assert.equal(Number(saved.rows[0].qty), 4)
    await assert.rejects(db.exec(`select stock_opname_save_location_with_manual(1,5,
      '[{"id":"manual-2","counted_qty":-1}]',false,
      '[{"client_id":"manual-2","sku":"ARK2","size":"L"}]','[]')`), /Invalid count/)
    const remaining = await db.query('select sku from lines order by id')
    assert.deepEqual(remaining.rows.map((row) => row.sku), ['ARK1'])
  } finally {
    await db.close()
  }
})
