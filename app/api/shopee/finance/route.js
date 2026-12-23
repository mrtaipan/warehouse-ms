import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeEnvironment, signedUrl, shopeeRequest } from '@/lib/shopee/client'
import { getShopeeAccessToken } from '@/lib/shopee/tokens'
import { dateStartWib, isReadOriginAllowed, wibDate } from '@/lib/shopee/read-utils.mjs'
import { dateRangeDays } from '@/lib/shopee/order-cache-utils.mjs'
import { financeDetailView, incomePage, releasedIncomeView } from '@/lib/shopee/finance-utils.mjs'
import { createAdminClient } from '@/utils/supabase/admin'

export const runtime = 'nodejs'
export const maxDuration = 60

const reply = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'no-store' }
})
const validShopId = value => typeof value === 'string' && /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value))
const validRange = (from, to) => dateStartWib(from) !== null &&
  dateStartWib(to) !== null && from <= to && to <= wibDate() &&
  (dateStartWib(wibDate()) - dateStartWib(from)) / 86400 <= 1095

function financeFailure(error) {
  if (error?.message === 'Shopee reauthorization required') return reply({ status: 'reauthorize' }, 409)
  if (error?.message === 'Invalid Shopee income response') return reply({ status: 'invalid_income_response' }, 502)
  if (error?.message?.startsWith('Shopee token') || error?.message === 'Shopee connection unavailable') {
    return reply({ status: 'token_unavailable' }, 502)
  }
  return reply({ status: 'read_failed', code: error?.shopeeCode || 'api_error' }, 502)
}

async function context() {
  if (!await shopeeAdmin()) return null
  let config
  try { config = shopeeConfig() } catch { return { error: 'configuration_error' } }
  return { config, db: createAdminClient(), environment: shopeeEnvironment(config) }
}

async function connectedShop(db, environment, shopId) {
  const { data, error } = await db.from('shopee_connections').select('shop_id')
    .eq('environment', environment).eq('shop_id', shopId).maybeSingle()
  return !error && !!data
}

export async function GET(request) {
  const ctx = await context()
  if (!ctx) return reply({ status: 'unauthorized' }, 403)
  if (ctx.error) return reply({ status: ctx.error }, 503)
  const params = new URL(request.url).searchParams
  const from = params.get('from') || ''
  const to = params.get('to') || ''
  if (!validRange(from, to)) return reply({ status: 'invalid_period' }, 400)
  const { data: shops, error: shopError } = await ctx.db.from('shopee_connections')
    .select('shop_id').eq('environment', ctx.environment)
    .order('updated_at', { ascending: false }).limit(1)
  if (shopError) return reply({ status: 'cache_unavailable' }, 502)
  if (!shops?.length) return reply({ status: 'shop_unavailable' }, 404)
  const shopId = shops[0].shop_id
  const args = { p_environment: ctx.environment, p_shop_id: shopId, p_from: from, p_to: to }
  const coverageQuery = () => ctx.db.from('shopee_finance_release_coverage')
    .select('day,completed_at').eq('environment', ctx.environment).eq('shop_id', shopId)
    .gte('day', from).lte('day', wibDate()).order('day', { ascending: true })
  const [orders, finance, firstCoverage] = await Promise.all([
    ctx.db.rpc('shopee_order_cache_snapshot', args),
    ctx.db.rpc('shopee_finance_snapshot', args),
    coverageQuery().range(0, 999)
  ])
  if (orders.error || finance.error || firstCoverage.error ||
    !Array.isArray(orders.data?.days) || !Array.isArray(finance.data?.days)) {
    return reply({ status: 'cache_unavailable' }, 502)
  }
  let releaseCoverage = firstCoverage.data
  if (releaseCoverage.length === 1000) {
    const secondCoverage = await coverageQuery().range(1000, 1999)
    if (secondCoverage.error) return reply({ status: 'cache_unavailable' }, 502)
    releaseCoverage = [...releaseCoverage, ...secondCoverage.data]
  }
  return reply({ status: 'ok', shopId, today: wibDate(), orders: orders.data,
    finance: finance.data, releaseCoverage })
}

