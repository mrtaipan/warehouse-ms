import assert from 'node:assert/strict'
import test from 'node:test'
import { groupRejectStorageHistory } from '../utils/reject-storage-history.mjs'
import { compareRejectSizes } from '../utils/reject-storage-selection.mjs'

test('sizes follow apparel order and unknown sizes remain available', () => {
  assert.deepEqual(['XXL', 'M', 'XS', 'XL', 'S', 'L', '10'].sort(compareRejectSizes), ['XS', 'S', 'M', 'L', 'XL', 'XXL', '10'])
})

test('history groups releases by product and size across koli, including fully released items', () => {
  const items = [
    { id: '1', sku: 'A', name: 'Shirt', size: 'M', koli: '62', available: 0 },
    { id: '2', sku: 'A', name: 'Shirt', size: 'M', koli: '63', available: 0 },
    { id: '3', sku: 'A', name: 'Shirt', size: 'XS', koli: '62' },
  ]
  const rows = [{ id: 'a', arkline_line_id: '1', qty: 2 }, { id: 'b', arkline_line_id: '2', qty: 3 }, { id: 'c', arkline_line_id: '3', qty: 1 }]
  const groups = groupRejectStorageHistory(rows, items, 'ARKLINE')
  assert.equal(groups.length, 1)
  assert.equal(groups[0].qty, 6)
  assert.deepEqual(groups[0].sizes.map((size) => [size.size, size.qty]), [['XS', 1], ['M', 5]])
  assert.deepEqual(groups[0].sizes[1].entries.map((entry) => entry.koli), ['62', '63'])
  assert.equal(groupRejectStorageHistory(rows, items, 'ARKLINE', { search: '63', size: 'M' })[0].qty, 3)
})
