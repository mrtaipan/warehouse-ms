import assert from 'node:assert/strict'
import test from 'node:test'
import { createStorageMovementGroupResolver } from '../utils/storage-movement-group.mjs'

const locations = [
  { id: 1, group_code: 'MOB', location_type: 'PALLET', location_id: 'Warehouse LV 85', location_code: '16F', sub_location: 'K2', location_name: 'PL-85-16F-K2' },
  { id: 2, group_code: 'ARKLINE', location_type: 'PALLET', location_id: 'Warehouse LV 83', location_code: 'ARK.L1', sub_location: null, location_name: 'ARK-L1' },
  { id: 3, group_code: 'OI', location_type: 'SHELVING', location_id: 'O5', location_code: '3', sub_location: 'A', location_name: 'SL-O5.3.A' },
]

test('resolves movements through current storage or temporary item', () => {
  const resolve = createStorageMovementGroupResolver(locations, [{ id: 101, rack_location_id: 1 }], [{ id: 201, group_code: 'OI' }])
  assert.equal(resolve({ warehouse_storage_id: 101 }), 'MOB')
  assert.equal(resolve({ temporary_sales_item_id: 201 }), 'OI')
  assert.equal(resolve({ temporary_item: { group_code: 'ARKLINE' }, temporary_sales_item_id: 999 }), 'ARKLINE')
})

test('resolves deleted source rows from saved location labels', () => {
  const resolve = createStorageMovementGroupResolver(locations, [], [])
  assert.equal(resolve({ from_location_label: 'PL-85-16F-K2' }), 'MOB')
  assert.equal(resolve({ to_location_label: 'PALLET / Warehouse LV 83 / ARK.L1 / null' }), 'ARKLINE')
  assert.equal(resolve({ from_location_label: 'SHELVING / O5 / 3 / A' }), 'OI')
})

test('does not guess a group when source and destination disagree', () => {
  const resolve = createStorageMovementGroupResolver(locations, [], [])
  assert.equal(resolve({ from_location_label: 'PL-85-16F-K2', to_location_label: 'ARK-L1' }), '')
})
