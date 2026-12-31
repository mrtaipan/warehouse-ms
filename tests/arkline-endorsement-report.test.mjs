import test from 'node:test'
import assert from 'node:assert/strict'
import { buildContentDeliverableReport, buildEndorsementReport, endorsementDate, filterFeaturedCategories, endorsementPayments, endorsementPaymentSummary } from '../lib/arkline-endorsement-report.mjs'

test('content frequency sums registered quantities across types and registrations', () => {
  const entry = (code, name, qty) => ({ type: { code, name }, qty })
  const rows = [
    { deliverable_entries: [entry('VT', 'Video TikTok', 1), entry('IGR', 'Instagram Reels', 2)] },
    { deliverable_entries: [entry('VT', 'Video TikTok', '3')] },
    { deliverable_entries: [] },
  ]
  assert.deepEqual(buildContentDeliverableReport(rows), [
    { code: 'VT', name: 'Video TikTok', frequency: 4, allocatedFee: 0 },
    { code: 'IGR', name: 'Instagram Reels', frequency: 2, allocatedFee: 0 },
  ])
  assert.equal(buildContentDeliverableReport(rows, 'reels')[0].frequency, 2)
  assert.equal(buildContentDeliverableReport(rows, 'vt')[0].frequency, 4)
  assert.deepEqual(buildContentDeliverableReport(rows, 'missing'), [])
})

test('content frequency follows the shared Jakarta registration period', () => {
  const rows = records.map((row, index) => ({ ...row, deliverable_entries: [{ type: { code: 'VT', name: 'Video TikTok' }, qty: index + 1 }] }))
  const report = buildEndorsementReport(rows, '2026-12-02', '2026-12-02')
  assert.equal(buildContentDeliverableReport(report.records)[0].frequency, 2)
})

test('content frequency ignores missing types and invalid quantities', () => {
  const entries = [0, -1, 0.5, 'invalid', null].map(qty => ({ type: { code: 'VT' }, qty }))
  assert.deepEqual(buildContentDeliverableReport([{ deliverable_entries: [...entries, { qty: 3 }] }, {}]), [])
})

test('content fee is allocated by quantity within each registration, including repeat partners', () => {
  const entry = (code, qty) => ({ type: { code, name: code }, qty })
  const rows = [
    { username: '@repeat', endorsement_fee: 3000000, deliverable_entries: [entry('VT', 1), entry('IGR', 2)] },
    { username: '@repeat', endorsement_fee: 600000, deliverable_entries: [entry('VT', 1)] },
  ]
  const result = buildContentDeliverableReport(rows)
  assert.equal(result.find(item => item.code === 'VT').frequency, 2)
  assert.equal(result.find(item => item.code === 'VT').allocatedFee, 1600000)
  assert.equal(result.find(item => item.code === 'IGR').allocatedFee, 2000000)
  assert.equal(result.reduce((sum, item) => sum + item.allocatedFee, 0), 3600000)
  assert.equal(buildContentDeliverableReport(rows, 'VT')[0].allocatedFee, 1600000)
})

test('content fee rounding preserves the registration fee and is independent of entry ordering', () => {
  const entries = ['VT', 'IGR', 'YC'].map(code => ({ type: { code }, qty: 1 }))
  const report = values => buildContentDeliverableReport([{ endorsement_fee: 100.01, deliverable_entries: values }])
  const result = report(entries)
  assert.equal(result.reduce((sum, item) => sum + Math.round(item.allocatedFee * 100), 0), 10001)
  assert.deepEqual(result, report([...entries].reverse()))
  assert.equal(buildContentDeliverableReport([{ endorsement_fee: 0, deliverable_entries: entries }])[0].allocatedFee, 0)
  assert.deepEqual(buildContentDeliverableReport([{ endorsement_fee: 100, deliverable_entries: [] }]), [])
})

const records = [
  { id: '1', username: 'one', created_at: '2026-12-01T16:59:59Z', items: [{ sku: 'A', product_name: 'Alpha', qty: 2 }, { sku: 'A', product_name: 'Alpha', qty: 3 }] },
  { id: '2', username: 'two', created_at: '2026-12-01T17:00:00Z', items: [{ sku: 'A', product_name: 'Alpha', qty: 4 }, { sku: 'B', product_name: 'Beta', qty: 1 }] },
]
test('period uses inclusive Jakarta dates and excludes next-day midnight', () => {
  assert.equal(endorsementDate(records[1].created_at), '2026-12-02')
  const report = buildEndorsementReport(records, '2026-12-01', '2026-12-01')
  assert.equal(report.records.length, 1)
  assert.equal(report.products[0].qty, 5)
  assert.equal(report.products[0].registrations.size, 1)
})
test('aggregates product sizes across endorsements, sorted by quantity', () => {
  const report = buildEndorsementReport(records)
  assert.deepEqual(report.products.map(row => [row.sku, row.qty]), [['A', 9], ['B', 1]])
  assert.equal(report.products[0].recipients.size, 2)
})
test('empty and invalid dates have no matching activity', () => {
  assert.deepEqual(buildEndorsementReport(records, '2027-01-01').products, [])
  assert.equal(endorsementDate('bad'), '')
})

