import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeEnvironment, signedUrl, shopeeRequest, encryptToken } from '@/lib/shopee/client'
import { tokenExpiresAt } from '@/lib/shopee/token-expiry.mjs'
import { createAdminClient } from '@/utils/supabase/admin'

export const runtime = 'nodejs'

export async function GET(request) {
  const page = new URL('/dashboard/integrations/shopee', request.url)
  const finish = status => {
    page.searchParams.set('status', status)
    const response = NextResponse.redirect(page)
    response.cookies.set('shopee_oauth_state', '', { path: '/api/shopee', maxAge: 0, secure: true, httpOnly: true })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
  const user = await shopeeAdmin()
  if (!user) return finish('unauthorized')
  const params = new URL(request.url).searchParams
  const state = params.get('state') || ''
  const cookie = request.cookies.get('shopee_oauth_state')?.value || ''
  const code = params.get('code')
  const shopId = params.get('shop_id') || ''
  if (!/^[a-f0-9]{64}$/.test(state) || !/^[a-f0-9]{64}$/.test(cookie) ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(cookie)) || !code || !/^\d+$/.test(shopId) ||
    !Number.isSafeInteger(Number(shopId))) return finish('invalid_callback')
  let stage = 'token'
  try {
    const config = shopeeConfig()
    const tokens = await shopeeRequest(signedUrl(config, '/api/v2/auth/token/get'), {
      partner_id: Number(config.partnerId), shop_id: Number(shopId), code })
    if (!tokens.access_token || !tokens.refresh_token || !Number.isFinite(tokens.expire_in)) {
      return finish('token_response_invalid')
    }
    stage = 'shop'
    const shop = await shopeeRequest(signedUrl(config, '/api/v2/shop/get_shop_info', {
      accessToken: tokens.access_token, shopId }))
    stage = 'storage'
    const { error } = await createAdminClient().from('shopee_connections').upsert({
      environment: shopeeEnvironment(config),
      shop_id: shopId, shop_name: shop.shop_name || null,
      access_token_encrypted: encryptToken(tokens.access_token, config.encryptionKey),
      refresh_token_encrypted: encryptToken(tokens.refresh_token, config.encryptionKey),
      expires_at: tokenExpiresAt(tokens.expire_in),
      refresh_state: null, refresh_attempt_id: null, refresh_started_at: null,
      connected_by: user.id, updated_at: new Date().toISOString()
    }, { onConflict: 'environment,shop_id' })
    if (error) return finish('storage_failed')
    return finish('connected')
  } catch (error) {
    const code = error?.shopeeCode || 'request_failed'
    return finish(stage + '_' + code)
  }
}
