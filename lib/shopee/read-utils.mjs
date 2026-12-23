const DAY_SECONDS = 86400
const WIB_OFFSET = 7 * 3600

export function isReadOriginAllowed(origin, redirectUrl, requestUrl, environment) {
  if (!origin) return false
  try {
    if (origin === new URL(redirectUrl).origin) return true
    if (environment !== 'development') return false
    const request = new URL(requestUrl)
    return ['localhost', '127.0.0.1', '[::1]'].includes(request.hostname) && origin === request.origin
  } catch {
    return false
  }
}

export function wibDate(now = Date.now()) {
  return new Date(now + WIB_OFFSET * 1000).toISOString().slice(0, 10)
}

export function dateStartWib(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const ms = Date.parse(value + 'T00:00:00Z')
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null
  return Math.floor(ms / 1000) - WIB_OFFSET
}

export function orderWindow(from, to, index = 0, now = Date.now()) {
  const start = dateStartWib(from)
  const last = dateStartWib(to)
  if (start === null || last === null || last < start || to > wibDate(now) ||
    !Number.isSafeInteger(index) || index < 0) return null
  const endExclusive = last + DAY_SECONDS
  const windowStart = start + index * 15 * DAY_SECONDS
  if (windowStart >= endExclusive) return null
  const nextStart = Math.min(windowStart + 15 * DAY_SECONDS, endExclusive)
  const timeTo = Math.min(nextStart - 1, Math.floor(now / 1000))
  if (timeTo < windowStart) return null
  return { timeFrom: windowStart, timeTo, hasNextWindow: nextStart < endExclusive }
}

const textValue = value => typeof value === 'string' ? value : ''
const numberValue = value => typeof value === 'number' && Number.isFinite(value) ? value : null

export function orderItemSize(modelName) {
  const variation = textValue(modelName).trim()
  if (!variation) return 'Size unavailable'
  const match = variation.match(/(?:^|[\s,|/_-])(XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|ONE SIZE|ALL SIZE|FREE SIZE|(?:2[8-9]|[3-4][0-9])|50)(?=$|[\s,|/_-])/i)
  return match ? match[1].toUpperCase() : variation
}

export function orderView(order) {
  return {
    orderSn: textValue(order.order_sn), status: textValue(order.order_status),
    createdAt: numberValue(order.create_time), total: numberValue(order.total_amount),
    currency: textValue(order.currency),
    items: (Array.isArray(order.item_list) ? order.item_list : []).map(item => ({
      name: textValue(item.item_name), itemSku: textValue(item.item_sku),
      itemId: numberValue(item.item_id), modelId: numberValue(item.model_id),
      modelSku: textValue(item.model_sku), modelName: textValue(item.model_name),
      size: orderItemSize(item.model_name), quantity: numberValue(item.model_quantity_purchased),
      originalPrice: numberValue(item.model_original_price),
      discountedPrice: numberValue(item.model_discounted_price)
    }))
  }
}

export function orderTrend(orders, from, to) {
  const start = dateStartWib(from)
  const end = dateStartWib(to)
  if (start === null || end === null || end < start) return []
  const days = new Map()
  for (let time = start; time <= end; time += DAY_SECONDS) {
    const date = new Date((time + WIB_OFFSET) * 1000).toISOString().slice(0, 10)
    days.set(date, { date, orders: 0, quantity: 0 })
  }
  for (const order of orders) {
    if (!Number.isFinite(order.createdAt)) continue
    const date = new Date((order.createdAt + WIB_OFFSET) * 1000).toISOString().slice(0, 10)
    const day = days.get(date)
    if (!day) continue
    day.orders += 1
    day.quantity += (Array.isArray(order.items) ? order.items : []).reduce((sum, item) =>
      sum + (Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0), 0)
  }
  return [...days.values()]
}

export function aggregateOrderTrend(days, period = 'daily') {
  if (period === 'daily') return days
  if (!['monthly', 'annually'].includes(period)) return []
  const grouped = new Map()
  const includesGmv = days.some(day => Object.hasOwn(day, 'gmv'))
  for (const day of days) {
    const date = period === 'monthly' ? day.date.slice(0, 7) : day.date.slice(0, 4)
    if (!grouped.has(date)) grouped.set(date, { date, orders: 0, quantity: 0,
      ...(includesGmv ? { gmv: 0 } : {}) })
    const bucket = grouped.get(date)
    bucket.orders += day.orders
    bucket.quantity += day.quantity
    if (includesGmv) bucket.gmv = bucket.gmv != null && day.gmv != null && Number.isFinite(Number(day.gmv))
      ? bucket.gmv + Number(day.gmv) : null
  }
  return [...grouped.values()]
}

function modelSize(model, tiers) {
  if (!model) return 'Tanpa ukuran'
  const variations = Array.isArray(tiers) ? tiers : []
  const indexes = Array.isArray(model.tier_index) ? model.tier_index : []
  const options = indexes.map((index, tier) => variations[tier]?.option_list?.[index]?.option)
  const sizeTier = variations.findIndex(tier => /\b(size|ukuran)\b/i.test(textValue(tier.name)))
  if (sizeTier >= 0 && textValue(options[sizeTier]).trim()) return options[sizeTier].trim()
  if (options.length === 1 && textValue(options[0]).trim()) return options[0].trim()
  if (options.length > 1 && options.every(option => textValue(option).trim())) return options.join(' / ')
  return 'Ukuran tidak tersedia'
}

export function stockView(item, model = null, tiers = []) {
  const stock = (model || item).stock_info_v2?.summary_info
  return {
    itemId: String(item.item_id), modelId: model?.model_id == null ? '' : String(model.model_id),
    name: textValue(item.item_name), itemSku: textValue(item.item_sku),
    modelSku: textValue(model?.model_sku), status: textValue(item.item_status),
    size: modelSize(model, tiers),
    available: numberValue(stock?.total_available_stock), reserved: numberValue(stock?.total_reserved_stock)
  }
}

export function stockMatrix(rows) {
  const grouped = new Map()
  for (const row of rows) {
    const sku = String(row.itemSku || '').trim()
    const name = String(row.name || '').trim()
    const key = JSON.stringify([sku.toUpperCase(), name.toUpperCase()])
    if (!grouped.has(key)) grouped.set(key, { key, sku, name, sizeQty: new Map(), total: 0, hasStock: false })
    const product = grouped.get(key)
    const size = String(row.size || 'Ukuran tidak tersedia').trim()
    if (!product.sizeQty.has(size)) product.sizeQty.set(size, { qty: 0, hasStock: false })
    if (typeof row.available === 'number' && Number.isFinite(row.available)) {
      const cell = product.sizeQty.get(size)
      cell.qty += row.available
      cell.hasStock = true
      product.total += row.available
      product.hasStock = true
    }
  }
  const products = [...grouped.values()]
  const preferred = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
  const sizes = [...new Set(products.flatMap(product => [...product.sizeQty.keys()]))]
    .sort((left, right) => {
      const a = preferred.indexOf(left.toUpperCase())
      const b = preferred.indexOf(right.toUpperCase())
      if (a >= 0 && b >= 0) return a - b
      if (a >= 0) return -1
      if (b >= 0) return 1
      return left.localeCompare(right, 'id', { numeric: true })
    })
  return { products, sizes }
}
