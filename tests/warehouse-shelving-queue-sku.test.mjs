import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('Shelving Queue migration guards conflicting identities before removing the legacy column', async () => {
  const sql = await read('supabase/20261217150000_warehouse_shelving_queue_sku_only.sql')
  assert.match(sql, /btrim\(sku_id\) <> btrim\(source_variant_code\)/)
  assert.match(sql, /set sku_id = nullif\(btrim\(source_variant_code\), ''\)/)
  assert.match(sql, /alter table public\.warehouse_shelving_queue drop column source_variant_code/i)
  assert.doesNotMatch(sql, /drop column source_variant_code cascade/i)
})

test('Shelving Queue inserts use sku_id without the removed column', async () => {
  const files = [
    'supabase/20261217150000_warehouse_shelving_queue_sku_only.sql',
    'supabase/arkline_delivery_reject_review.sql',
    'supabase/delivery_reject_reason_and_mob_approval.sql',
    'supabase/delivery_return_completion.sql',
    'supabase/delivery_return_shelving_choice.sql',
    'supabase/regular_reqc_workflow.sql',
    'supabase/restock_arkline_auto_shelving.sql',
    'supabase/warehouse_loan_direct_receive.sql',
    'supabase/warehouse_loans.sql',
  ]
  for (const file of files) {
    const sql = await read(file)
    const inserts = [...sql.matchAll(/insert into public\.warehouse_shelving_queue\s*\(([^)]*)\)/gi)]
    assert.ok(inserts.length > 0, file)
    for (const [, columns] of inserts) {
      assert.match(columns, /\bsku_id\b/i, file)
      assert.doesNotMatch(columns, /\bsource_variant_code\b/i, file)
    }
  }
})
