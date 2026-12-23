import assert from 'node:assert/strict'
import test from 'node:test'
import { buildProductPareto } from '../lib/shopee/pareto-utils.mjs'

test('Pareto ranks every product by GMV and finds the first product crossing 80%', () => {
  const products = [
    { sku: 'C', name: 'C', gmv: 10 },
    { sku: 'A', name: 'A', gmv: 50 },
    { sku: 'B', name: 'B', gmv: 40 }
  ]
  const result = buildProductPareto(products, 100)
  assert.deepEqual(result.points.map(point => point.sku), ['A', 'B', 'C'])
  assert.equal(result.thresholdCount, 2)
  assert.deepEqual(result.points.map(point => point.cumulativePercent), [50, 90, 100])
  assert.equal(products[0].sku, 'C')
})

test('Pareto refuses incomplete prices or totals instead of reporting a false share', () => {
  assert.equal(buildProductPareto([{ sku: 'A', gmv: 80 }, { sku: 'B', gmv: null }], 100), null)
  assert.equal(buildProductPareto([{ sku: 'A', gmv: 80 }, { sku: 'B', gmv: 20 }], 120), null)
  assert.equal(buildProductPareto([{ sku: 'A', gmv: 0 }], 0), null)
})
