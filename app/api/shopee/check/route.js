import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, signedUrl, shopeeRequest } from '@/lib/shopee/client'
import { getShopeeAccessToken } from '@/lib/shopee/tokens'

export const runtime = 'nodejs'

export async function POST(request) {
  const reply = (body, status = 200) => NextResponse.json(body, {
    status, headers: { 'Cache-Control': 'no-store' }
  })
  if (!await shopeeAdmin()) return reply({ status: 'unauthorized' }, 403)
  let config
  try { config = shopeeConfig() } catch { return reply({ status: 'configuration_error' }, 503) }
  if (request.headers.get('origin') !== new URL(config.redirectUrl).origin) {
    return reply({ status: 'unauthorized' }, 403)
  }
  const body = await request.json().catch(() => ({}))
  const shopId = String(body.shopId || '')
  if (!/^\d+$/.test(shopId) || !Number.isSafeInteger(Number(shopId))) {
    return reply({ status: 'invalid_shop' }, 400)
  }
  try {
    const accessToken = await getShopeeAccessToken(shopId)
    await shopeeRequest(signedUrl(config, '/api/v2/shop/get_shop_info', { accessToken, shopId }))
    return reply({ status: 'connected' })
  } catch (error) {
    const status = error?.message === 'Shopee reauthorization required' ? 'reauthorize' : 'check_failed'
    return reply({ status }, 502)
  }
}
