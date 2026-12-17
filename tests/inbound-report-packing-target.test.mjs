import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPackingTargetDate } from '../utils/inbound-report-packing-target.mjs'

test('packing target date is read for the GRN from the packing division', async () => {
  const filters = []
  const client = {
    from(table) {
      assert.equal(table, 'operations_calendar_targets')
      return {
        select(columns) { assert.equal(columns, 'target_date'); return this },
        eq(field, value) { filters.push([field, value]); return this },
        order(field, options) { assert.equal(field, 'created_at'); assert.equal(options.ascending, false); return this },
        limit(count) { assert.equal(count, 1); return Promise.resolve({ data: [{ target_date: '2026-12-20' }], error: null }) },
      }
    },
  }

  assert.equal(await loadPackingTargetDate(client, ' #035-XI2026 '), '2026-12-20')
  assert.deepEqual(filters, [['division_key', 'packing'], ['grn_number', '#035-XI2026']])
})

test('missing GRN has no packing target date', async () => {
  assert.equal(await loadPackingTargetDate({}, ''), null)
})
