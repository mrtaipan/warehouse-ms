import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'

async function createDatabase() {
  const db = new PGlite()
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select '00000000-0000-0000-0000-000000000001'::uuid
    $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select '{"email":"picker@example.com"}'::jsonb
    $$;
    create function warehouse_loan_can_manage() returns boolean language sql stable as $$ select true $$;
    create function warehouse_sizes_match(p_stock text, p_requested text, p_variation text) returns boolean
      language sql stable as $$ select upper(btrim(coalesce(p_stock, ''))) = upper(btrim(coalesce(p_requested, ''))) $$;
    create table dir_user_profiles (authenticated_id uuid, role text);
    insert into dir_user_profiles values (auth.uid(), 'qc_inspector');

    create table warehouse_loans (
      id uuid primary key,
      group_code text not null,
      status text not null default 'REQUESTED',
      updated_at timestamptz not null default now()
    );
    create table warehouse_loan_items (
      id uuid primary key default gen_random_uuid(),
      loan_id uuid not null references warehouse_loans(id),
      request_item_id uuid null references warehouse_loan_items(id),
      event_type text not null,
      sku_id text,
      item_name text,
      size text,
      category_id bigint,
      brand_code text,
      qty integer not null,
      source_type text,
      source_label text,
      actor_id uuid not null,
      actor_email text not null,
      created_at timestamptz not null default now(),
      constraint warehouse_loan_items_source_type_check
        check (source_type in ('STORAGE', 'PL_QUEUE', 'OTHER'))
    );
    create function warehouse_loan_refresh_status(p_loan_id uuid) returns void
      language sql as $$ update public.warehouse_loans set status = 'IN_LOAN', updated_at = now() where id = p_loan_id $$;

    create table arkline_qc_rejection_storage_batches (
      id uuid primary key,
      storage_number text not null,
      sku_induk text not null,
      status text not null
    );
    create table arkline_qc_rejection_storage_lines (
      id uuid primary key,
      storage_batch_id uuid not null references arkline_qc_rejection_storage_batches(id),
      size text not null,
      qty integer not null
    );
    create table warehouse_reject_storage_outbounds (
      id uuid primary key default gen_random_uuid(),
      arkline_line_id uuid references arkline_qc_rejection_storage_lines(id),
      qty integer not null,
      reason text not null,
      destination text,
      released_by text not null,
      released_at timestamptz not null default now()
    );

    insert into warehouse_loans(id, group_code) values
      ('10000000-0000-0000-0000-000000000001', 'ARKLINE');
    insert into warehouse_loan_items(id, loan_id, event_type, sku_id, item_name, size, qty, actor_id, actor_email) values
      ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
       'REQUEST', 'ARK-01 ABC', 'Hoodie', 'M', 6, auth.uid(), 'borrower@example.com');

    insert into arkline_qc_rejection_storage_batches(id, storage_number, sku_induk, status) values
      ('30000000-0000-0000-0000-000000000047', 'Koli 47', 'ARK01ABC', 'STORED'),
      ('30000000-0000-0000-0000-000000000048', 'R-048', 'ARK01ABC', 'STORED'),
      ('30000000-0000-0000-0000-000000000052', 'Koli 52', 'ARK01ABC', 'STORED'),
      ('30000000-0000-0000-0000-000000000099', 'Koli 99', 'OTHER-SKU', 'STORED'),
      ('30000000-0000-0000-0000-000000000060', 'Koli 60', 'ARK01ABC', 'RELEASED');
    insert into arkline_qc_rejection_storage_lines(id, storage_batch_id, size, qty) values
      ('40000000-0000-0000-0000-000000000471', '30000000-0000-0000-0000-000000000047', 'M', 2),
      ('40000000-0000-0000-0000-000000000481', '30000000-0000-0000-0000-000000000048', 'M', 2),
      ('40000000-0000-0000-0000-000000000482', '30000000-0000-0000-0000-000000000048', 'M', 2),
      ('40000000-0000-0000-0000-000000000521', '30000000-0000-0000-0000-000000000052', 'M', 5),
      ('40000000-0000-0000-0000-000000000522', '30000000-0000-0000-0000-000000000052', 'L', 8),
      ('40000000-0000-0000-0000-000000000991', '30000000-0000-0000-0000-000000000099', 'M', 9),
      ('40000000-0000-0000-0000-000000000601', '30000000-0000-0000-0000-000000000060', 'M', 9);
    insert into warehouse_reject_storage_outbounds(arkline_line_id, qty, reason, released_by) values
      ('40000000-0000-0000-0000-000000000481', 2, 'Earlier release', 'qc@example.com'),
      ('40000000-0000-0000-0000-000000000482', 1, 'Earlier release', 'qc@example.com');

    grant usage on schema auth to authenticated;
    grant execute on function auth.uid(), auth.jwt() to authenticated;
    grant select on warehouse_loans, warehouse_loan_items,
      arkline_qc_rejection_storage_batches, arkline_qc_rejection_storage_lines,
      warehouse_reject_storage_outbounds to authenticated;
    grant update on dir_user_profiles to authenticated;
  `)
  const migration = await readFile(new URL('../supabase/20261216113000_warehouse_loan_reject_koli_sources.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  await db.exec('set role authenticated')
  return db
}

test('reject recommendations prefer koli 48, then the largest matching available koli', async () => {
  const db = await createDatabase()
  try {
    const result = await db.query(
      `select koli_number, source_ids, available_qty::integer
       from list_warehouse_loan_reject_sources('20000000-0000-0000-0000-000000000001')`
    )
    assert.deepEqual(result.rows.map((row) => [row.koli_number, row.available_qty]), [
      ['R-048', 1],
      ['Koli 52', 5],
      ['Koli 47', 2],
    ])
    assert.deepEqual(result.rows[0].source_ids, [
      '40000000-0000-0000-0000-000000000482',
    ])
  } finally {
    await db.close()
  }
})

test('issuing from a selectable reject koli records both the loan issue and reject outbound', async () => {
  const db = await createDatabase()
  try {
    const sourceIds = [
      '40000000-0000-0000-0000-000000000521',
    ]
    await db.query(
      `select issue_warehouse_loan_item_reject($1, $2::uuid[], $3)`,
      ['20000000-0000-0000-0000-000000000001', sourceIds, 3]
    )

    const issue = await db.query(`
      select qty, source_type, source_arkline_reject_line_id, source_label
      from warehouse_loan_items
      where event_type = 'ISSUE'
    `)
    assert.deepEqual(issue.rows[0], {
      qty: 3,
      source_type: 'REJECT_KOLI',
      source_arkline_reject_line_id: sourceIds[0],
      source_label: 'Reject Storage / Koli 52',
    })

    const outbound = await db.query(`
      select qty, reason, destination, released_by
      from warehouse_reject_storage_outbounds
      where reason = 'Product loan issue'
    `)
    assert.deepEqual(outbound.rows[0], {
      qty: 3,
      reason: 'Product loan issue',
      destination: 'Product Loan 10000000',
      released_by: 'picker@example.com',
    })
    assert.equal((await db.query(`select status from warehouse_loans`)).rows[0].status, 'IN_LOAN')
  } finally {
    await db.close()
  }
})

test('reject issue rejects insufficient, mismatched, and mixed-koli source selections atomically', async () => {
  const db = await createDatabase()
  try {
    const requestId = '20000000-0000-0000-0000-000000000001'
    await assert.rejects(
      db.query(`select issue_warehouse_loan_item_reject($1, $2::uuid[], 2)`, [requestId, ['40000000-0000-0000-0000-000000000482']]),
      /Only 1 unit/
    )
    await assert.rejects(
      db.query(`select issue_warehouse_loan_item_reject($1, $2::uuid[], 1)`, [requestId, ['40000000-0000-0000-0000-000000000522']]),
      /product or size differs/
    )
    await assert.rejects(
      db.query(`select issue_warehouse_loan_item_reject($1, $2::uuid[], 1)`, [requestId, [
        '40000000-0000-0000-0000-000000000471',
        '40000000-0000-0000-0000-000000000521',
      ]]),
      /one reject koli/
    )
    assert.equal((await db.query(`select count(*)::integer as count from warehouse_loan_items where event_type = 'ISSUE'`)).rows[0].count, 0)
    assert.equal((await db.query(`select count(*)::integer as count from warehouse_reject_storage_outbounds where reason = 'Product loan issue'`)).rows[0].count, 0)
  } finally {
    await db.close()
  }
})

test('reject issue is restricted to QC Inspector with the requested authorization message', async () => {
  const db = await createDatabase()
  try {
    await db.query(`update public.dir_user_profiles set role = 'storage_coordinator'`)
    await assert.rejects(
      db.query(`select issue_warehouse_loan_item_reject($1, $2::uuid[], 1)`, [
        '20000000-0000-0000-0000-000000000001',
        ['40000000-0000-0000-0000-000000000521'],
      ]),
      /Authorized Issue only by QC Inspector/
    )
    assert.equal((await db.query(`select count(*)::integer as count from warehouse_loan_items where event_type = 'ISSUE'`)).rows[0].count, 0)
  } finally {
    await db.close()
  }
})
