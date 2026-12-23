import test from 'node:test'
import assert from 'node:assert/strict'
import { addOrderTiming, createOrderTiming, ORDER_TIME_BANDS, rankOrderTiming } from '../lib/shopee/order-timing.mjs'

test('counts orders in Jakarta weekday and three-hour slots', () => {
  const bins = createOrderTiming()
  assert.equal(ORDER_TIME_BANDS.length, 8)
  assert.equal(addOrderTiming(bins, '2026-12-13T16:59:00Z'), true)
  assert.equal(addOrderTiming(bins, '2026-12-13T17:00:00Z'), true)
  assert.equal(addOrderTiming(bins, '2026-12-13T20:00:00Z'), true)
  assert.equal(bins[0][7], 1)
  assert.equal(bins[1][0], 1)
  assert.equal(bins[1][1], 1)
  assert.equal(addOrderTiming(bins, 'invalid'), false)
})

test('ranks each time band independently for each weekday', () => {
  const bins = createOrderTiming()
  bins[0] = [2, 0, 0, 0, 0, 0, 0, 8]
  bins[1] = [9, 0, 0, 0, 0, 0, 0, 1]
  const layers = rankOrderTiming(bins)
  assert.equal(layers[7].upper[0], 10)
  assert.equal(layers[0].upper[1], 10)
  assert.equal(layers[0].upper[0] - layers[0].lower[0], 2)
  assert.equal(layers[7].upper[1] - layers[7].lower[1], 1)
  assert.equal(ORDER_TIME_BANDS[7].label, '21-24')
})
