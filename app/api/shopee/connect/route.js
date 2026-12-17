import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, signedUrl } from '@/lib/shopee/client'

export const runtime = 'nodejs'

export async function POST(request) {
  const user = await shopeeAdmin()
  if (!user) return NextResponse.json({ error: 'Admin required' }, { status: 403 })
  let config
  try { config = shopeeConfig() } catch {
    return NextResponse.json({ error: 'Shopee configuration incomplete' }, { status: 503 })
  }
  if (request.headers.get('origin') !== new URL(config.redirectUrl).origin) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
  }
  const state = randomBytes(32).toString('hex')
  const callback = new URL(config.redirectUrl)
  callback.searchParams.set('state', state)
  const url = signedUrl(config, '/api/v2/shop/auth_partner')
  url.searchParams.set('redirect', callback.toString())
  const response = NextResponse.redirect(url, 303)
  response.cookies.set('shopee_oauth_state', state, { httpOnly: true, secure: true,
    sameSite: 'lax', path: '/api/shopee', maxAge: 600 })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