export async function POST(request) {
  const ctx = await context()
  if (!ctx) return reply({ status: 'unauthorized' }, 403)
  if (ctx.error) return reply({ status: ctx.error }, 503)
  if (!isReadOriginAllowed(request.headers.get('origin'), ctx.config.redirectUrl,
    request.url, process.env.NODE_ENV)) return reply({ status: 'unauthorized' }, 403)
  const body = await request.json().catch(() => null)
  const shopId = String(body?.shopId || '')
  if (!validShopId(shopId) || !validRange(body?.from, body?.to)) {
    return reply({ status: 'invalid_request' }, 400)
  }
  if (!await connectedShop(ctx.db, ctx.environment, shopId)) {
    return reply({ status: 'shop_unavailable' }, 404)
  }

  if (body.action === 'release-page') {
    if (dateStartWib(body.to) - dateStartWib(body.from) >= 14 * 86400 ||
      typeof body.cursor !== 'string' || body.cursor.length > 2048) {
      return reply({ status: 'invalid_request' }, 400)
    }
    try {
      const accessToken = await getShopeeAccessToken(shopId)
      const url = signedUrl(ctx.config, '/api/v2/payment/get_income_detail', { shopId, accessToken })
      const apiFrom = body.from === body.to
        ? new Date((dateStartWib(body.from) - 86400) * 1000 + 7 * 3600000).toISOString().slice(0, 10)
        : body.from
      for (const [key, value] of Object.entries({ income_status: 1, date_from: apiFrom,
        date_to: body.to, page_size: 100, cursor: body.cursor })) {
        if (value !== '') url.searchParams.set(key, String(value))
      }
      const page = incomePage(await shopeeRequest(url))
      if (page.next === body.cursor) return reply({ status: 'invalid_response' }, 502)
      const releaseByOrder = new Map()
      for (const raw of page.list) {
        const row = releasedIncomeView(raw)
        if (row && (!releaseByOrder.has(row.orderSn) ||
          releaseByOrder.get(row.orderSn).releasedAt < row.releasedAt)) {
          releaseByOrder.set(row.orderSn, row)
        }
      }
      const rows = [...releaseByOrder.values()].map(row => ({
        environment: ctx.environment, shop_id: shopId, order_sn: row.orderSn,
        released_amount: row.amount, released_at: row.releasedAt,
        updated_at: new Date().toISOString()
      }))
      if (rows.length) {
        const { error } = await ctx.db.from('shopee_finance_releases').upsert(rows, {
          onConflict: 'environment,shop_id,order_sn'
        })
        if (error) return reply({ status: 'cache_unavailable' }, 502)
      }
      if (!page.next) {
        const now = new Date().toISOString()
        const covered = dateRangeDays(body.from, body.to).map(day => ({
          environment: ctx.environment, shop_id: shopId, day: day.date, completed_at: now
        }))
        const { error } = await ctx.db.from('shopee_finance_release_coverage').upsert(covered, {
          onConflict: 'environment,shop_id,day'
        })
        if (error) return reply({ status: 'cache_unavailable' }, 502)
      }
      return reply({ status: 'ok', next: page.next, count: rows.length })
    } catch (error) {
      return financeFailure(error)
    }
  }

  if (body.action === 'detail-batch') {
    const start = new Date(dateStartWib(body.from) * 1000).toISOString()
    const end = new Date((dateStartWib(body.to) + 86400) * 1000).toISOString()
    const { data: missing, error: queryError } = await ctx.db.from('shopee_order_cache')
      .select('order_sn').eq('environment', ctx.environment).eq('shop_id', shopId)
      .is('finance_checked_at', null).neq('status', 'CANCELLED').neq('status', 'UNPAID')
      .gte('created_at', start).lt('created_at', end)
      .order('created_at', { ascending: false }).limit(20)
    if (queryError) return reply({ status: 'cache_unavailable' }, 502)
    if (!missing?.length) return reply({ status: 'ok', processed: 0, hasMore: false })
    try {
      const accessToken = await getShopeeAccessToken(shopId)
      const ids = missing.map(row => row.order_sn)
      const response = await shopeeRequest(signedUrl(ctx.config,
        '/api/v2/payment/get_escrow_detail_batch', { shopId, accessToken }), { order_sn_list: ids })
      if (!Array.isArray(response.response)) return reply({ status: 'invalid_detail_response' }, 502)
      const byId = new Map(response.response.map(entry => {
        const view = financeDetailView(entry?.escrow_detail)
        return view ? [view.orderSn, view] : [null, null]
      }).filter(([id]) => id))
      const rows = ids.map(orderSn => byId.get(orderSn) ||
        { orderSn, gross: null, fees: null, estimated: null })
      const { data: processed, error } = await ctx.db.rpc('shopee_finance_store_details', {
        p_environment: ctx.environment, p_shop_id: shopId, p_rows: rows
      })
      return error ? reply({ status: 'cache_unavailable' }, 502)
        : reply({ status: 'ok', processed, hasMore: missing.length === 20 })
    } catch (error) {
      return financeFailure(error)
    }
  }
  return reply({ status: 'invalid_request' }, 400)
}
