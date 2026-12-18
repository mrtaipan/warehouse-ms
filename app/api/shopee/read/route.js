import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeConfigIssues } from '@/lib/shopee/client'
import { getShopeeAccessToken } from '@/lib/shopee/tokens'
import { isSandbox, readOrders, readStock } from '@/lib/shopee/read'
import { isReadOriginAllowed, orderWindow, wibDate } from '@/lib/shopee/read-utils.mjs'
import { createAdminClient } from '@/utils/supabase/admin'
import { reviewerSessionValid, REVIEWER_COOKIE } from '@/lib/shopee/reviewer'

export const runtime = 'nodejs'
export const maxDuration = 60

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function readAllowed(request) {
  if (reviewerSessionValid(request.cookies.get(REVIEWER_COOKIE)?.value)) return true
  return Boolean(await shopeeAdmin())
}

export async function GET(request) {
  if (!await readAllowed(request)) return reply({ status: 'unauthorized' }, 403)
  let config
  try { config = shopeeConfig() } catch {
    return reply({ status: 'configuration_error', issues: shopeeConfigIssues() }, 503)
  }
  if (!isSandbox(config)) return reply({ status: 'sandbox_required' }, 403)
  const { data, error } = await createAdminClient().from('shopee_connections')
    .select('shop_id, shop_name').order('updated_at', { ascending: false })
  if (error) return reply({ status: 'read_failed' }, 502)
  return reply({ status: 'ok', today: wibDate(),
    shops: (data || []).map(row => ({ id: String(row.shop_id), name: row.shop_name || 'Shopee' })) })
}

export async function POST(request) {
  if (!await readAllowed(request)) return reply({ status: 'unauthorized' }, 403)
  let config
  try { config = shopeeConfig() } catch { return reply({ status: 'configuration_error' }, 503) }
  if (!isReadOriginAllowed(request.headers.get('origin'), config.redirectUrl, request.url, process.env.NODE_ENV)) {
    return reply({ status: 'unauthorized' }, 403)
  }
  if (!isSandbox(config)) return reply({ status: 'sandbox_required' }, 403)
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return reply({ status: 'invalid_request' }, 400)
  const shopId = String(body.shopId || '')
  if (!/^\d+$/.test(shopId) || !Number.isSafeInteger(Number(shopId)) ||
    !['orders', 'stock'].includes(body.kind)) return reply({ status: 'invalid_request' }, 400)
  if (body.kind === 'orders' && (!body.page || typeof body.page !== 'object' ||
    (body.page.asOf !== undefined && (!Number.isSafeInteger(body.page.asOf) ||
      body.page.asOf < 0 || body.page.asOf > Math.floor(Date.now() / 1000))) ||
    !orderWindow(body.from, body.to, body.page.window ?? 0,
      (body.page.asOf ?? Math.floor(Date.now() / 1000)) * 1000) ||
    (body.page.cursor !== undefined && (typeof body.page.cursor !== 'string' || body.page.cursor.length > 2048)))) {
    return reply({ status: 'invalid_period' }, 400)
  }
  if (body.kind === 'stock' && (!Number.isSafeInteger(body.offset) || body.offset < 0)) {
    return reply({ status: 'invalid_request' }, 400)
  }
  try {
    const accessToken = await getShopeeAccessToken(shopId)
    const shop = { shopId, accessToken }
    const result = body.kind === 'orders'
      ? await readOrders(config, shop, body) : await readStock(config, shop, body.offset)
    return reply({ status: 'ok', ...result })
  } catch (error) {
    if (error?.message === 'Shopee reauthorization required') return reply({ status: 'reauthorize' }, 409)
    return reply({ status: 'read_failed', ...(error?.shopeeCode ? { code: error.shopeeCode } : {}) }, 502)
  }
}
