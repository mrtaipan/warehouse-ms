const amount = value => typeof value === 'number' && Number.isFinite(value) ? value : null
const fee = value => amount(value) ?? 0

export function financeDetailView(detail) {
  const income = detail?.order_income
  if (typeof detail?.order_sn !== 'string' || !income || typeof income !== 'object') return null
  const gross = amount(income.cost_of_goods_sold) ??
    (amount(income.order_original_price) !== null && amount(income.order_seller_discount) !== null
      ? income.order_original_price - income.order_seller_discount : null)
  const estimated = amount(income.escrow_amount_after_adjustment) ?? amount(income.escrow_amount)
  const transaction = fee(income.seller_transaction_fee) || fee(income.credit_card_transaction_fee)
  const fees = [income.commission_fee, income.service_fee, income.campaign_fee,
    income.order_ams_commission_fee, income.seller_order_processing_fee,
    income.ads_escrow_top_up_fee_or_technical_support_fee].reduce((sum, value) => sum + fee(value), transaction)
    + Math.abs(fee(income.pay_per_sale))
  if (gross === null || estimated === null) return null
  return { orderSn: detail.order_sn, gross, fees, estimated }
}

export function incomePage(response) {
  const list = response?.response?.list
  const next = response?.response?.next_page?.cursor
  if (!Array.isArray(list) || (next !== undefined && typeof next !== 'string')) {
    throw new Error('Invalid Shopee income response')
  }
  return { list, next: next || null }
}

export function releasedIncomeView(row) {
  const amountValue = amount(row?.released_amount)
  const timestamp = row?.actual_payout_time
  if (typeof row?.order_sn !== 'string' || !row.order_sn || amountValue === null ||
    !Number.isSafeInteger(timestamp) || timestamp <= 0) return null
  return { orderSn: row.order_sn, amount: amountValue,
    releasedAt: new Date(timestamp * 1000).toISOString() }
}

export function financeTrend(days, interval) {
  const values = new Map()
  for (const day of days) {
    const key = interval === 'annually' ? day.date.slice(0, 4)
      : interval === 'monthly' ? day.date.slice(0, 7) : day.date
    const point = values.get(key) || { date: key, gross: 0, fees: 0, released: 0, potential: 0 }
    for (const metric of ['gross', 'fees', 'released', 'potential']) {
      point[metric] += Number(day[metric]) || 0
    }
    values.set(key, point)
  }
  return [...values.values()]
}
