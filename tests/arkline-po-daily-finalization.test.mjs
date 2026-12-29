import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('PO QC finalizes completed daily tasks without locking future allocations', async () => {
  const db = new PGlite()
  const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${id(1)}'::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select '{"email":"qc@example.com"}'::jsonb $$;
      create function public.reqc_has_permission(text) returns boolean language sql as $$ select true $$;
      create table arkline_po_items(id uuid primary key, po_id text, sku_induk text, nama_produk text);
      create table arkline_po_item_receipts(id uuid primary key, arkline_po_item_id uuid,
        receipt_group_id uuid, receipt_type text, storage_queue_eligible boolean,
        receive_date date, size text, storage_qty_stored integer default 0);
      create table arkline_qc(id uuid primary key, arkline_po_item_id uuid, source_receipt_group_id uuid,
        po_id text, sku_induk text, model_name text, finished_at timestamptz, qc_type text,
        status text, source_type text, source_size text, allocated_qty integer,
        qty_a integer, qty_b integer, qty_c integer, qc_cycle_id uuid);
      create table arkline_qc_reject_details(id uuid primary key, arkline_qc_id uuid, grade text, size text, qty integer);
      create table arkline_qc_reject_adjustments(id uuid primary key, qc_cycle_id uuid,
        adjustment_type text, qty integer, from_grade text, to_grade text, affected_grade text, created_at timestamptz);
      create table arkline_reqc_grade_a_finalizations(id uuid primary key default gen_random_uuid(),
        receipt_group_id uuid not null unique, arkline_po_item_id uuid, po_id text, sku_induk text,
        model_name text, received_qty integer, grade_a_qty integer, grade_b_qty integer,
        grade_c_qty integer, finalized_by text, workflow_type text);
      create table arkline_reqc_grade_a_finalization_groups(receipt_group_id uuid primary key);
      create table arkline_reqc_grade_a_queue(id uuid primary key default gen_random_uuid(),
        finalization_id uuid, size text, qty integer, unique(finalization_id, size));
      insert into arkline_po_items values ('${id(10)}','PO-1','SKU-1','Hoodie');
      insert into arkline_po_item_receipts values ('${id(11)}','${id(10)}','${id(12)}',
        'INITIAL',true,'2026-12-01','M',0);
      insert into arkline_qc values
        ('${id(20)}','${id(10)}','${id(12)}','PO-1','SKU-1','Hoodie','2026-12-03 10:00+07',
        'INITIAL','done','PO_RECEIPT_QUEUE','M',25,15,10,0,'${id(30)}'),
        ('${id(21)}','${id(10)}','${id(12)}','PO-1','SKU-1','Hoodie','2026-12-04 10:00+07',
        'INITIAL','done','PO_RECEIPT_QUEUE','M',15,5,0,10,'${id(31)}');
      insert into arkline_qc_reject_details values
        ('${id(40)}','${id(20)}','B','M',10), ('${id(41)}','${id(21)}','C','M',10);
    `)
    const migration = await readFile(new URL('../supabase/migrations/20261228060548_arkline_po_daily_grade_a_finalization.sql', import.meta.url), 'utf8')
    await db.exec(migration)
    const aggregateMigration = await readFile(new URL('../supabase/migrations/20270117090000_arkline_po_daily_grade_a_aggregate_validation.sql', import.meta.url), 'utf8')
    await db.exec(aggregateMigration)
    const sizesMigration = await readFile(new URL('../supabase/migrations/20270117090100_arkline_po_daily_finalized_sizes.sql', import.meta.url), 'utf8')
    await db.exec(sizesMigration)
    const list = async () => (await db.query('select list_arkline_po_daily_grade_a($1) as data', [id(10)])).rows[0].data
    const finalize = (task, qty) => db.query('select finalize_arkline_po_daily_grade_a($1::uuid[], $2::jsonb)', [
      [id(task)], JSON.stringify([{ size: 'M', qty }]),
    ])
    assert.deepEqual((await list()).map((d) => d.qc_date), ['2026-12-03', '2026-12-04'])
    await finalize(20, 15)
    await assert.rejects(() => finalize(20, 15), /unfinalized/)
    await assert.rejects(() => db.query('update arkline_qc set qty_a = 16 where id = $1', [id(20)]), /finalized/)
    await assert.rejects(() => db.query('delete from arkline_qc_reject_details where id = $1', [id(40)]), /finalized/)
    await assert.rejects(() => db.query('update arkline_po_item_receipts set size = $1 where id = $2', ['L', id(11)]), /finalized/)
    await db.query('update arkline_po_item_receipts set storage_qty_stored = 60 where id = $1', [id(11)])
    await finalize(21, 5)
    assert.deepEqual((await list())[0].finalized_sizes, [{ size: 'M', qty: 15 }])
    assert.equal((await db.query('select sum(qty)::integer as qty from arkline_reqc_grade_a_queue')).rows[0].qty, 20)
    assert.deepEqual((await list()).map((d) => [d.task_ids.length, d.finalized_qty]), [[0, 25], [0, 15]])
    await db.query(`insert into arkline_qc values ($1,$2,$3,'PO-1','SKU-1','Hoodie',
      '2026-12-05 10:00+07','INITIAL','done','PO_RECEIPT_QUEUE','M',10,10,0,0,$4)`, [id(22), id(10), id(12), id(32)])
    await finalize(22, 10)
    assert.equal((await db.query('select sum(qty)::integer as qty from arkline_reqc_grade_a_queue')).rows[0].qty, 30)
    await db.exec(`
      insert into arkline_po_item_receipts values
        ('${id(51)}','${id(10)}','${id(50)}','INITIAL',true,'2026-12-06','L',0),
        ('${id(52)}','${id(10)}','${id(50)}','INITIAL',true,'2026-12-06','S',0);
      insert into arkline_qc values
        ('${id(53)}','${id(10)}','${id(50)}','PO-1','SKU-1','Hoodie','2026-12-07 10:00+07',
          'INITIAL','done','PO_RECEIPT_QUEUE','L',10,7,0,3,'${id(55)}'),
        ('${id(54)}','${id(10)}','${id(50)}','PO-1','SKU-1','Hoodie','2026-12-07 11:00+07',
          'INITIAL','done','PO_RECEIPT_QUEUE','S',10,8,0,2,'${id(56)}');
      insert into arkline_qc_reject_details values
        ('${id(57)}','${id(53)}','C','S',2), ('${id(58)}','${id(53)}','C','L',1),
        ('${id(59)}','${id(54)}','C','L',2);
    `)
    const preview = (await db.query('select preview_arkline_po_daily_grade_a($1::uuid[]) as data', [[id(53), id(54)]])).rows[0].data
    assert.equal(preview.ready, true)
    assert.deepEqual(preview.sizes.map((s) => [s.size, s.qty_a]), [['L', 7], ['S', 8]])
    await db.query('select finalize_arkline_po_daily_grade_a($1::uuid[], $2::jsonb)', [
      [id(53), id(54)], JSON.stringify([{ size: 'L', qty: 7 }, { size: 'S', qty: 8 }]),
    ])
  } finally {
    await db.close()
  }
})
