import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLoanRejectOptions, buildOpenLoanTasks, prioritizeLoanSources } from '../utils/loan-take-requests.mjs'

test('open loan work includes only qty not already issued or cancelled', () => {
  const loans = [{
    id: 'loan-1', loan_number: 'AL1-10XII26', status: 'REQUESTED', group_code: 'ARKLINE',
    purpose: 'Photoshoot', request_note: 'Keep the tags', requester_id: 'borrower', created_at: '2026-12-10T01:00:00Z',
    loan_items: [
      { id: 'item-1', event_type: 'REQUEST', sku_id: 'ARK01HDO005', item_name: 'Hoodie', size: 'L', qty: 5 },
      { id: 'issued-1', event_type: 'ISSUE', request_item_id: 'item-1', qty: 2 },
      { id: 'cancelled-1', event_type: 'CANCEL_REQUEST', request_item_id: 'item-1', qty: 1 },
      { id: 'item-2', event_type: 'REQUEST', sku_id: 'ARK01HDO006', item_name: 'Tee', size: 'M', qty: 1 },
      { id: 'issued-2', event_type: 'ISSUE', request_item_id: 'item-2', qty: 1 },
    ],
  }]
  const tasks = buildOpenLoanTasks(loans)
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].id, 'item-1')
  assert.equal(tasks[0].qty, 2)
  assert.equal(tasks[0].requestKind, 'LOAN')
  assert.equal(tasks[0].purpose, 'Photoshoot')
})

test('loan source recommendation prefers shelving, then pallet, then queue', () => {
  const options = prioritizeLoanSources([
    { sourceType: 'PL_QUEUE', qty: 20, label: 'Queue' },
    { sourceType: 'STORAGE', locationType: 'PALLET', qty: 10, label: 'Pallet' },
    { sourceType: 'STORAGE', locationType: 'SHELVING', qty: 2, label: 'Shelving' },
  ])
  assert.deepEqual(options.map((option) => option.label), ['Shelving', 'Pallet', 'Queue'])
})

test('partially issued loans remain visible after status changes to in loan', () => {
  const tasks = buildOpenLoanTasks([{
    id: 'loan-2', status: 'IN_LOAN', group_code: 'MOB', loan_items: [
      { id: 'item-1', event_type: 'REQUEST', sku_id: 'SKU-1', qty: 3 },
      { id: 'issued-1', event_type: 'ISSUE', request_item_id: 'item-1', qty: 1 },
    ],
  }])
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].qty, 2)
})

test('reject fallback recommends koli 48 while keeping other matching koli selectable', () => {
  const options = buildLoanRejectOptions([
    { koli_number: 'Koli 52', source_ids: ['source-52'], available_qty: 8 },
    { koli_number: 'R-048', source_ids: ['source-48-a', 'source-48-b'], available_qty: 3 },
    { koli_number: 'Koli 47', source_ids: ['source-47'], available_qty: 12 },
  ])

  assert.deepEqual(options.map((option) => option.koliNumber), ['R-048', 'Koli 52', 'Koli 47'])
  assert.deepEqual(options[0].sourceIds, ['source-48-a', 'source-48-b'])
  assert.equal(options[0].label, 'Reject Storage / Koli R-048')
})

test('reject fallback recommends the largest available koli when koli 48 is absent', () => {
  const options = buildLoanRejectOptions([
    { koli_number: 'Koli 9', source_ids: ['source-9'], available_qty: 20 },
    { koli_number: 'Koli 51', source_ids: ['source-51'], available_qty: 1 },
    { koli_number: 'Koli 50', source_ids: ['source-50'], available_qty: 4 },
    { koli_number: 'Koli 99', source_ids: [], available_qty: 9 },
  ])

  assert.deepEqual(options.map((option) => option.koliNumber), ['Koli 51', 'Koli 50', 'Koli 9'])
})
