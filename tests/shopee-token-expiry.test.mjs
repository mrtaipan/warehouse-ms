import test from 'node:test'
import assert from 'node:assert/strict'
import { tokenExpiresAt, tokenNeedsRefresh } from '../lib/shopee/token-expiry.mjs'

const now = Date.parse('2026-12-18T00:00:00Z')

test('normalizes expiry durations and epoch seconds', () => {
  const expected = '2026-12-18T04:00:00.000Z'
  assert.equal(tokenExpiresAt(14400, now), expected)
  assert.equal(tokenExpiresAt(Date.parse(expected) / 1000, now), expected)
  assert.throws(() => tokenExpiresAt(0, now))
  assert.throws(() => tokenExpiresAt(undefined, now))
})

test('refreshes near expiry and rejects implausibly distant stored dates', () => {
  assert.equal(tokenNeedsRefresh('2026-12-18T04:00:00Z', now), false)
  assert.equal(tokenNeedsRefresh('2026-12-18T00:04:00Z', now), true)
  assert.equal(tokenNeedsRefresh('2080-01-01T00:00:00Z', now), true)
  assert.equal(tokenNeedsRefresh('invalid', now), true)
})
