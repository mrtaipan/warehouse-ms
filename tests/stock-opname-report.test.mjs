import assert from 'node:assert/strict'
import test from 'node:test'
import { groupStockOpnameReport } from '../utils/stock-opname-report.mjs'

test('groups posted differences by SKU, size and session without losing location details', () => {
  const rows = [
    { sku_id: 'ARK01', item_name: 'Hoodie', size: 'M', session_id: 1, posted_at: '2026-12-01', variance_qty: 5, location_name: 'A' },
    { sku_id: 'ARK01', item_name: 'Hoodie', size: 'm', session_id: 1, posted_at: '2026-12-01', variance_qty: -2, location_name: 'B' },
    { sku_id: 'ARK01', item_name: 'Hoodie', size: 'M', session_id: 2, posted_at: '2026-12-02', variance_qty: -3, location_name: 'A' },
    { sku_id: 'ARK01', item_name: 'Hoodie', size: 'L', session_id: 2, posted_at: '2026-12-02', variance_qty: 2, location_name: 'C' },
    { sku_id: 'ARK02', item_name: 'Tee', size: 'M', session_id: 1, posted_at: '2026-12-01', variance_qty: 1 },
  ]
  const models = groupStockOpnameReport(rows)
  assert.equal(models.length, 2)
  assert.deepEqual([models[0].variance, models[0].added, models[0].removed], [2, 7, 5])
  const size = models[0].sizes.find((item) => item.size === 'M')
  assert.equal(size.variance, 0)
  assert.deepEqual(size.sessions.map((item) => item.id), [2, 1])
  assert.equal(size.sessions[1].rows.length, 2)
  assert.equal(size.sessions[1].variance, 3)
})
