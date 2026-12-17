import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getEligibleRejectSources,
  getJakartaDayRange,
  getRejectStorageGroupKey,
  groupShelvingRejectSources,
  formatRejectStorageSource,
  requiresRejectSourceChoice,
  resolveRejectSource,
} from '../utils/arkline-reject-registration.mjs'

test('one matching source is chosen without asking for a location', () => {
  const sources = [{ id: '1', qty: 3, label: 'A8.6.A' }]
  assert.equal(requiresRejectSourceChoice(sources, 'SHELVING'), false)
  assert.equal(resolveRejectSource(sources, 'SHELVING', '')?.id, '1')
})

test('shelving source options combine duplicate rows at the same rack', () => {
  const rack = { location_id: 'A4', location_code: '5', sub_location: 'D' }
  const options = groupShelvingRejectSources([
    { id: 10, rack_location_id: 3634, qty: 10, rack_location: rack },
    { id: 11, rack_location_id: 3634, qty: 1, rack_location: rack },
    { id: 12, rack_location_id: 3634, qty: 1, rack_location: rack },
    { id: 13, rack_location_id: 9999, qty: 2, rack_location: { location_id: 'A5', location_code: '1', sub_location: 'A' } },
  ])
  assert.deepEqual(options, [
    { id: '10', qty: 12, label: 'A4 / 5 / D' },
    { id: '13', qty: 2, label: 'A5 / 1 / A' },
  ])
  assert.equal(getEligibleRejectSources(options, 11).length, 1)
})

test('reject source column shows the saved shelving location, not current stock', () => {
  assert.equal(formatRejectStorageSource('PACKING_REJECT', 'SHELVING', '2026-10-21', 'SHELVING / A4 / 5 / D'), 'Packing Reject (Shelving: A4/5/D)')
  assert.equal(formatRejectStorageSource('PACKING_REJECT', 'SHELVING', null, 'Shelving stock not registered; no stock deducted'), 'Packing Reject (Unregistered)')
  assert.equal(formatRejectStorageSource('PACKING_REJECT', null, null, null), 'Packing Reject (Unregistered)')
  assert.equal(formatRejectStorageSource('PACKING_REJECT', 'PALLET_RESTOCK', '2026-10-21', null), 'Packing Reject (Restock Pallet)')
  assert.equal(formatRejectStorageSource('PACKING_REJECT', 'OTHER', null, null), 'Packing Reject (Other)')
})

test('reject groups keep registered and unregistered shelves and locations separate', () => {
  const base = { sourceType: 'PACKING_REJECT', grade: 'C', reasonId: 'reason', inventorySource: 'SHELVING' }
  const registered = { ...base, stockAppliedAt: '2026-12-15T00:00:00Z', sourceLocationLabel: 'SHELVING / A8 / 6 / F' }
  const unregistered = { ...base, stockAppliedAt: null, sourceLocationLabel: 'Shelving stock not registered; no stock deducted' }
  const otherShelf = { ...registered, sourceLocationLabel: 'SHELVING / A8 / 6 / E' }
  assert.notEqual(getRejectStorageGroupKey(registered), getRejectStorageGroupKey(unregistered))
  assert.notEqual(getRejectStorageGroupKey(registered), getRejectStorageGroupKey(otherShelf))
  assert.equal(getRejectStorageGroupKey(registered), getRejectStorageGroupKey({ ...registered, stockAppliedAt: '2026-12-16T00:00:00Z' }))
})

test('duplicate rows in the same dedicated shelf choose a row with enough stock', () => {
  const sources = [
    { id: '1', qty: 1, label: 'A8.6.A' },
    { id: '2', qty: 4, label: 'A8.6.A' },
  ]
  const eligible = getEligibleRejectSources(sources, 2)
  assert.equal(requiresRejectSourceChoice(eligible, 'SHELVING'), false)
  assert.equal(resolveRejectSource(eligible, 'SHELVING', '')?.id, '2')
})

test('different shelves or completed restocks require an explicit source', () => {
  const sources = [
    { id: '1', qty: 2, label: 'A8.6.A' },
    { id: '2', qty: 2, label: 'A8.7.A' },
  ]
  assert.equal(requiresRejectSourceChoice(sources, 'SHELVING'), true)
  assert.equal(resolveRejectSource(sources, 'SHELVING', ''), null)
  assert.equal(requiresRejectSourceChoice(sources, 'PALLET_RESTOCK'), true)
  assert.equal(resolveRejectSource(sources, 'PALLET_RESTOCK', '2')?.id, '2')
})

test('a stale choice falls back only when one eligible source remains', () => {
  const sources = [{ id: '2', qty: 4, label: 'A8.6.A' }]
  assert.equal(resolveRejectSource(sources, 'SHELVING', '1')?.id, '2')
})

test('no eligible shelving stock means no source can be resolved', () => {
  assert.equal(resolveRejectSource(getEligibleRejectSources([], 1), 'SHELVING', ''), null)
  assert.equal(resolveRejectSource(getEligibleRejectSources([{ id: '1', qty: 0 }], 1), 'SHELVING', ''), null)
})

test('Restock For uses the selected WIB calendar day', () => {
  const range = getJakartaDayRange('2026-10-21')
  assert.deepEqual(range, {
    start: '2026-10-20T17:00:00.000Z',
    end: '2026-10-21T17:00:00.000Z',
  })
  assert.equal(getJakartaDayRange(''), null)
})
