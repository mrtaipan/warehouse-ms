import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('product-based SO counts only its SKU while location-based SO uses selected racks', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select '{"email":"counter@example.com"}'::jsonb $$;
      create function public.reqc_has_permission(text) returns boolean language sql stable as $$ select true $$;
      create table public.arkline_dir_products(sku_induk text, nama_produk text, is_active boolean);
      create table public.dir_rack_locations(id bigint primary key, group_code text, is_active boolean, location_type text,
        location_id text, location_code text, sub_location text);
      create table public.warehouse_storage(id bigint generated always as identity primary key, rack_location_id bigint,
        sku_id text, source_variant_code text, item_name text, size text, qty numeric, is_active boolean,
        brand_code text, updated_by text, updated_at timestamptz default now());
      create table public.warehouse_stock_opname_sessions(id bigint generated always as identity primary key, scope text,
        status text default 'IN_PROGRESS', notes text, created_by uuid, posted_by uuid, posted_at timestamptz);
      create table public.warehouse_stock_opname_lines(id bigint generated always as identity primary key, session_id bigint,
        rack_location_id bigint, line_kind text, sku_id text, item_name text, size text, system_qty numeric default 0,
        counted_qty numeric, completed_at timestamptz);
      create table public.warehouse_storage_movements(id bigint generated always as identity primary key,
        warehouse_storage_id bigint,stock_opname_line_id bigint,movement_type text,qty numeric,
        from_location_label text,to_location_label text,item_name text,size text,sku_id text,created_by text);
      insert into public.arkline_dir_products values ('ARK-A','Product A',true),('ARK-B','Product B',true),('ARK-C','Product C',true);
      insert into public.dir_rack_locations values
        (1,'ARKLINE',true,'PALLET','LV83','1','K1'),(2,'ARKLINE',true,'SHELVING','LV83','A1','A');
      insert into public.warehouse_storage(rack_location_id,sku_id,item_name,size,qty,is_active) values
        (1,'ARK-A','Product A','M',5,true),(1,'ARK-B','Product B','S',8,true),(1,'ARK-C','Product C','L',2,true),
        (2,'ARK-A','Product A','L',3,true);
    `)
    const sql = await readFile(new URL('../supabase/20261215045703_stock_opname_targeted_sessions.sql', import.meta.url), 'utf8')
    await db.exec(sql)
    const multiSql = await readFile(new URL('../supabase/20261215051731_stock_opname_multi_product_sessions.sql', import.meta.url), 'utf8')
    await db.exec(multiSql)
    const compatibilitySql = await readFile(new URL('../supabase/20261215053841_stock_opname_legacy_sku_compatibility.sql', import.meta.url), 'utf8')
    await db.exec(compatibilitySql)
    const product = await db.query("select public.stock_opname_create_targeted_session_multi('PRODUCT','FULL',array['ARK-A','ARK-B'],null,null) as id")
    const id = Number(product.rows[0].id)
    const lines = await db.query('select sku_id,system_qty from public.warehouse_stock_opname_lines where session_id=$1 and line_kind=$2 order by system_qty desc', [id, 'ITEM'])
    assert.deepEqual(lines.rows.map((row) => [row.sku_id, Number(row.system_qty)]), [['ARK-B', 8], ['ARK-A', 5], ['ARK-A', 3]])
    await assert.rejects(db.query("insert into public.warehouse_stock_opname_lines(session_id,rack_location_id,line_kind,sku_id,item_name,size) values($1,1,'ITEM','ARK-C','Product C','XL')", [id]), /Only selected SKUs/)
    await db.query("update public.warehouse_stock_opname_lines set counted_qty=system_qty+1 where session_id=$1 and line_kind='ITEM'", [id])
    await db.query("update public.warehouse_stock_opname_lines set completed_at=now() where session_id=$1 and line_kind='LOCATION'", [id])
    await db.query("update public.warehouse_stock_opname_sessions set status='REVIEW' where id=$1", [id])
    await db.query('select public.stock_opname_post_session($1)', [id])
    const stock = await db.query('select sku_id,sum(qty)::integer as qty from public.warehouse_storage group by sku_id order by sku_id')
    assert.deepEqual(stock.rows, [{ sku_id: 'ARK-A', qty: 10 }, { sku_id: 'ARK-B', qty: 9 }, { sku_id: 'ARK-C', qty: 2 }])
    const oldClient = await db.query("select public.stock_opname_create_targeted_session('PRODUCT','PALLET','ARK-C',null,null) as id")
    const oldMeta = await db.query('select selected_skus from public.warehouse_stock_opname_sessions where id=$1', [oldClient.rows[0].id])
    assert.deepEqual(oldMeta.rows[0].selected_skus, ['ARK-C'])
    await db.query("update public.warehouse_stock_opname_sessions set status='CANCELLED' where id=$1", [oldClient.rows[0].id])
    const location = await db.query("select public.stock_opname_create_targeted_session_multi('LOCATION','PALLET',array[]::text[],array[1]::bigint[],null) as id")
    const locations = await db.query("select rack_location_id from public.warehouse_stock_opname_lines where session_id=$1 and line_kind='LOCATION'", [location.rows[0].id])
    assert.equal(locations.rows.length, 1)
    assert.equal(Number(locations.rows[0].rack_location_id), 1)
  } finally {
    await db.close()
  }
})
