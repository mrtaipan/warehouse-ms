import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInventoryDifference, sortInventorySizes } from '../lib/shopee/inventory-difference.mjs'

test('compares WMS minus Shopee per SKU and size, including zero', () => {
  const result = buildInventoryDifference([
    { sku_id: 'ABC', size: 'S', qty: 10 },
    { sku_id: 'abc', size: 'M', qty: 15 }
  ], [
    { itemId: '1', modelId: '1', itemSku: 'ABC', size: 's', available: 11 },
    { itemId: '1', modelId: '2', itemSku: 'ABC', size: 'M', available: 10 },
    { itemId: '1', modelId: '2', itemSku: 'ABC', size: 'M', available: 10 }
  ])
  assert.deepEqual(result[0].sizes.get('S'), { wms: 10, shopee: 11, difference: -1 })
  assert.deepEqual(result[0].sizes.get('M'), { wms: 15, shopee: 10, difference: 5 })
})

test('missing Shopee data is not treated as zero', () => {
  const result = buildInventoryDifference([{ sku_id: 'ABC', size: 'S', qty: 4 }], [])
  assert.equal(result[0].sizes.get('S').difference, null)
  assert.deepEqual(sortInventorySizes(['L', 'XS', 'M', 'S']), ['XS', 'S', 'M', 'L'])
})
