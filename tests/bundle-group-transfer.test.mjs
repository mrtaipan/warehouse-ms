import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBundleTransferGroups } from '../utils/bundle-group-transfer.mjs'

const bundle = {
  id: 7,
  bundle_code: 'HNM04MTUB002',
  bundle_name: 'THREE PIECE SET',
  bundle_unit_qty: 3,
  storing_type: 'MOB',
  is_size_dependent: true,
}
const components = ['A', 'B', 'C'].map((sku, index) => ({
  id: index + 1,
  bundle_id: 7,
  sku,
  size_label: 'M',
  allocated_qty: 5,
}))

test('bundle availability counts complete sets, not summed component pieces', () => {
  const transfers = [{ product_bundle_component_id: 1, source_type: 'MOB', target_type: 'OI', transfer_qty: 2 }]
  const [mob] = buildBundleTransferGroups([bundle], components, transfers, [7], 'MOB')
  const [oi] = buildBundleTransferGroups([bundle], components, transfers, [7], 'OI')
  assert.equal(mob.rows[0].qty, 3)
  assert.equal(oi.rows[0].qty, 0)
})

test('a complete component transfer exposes the same bundle quantity in the destination', () => {
  const transfers = components.map((component) => ({
    product_bundle_component_id: component.id,
    source_type: 'MOB',
    target_type: 'OI',
    transfer_qty: 2,
  }))
  assert.equal(buildBundleTransferGroups([bundle], components, transfers, [7], 'MOB')[0].rows[0].qty, 3)
  assert.equal(buildBundleTransferGroups([bundle], components, transfers, [7], 'OI')[0].rows[0].qty, 2)
})

test('two-to-one component ratios limit available whole bundles', () => {
  const ratioComponents = [
    { ...components[0], allocated_qty: 10 },
    { ...components[1], allocated_qty: 5 },
  ]
  const transfers = [{ product_bundle_component_id: 1, source_type: 'MOB', target_type: 'OI', transfer_qty: 4 }]
  assert.equal(buildBundleTransferGroups([bundle], ratioComponents, transfers, [7], 'MOB')[0].rows[0].qty, 3)
  assert.equal(buildBundleTransferGroups([bundle], ratioComponents, transfers, [7], 'OI')[0].rows[0].qty, 0)
})

test('size-independent bundles combine component sizes into one available row', () => {
  const mixedSizes = components.map((component, index) => ({
    ...component,
    size_label: index === 0 ? 'M' : 'L',
  }))
  const [group] = buildBundleTransferGroups([{ ...bundle, is_size_dependent: false }], mixedSizes, [], [7], 'MOB')
  assert.deepEqual(group.rows.map((row) => [row.size, row.qty]), [['-', 5]])
})