test('KOL partners group username variants and count fee once per registration', () => {
  const report = buildEndorsementReport([
    { id: 'a', username: ' @Partner ', recipient_name: 'PERSON', created_at: '2026-12-01T10:00:00Z', endorsement_fee: 1000, items: [{ sku: 'A', product_name: 'Alpha', qty: 2, unit_value: 100 }, { sku: 'A', product_name: 'Alpha', qty: 3, unit_value: 100 }] },
    { id: 'b', username: 'partner', recipient_name: 'PERSON', created_at: '2026-12-02T10:00:00Z', endorsement_fee: 2000, items: [{ sku: 'B', product_name: 'Beta', qty: 1, unit_value: 500 }] },
  ])
  assert.equal(report.partners.length, 1)
  const partner = report.partners[0]
  assert.equal(partner.username, '@partner')
  assert.equal(partner.frequency, 2)
  assert.equal(partner.quantity, 6)
  assert.equal(partner.fee, 3000)
  assert.equal(partner.productValue, 1000)
  assert.equal(partner.totalValue, 4000)
  assert.equal(partner.latestDate, '2026-12-02')
})

test('partner frequency and values follow the selected period', () => {
  const report = buildEndorsementReport(records, '2026-12-02', '2026-12-02')
  assert.deepEqual(report.partners.map(partner => [partner.username, partner.frequency]), [['@two', 1]])
})

test('product value multiplies quantity by each registered unit value across sizes and periods', () => {
  const rows = [
    { id: 'a', username: 'one', created_at: '2026-12-01T10:00:00Z', items: [{ sku: 'A', product_name: 'Alpha', qty: 2, unit_value: 100 }, { sku: 'A', product_name: 'Alpha', qty: 3, unit_value: 150 }, { sku: 'B', product_name: 'Beta', qty: 1, unit_value: 900 }] },
    { id: 'b', username: 'two', created_at: '2026-12-02T10:00:00Z', items: [{ sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 200 }] },
  ]
  const all = buildEndorsementReport(rows)
  assert.equal(all.products.find(row => row.sku === 'A').productValue, 850)
  assert.equal(all.products.find(row => row.sku === 'B').productValue, 900)
  const day = buildEndorsementReport(rows, '2026-12-01', '2026-12-01')
  assert.equal(day.products.find(row => row.sku === 'A').productValue, 650)
  assert.equal(day.products.find(row => row.sku === 'A').qty, 5)
})

test('fee is allocated by value per registration, counted once for a SKU with multiple sizes', () => {
  const rows = [
    { id: 'a', username: 'one', created_at: '2026-12-01T10:00:00Z', endorsement_fee: 1000000, items: [{ sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 100000 }, { sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 200000 }, { sku: 'B', product_name: 'Beta', qty: 1, unit_value: 200000 }] },
    { id: 'b', username: 'two', created_at: '2026-12-02T10:00:00Z', endorsement_fee: 50000, items: [{ sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 100000 }] },
  ]
  const report = buildEndorsementReport(rows)
  const a = report.products.find(product => product.sku === 'A')
  const b = report.products.find(product => product.sku === 'B')
  assert.equal(a.allocatedFee, 650000)
  assert.equal(a.totalValue, 1050000)
  assert.equal(b.allocatedFee, 400000)
  assert.equal(b.totalValue, 600000)
  assert.equal(report.products.reduce((sum, product) => sum + product.allocatedFee, 0), 1050000)
  const filtered = buildEndorsementReport(rows, '2026-12-01', '2026-12-01').products.filter(product => product.sku === 'A')
  assert.equal(filtered[0].allocatedFee, 600000)
})

