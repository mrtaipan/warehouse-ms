import test from 'node:test'
import assert from 'node:assert/strict'
import { availableLoanStorageRows } from '../utils/loan-source-availability.mjs'

test('loan recommendation excludes an aggregate-zero shelf', () => {
  const rows = [
    { id: 1, rack_location_id: 9, sku_id: 'ARK01HDO043', size: 'S', qty: 1 },
    { id: 2, rack_location_id: 9, sku_id: 'ARK01HDO043', size: 'S', qty: -1 },
  ]
  assert.deepEqual(availableLoanStorageRows(rows), [])
})

test('loan recommendation caps positive source rows to the net balance', () => {
  const rows = [
    { id: 1, rack_location_id: 9, sku_id: 'ARK01HDO043', size: 'M', qty: 3 },
    { id: 2, rack_location_id: 9, sku_id: 'ARK01HDO043', size: 'M', qty: -2 },
    { id: 3, rack_location_id: 10, sku_id: 'ARK01HDO043', size: 'M', qty: 4 },
  ]
  assert.deepEqual(availableLoanStorageRows(rows).map(({ id, availableQty }) => ({ id, availableQty })), [
    { id: 1, availableQty: 1 },
    { id: 3, availableQty: 4 },
  ])
})
