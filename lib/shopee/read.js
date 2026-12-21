import { signedUrl, shopeeRequest } from './client.js'
import { orderView, orderWindow, stockView } from './read-utils.mjs'

// Only these read endpoints are reachable from the preview.
const paths = {
  orders: '/api/v2/order/get_order_list',
  orderDetails: '/api/v2/order/get_order_detail',
  items: '/api/v2/product/get_item_list',
  itemDetails: '/api/v2/product/get_item_base_info',
  models: '/api/v2/product/get_model_list'
}

export function isSandbox(config) {
  return ['https://openplatform.sandbox.test-stable.shopee.sg',
    'https://partner.test-stable.shopeemobile.com'].includes(config.baseUrl)
}

function reader(config, shop) {
  return async (path, params = {}) => {
    const url = signedUrl(config, path, shop)
    for (const [key, value] of Object.entries(params)) {
      for (const part of Array.isArray(value) ? value : [value]) {
        if (part !== undefined && part !== '') url.searchParams.append(key, String(part))
      }
    }
    const data = await shopeeRequest(url)
    if (!data.response || typeof data.response !== 'object') throw new Error('Invalid Shopee response')
    return data.response
  }
}

function requireList(value) {
  if (!Array.isArray(value)) throw new Error('Invalid Shopee response')
  return value
}

export async function readOrderDetails(config, shop, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
    ids.some(id => typeof id !== 'string' || !id)) throw new RangeError('Invalid order IDs')
  const get = reader(config, shop)
  const result = await get(paths.orderDetails, {
    order_sn_list: ids.join(','), response_optional_fields: 'item_list',
    request_order_status_pending: true
  })
  const details = requireList(result.order_list)
  const requested = new Set(ids)
  if (details.length !== ids.length || new Set(details.map(order => order.order_sn)).size !== ids.length ||
    details.some(order => !requested.has(order.order_sn) ||
    !['CANCELLED', 'UNPAID'].includes(order.order_status) && !Array.isArray(order.item_list))) {
    throw new Error('Incomplete Shopee order details')
  }
  return details.map(orderView)
}

export async function readOrders(config, shop, { from, to, page = {}, timeRangeField = 'create_time' }) {
  if (!['create_time', 'update_time'].includes(timeRangeField)) throw new RangeError('Invalid time range field')
  const index = page.window ?? 0
  const cursor = page.cursor ?? ''
  const now = Math.floor(Date.now() / 1000)
  const asOf = page.asOf ?? now
  if (!Number.isSafeInteger(asOf) || asOf < 0 || asOf > now) throw new RangeError('Invalid period or page')
  const window = orderWindow(from, to, index, asOf * 1000)
  if (!window || typeof cursor !== 'string' || cursor.length > 2048) throw new RangeError('Invalid period or page')
  const get = reader(config, shop)
  const list = await get(paths.orders, {
    time_range_field: timeRangeField, time_from: window.timeFrom, time_to: window.timeTo,
    page_size: 100, cursor, response_optional_fields: 'order_status',
    request_order_status_pending: true
  })
  const entries = requireList(list.order_list)
  const excludedStatuses = new Set(['CANCELLED', 'UNPAID'])
  const excluded = entries.filter(entry => excludedStatuses.has(entry.order_status))
    .map(entry => ({ orderSn: entry.order_sn, status: entry.order_status }))
  const ids = entries.filter(entry => !excludedStatuses.has(entry.order_status))
    .map(entry => entry.order_sn).filter(id => typeof id === 'string' && id)
  let details = []
  if (ids.length) {
    const batches = []
    for (let index = 0; index < ids.length; index += 50) batches.push(ids.slice(index, index + 50))
    const responses = await Promise.all(batches.map(batch => get(paths.orderDetails, {
      order_sn_list: batch.join(','), response_optional_fields: 'item_list,total_amount',
      request_order_status_pending: true
    })))
    details = responses.flatMap(result => requireList(result.order_list))
  }
  const byId = new Map(details.map(order => [order.order_sn, order]))
  const views = ids.map(id => orderView(byId.get(id) || { order_sn: id }))
  excluded.push(...views.filter(order => excludedStatuses.has(order.status))
    .map(order => ({ orderSn: order.orderSn, status: order.status })))
  const orders = views.filter(order => !excludedStatuses.has(order.status))
  let next = null
  if (list.more) {
    if (typeof list.next_cursor !== 'string' || !list.next_cursor || list.next_cursor === cursor) {
      throw new Error('Invalid Shopee pagination')
    }
    next = { window: index, cursor: list.next_cursor, asOf }
  } else if (window.hasNextWindow) {
    next = { window: index + 1, cursor: '', asOf }
  }
  const incomplete = ids.filter(id => !byId.has(id) ||
    (!excludedStatuses.has(byId.get(id).order_status) && !Array.isArray(byId.get(id).item_list))).length
  return { orders, excluded, next, asOf, incomplete }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length)
  let index = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const current = index++
      if (current >= items.length) return
      results[current] = await fn(items[current])
    }
  }))
  return results
}

export async function readStock(config, shop, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('Invalid offset')
  const get = reader(config, shop)
  const list = await get(paths.items, {
    offset, page_size: 12, item_status: ['NORMAL', 'UNLIST', 'BANNED', 'REVIEWING']
  })
  const entries = requireList(list.item)
  const ids = entries.map(item => item.item_id).filter(id => Number.isSafeInteger(id) && id > 0)
  const details = ids.length
    ? requireList((await get(paths.itemDetails, { item_id_list: ids.join(',') })).item_list) : []
  const byId = new Map(details.map(item => [String(item.item_id), item]))
  const groups = await mapConcurrent(ids, 4, async id => {
    const item = byId.get(String(id))
    if (!item) return { rows: [], incomplete: 1 }
    if (!item.has_model) return { rows: [stockView(item)], incomplete: 0 }
    try {
      const modelData = await get(paths.models, { item_id: id })
      const models = requireList(modelData.model)
      if (!models.length) return { rows: [], incomplete: 1 }
      return { rows: models.map(model => stockView(item, model, modelData.tier_variation)), incomplete: 0 }
    } catch {
      return { rows: [], incomplete: 1 }
    }
  })
  const next = list.has_next_page ? Number(list.next_offset) : null
  if (next !== null && (!Number.isSafeInteger(next) || next <= offset)) throw new Error('Invalid Shopee pagination')
  return {
    rows: groups.flatMap(group => group.rows),
    incomplete: entries.length - ids.length + groups.reduce((sum, group) => sum + group.incomplete, 0),
    next
  }
}