test('allocation rounding conserves fee to the cent and is stable across item ordering', () => {
  const items = ['A', 'B', 'C'].map(sku => ({ sku, product_name: sku, qty: 1, unit_value: 1 }))
  const row = { id: 'a', username: 'one', created_at: '2026-12-01T10:00:00Z', endorsement_fee: 0.01, items }
  const report = buildEndorsementReport([row])
  assert.equal(report.products.reduce((sum, product) => sum + Math.round(product.allocatedFee * 100), 0), 1)
  assert.deepEqual(report.products.map(product => [product.sku, product.allocatedFee]), [['A', 0.01], ['B', 0], ['C', 0]])
  assert.deepEqual(buildEndorsementReport([{ ...row, items: [...items].reverse() }]).products.map(product => [product.sku, product.allocatedFee]), [['A', 0.01], ['B', 0], ['C', 0]])
})

test('zero product value does not invent a fee allocation', () => {
  const report = buildEndorsementReport([{ id: 'a', username: 'one', created_at: '2026-12-01T10:00:00Z', endorsement_fee: 100, items: [{ sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 0 }] }])
  assert.equal(report.unallocatedFee, 100)
  assert.equal(report.products[0].allocatedFee, 0)
  assert.equal(report.products[0].totalValue, 0)
})

test('featured category filters are dependent and keep precomputed fee allocation', () => {
  const catalog = [
    { sku: 'A', category: ' polo ', procurementCategory: 'gentle' },
    { sku: 'B', category: 'HAT', procurementCategory: 'CAP', active: false },
    { sku: 'C', category: 'POLO', procurementCategory: 'HYBRID' },
  ]
  const report = buildEndorsementReport([{ id: 'a', username: 'partner', created_at: '2026-12-01T10:00:00Z', endorsement_fee: 1000, items: [{ sku: 'A', product_name: 'Alpha', qty: 1, unit_value: 300 }, { sku: 'B', product_name: 'Beta', qty: 1, unit_value: 200 }] }])
  const filtered = filterFeaturedCategories(report.products, catalog, 'POLO', 'GENTLE')
  assert.deepEqual(filtered.categories, ['HAT', 'POLO'])
  assert.deepEqual(filtered.procurementCategories, ['GENTLE', 'HYBRID'])
  assert.deepEqual(filtered.products.map(product => product.sku), ['A'])
  assert.equal(filtered.products[0].allocatedFee, 600)
  assert.equal(filterFeaturedCategories(report.products, catalog, 'HAT').products[0].sku, 'B')
  assert.deepEqual(filterFeaturedCategories(report.products, catalog, 'POLO', 'CAP').products, [])
  assert.equal(report.partners[0].fee, 1000)
})

test('payment history supports multiple linked payments without duplicating the legacy pointer', () => {
  const first = { id: 1, invoice_number: 'DP', amount: 300, status: 'SUBMITTED' }
  const second = { id: 2, invoice_number: 'BALANCE', amount: 700, status: 'APPROVED' }
  assert.deepEqual(endorsementPayments({ payment: first, payments: [first, second] }), [first, second])
  assert.deepEqual(endorsementPayments({ payment: first }), [first])
  assert.deepEqual(endorsementPayments({ payments: [], payment: null }), [])
})

test('payment summary separates pending and paid without counting revisions or duplicating paid', () => {
  assert.deepEqual(endorsementPaymentSummary({ endorsement_fee: 1000, payments: [
    { status: 'SUBMITTED', amount: 200 }, { status: 'APPROVED', amount: 300 },
    { status: 'PAID', amount: 100 }, { status: 'NEED_REVISION', amount: 500 },
  ] }), { fee: 1000, submitted: 500, paid: 100, remaining: 400 })
})

test('fully submitted and fully paid both have no remaining amount to request', () => {
  assert.deepEqual(endorsementPaymentSummary({ endorsement_fee: 1000, payments: [{ status: 'SUBMITTED', amount: 1000 }] }), { fee: 1000, submitted: 1000, paid: 0, remaining: 0 })
  assert.deepEqual(endorsementPaymentSummary({ endorsement_fee: 1000, payments: [{ status: 'PAID', amount: 1000 }] }), { fee: 1000, submitted: 0, paid: 1000, remaining: 0 })
  assert.deepEqual(endorsementPaymentSummary({ endorsement_fee: 1000, payments: [] }), { fee: 1000, submitted: 0, paid: 0, remaining: 1000 })
})

test('payment summary preserves fractional amounts without floating-point remainders', () => {
  assert.equal(endorsementPaymentSummary({ endorsement_fee: 0.3, payments: [{ status: 'SUBMITTED', amount: 0.1 }, { status: 'PAID', amount: 0.2 }] }).remaining, 0)
})
