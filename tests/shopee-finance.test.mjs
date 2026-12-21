import test from 'node:test'
import assert from 'node:assert/strict'
import { financeDetailView, financeTrend, incomePage, releasedIncomeView } from '../lib/shopee/finance-utils.mjs'

test('finance detail uses product revenue and counts transaction fee once', () => {
  const view = financeDetailView({ order_sn: 'A', order_income: {
    cost_of_goods_sold: 275600, escrow_amount: 187264,
    commission_fee: 48506, service_fee: 18158,
    seller_transaction_fee: 16536, credit_card_transaction_fee: 16536,
    order_ams_commission_fee: 2436, seller_order_processing_fee: 1250,
    pay_per_sale: -1000
  } })
  assert.deepEqual(view, { orderSn: 'A', gross: 275600, estimated: 187264,
    fees: 48506 + 18158 + 16536 + 2436 + 1250 + 1000 })
})

test('income responses validate released rows and group daily finance by month', () => {
  assert.deepEqual(incomePage({ response: { list: [{ order_sn: 'A' }],
    next_page: { cursor: '' } } }), { list: [{ order_sn: 'A' }], next: null })
  assert.deepEqual(releasedIncomeView({ order_sn: 'A', released_amount: 80,
    actual_payout_time: 1797552000 }), {
    orderSn: 'A', amount: 80, releasedAt: new Date(1797552000 * 1000).toISOString()
  })
  assert.deepEqual(financeTrend([
    { date: '2026-12-18', gross: 100, fees: 10, released: 10, potential: 5 },
    { date: '2026-12-19', gross: 50, fees: 5, released: 20, potential: 0 }
  ], 'monthly'), [{ date: '2026-12', gross: 150, fees: 15, released: 30, potential: 5 }])
})
