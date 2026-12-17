import { NextResponse } from 'next/server'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, signedUrl } from '@/lib/shopee/client'

export const runtime = 'nodejs'

const hosts = [
  'https://partner.test-stable.shopeemobile.com',
  'https://openplatform.sandbox.test-stable.shopee.sg'
]
const knownErrors = new Set(['error_sign', 'error_auth', 'error_param', 'invalid_partner_id',
  'error_partner_key_expired', 'source_ip_undeclared', 'error_api_permission',
  'error_api_call_restricted', 'error_rate_limit', 'error_network', 'error_server'])

export async function POST(request) {
  if (!await shopeeAdmin()) return NextResponse.json({ error: 'Admin required' }, { status: 403 })
  let config
  try { config = shopeeConfig() } catch {
    return NextResponse.json({ error: 'Configuration incomplete' }, { status: 503 })
  }
  if (request.headers.get('origin') !== new URL(config.redirectUrl).origin ||
      config.baseUrl === 'https://partner.shopeemobile.com') {
    return NextResponse.json({ error: 'Sandbox and valid origin required' }, { status: 403 })
  }
  const results = await Promise.all(hosts.map(async baseUrl => {
    try {
      const url = signedUrl({ ...config, baseUrl }, '/api/v2/public/get_shops_by_partner')
      url.searchParams.set('page_no', '1')
      url.searchParams.set('page_size', '1')
      const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) })
      const data = await response.json()
      const result = data.error ? (knownErrors.has(data.error) ? data.error : 'api_error')
        : response.ok ? 'ok' : 'http_error'
      return { host: new URL(baseUrl).hostname, result, httpStatus: response.status }
    } catch {
      return { host: new URL(baseUrl).hostname, result: 'network_or_response_error' }
    }
  }))
  return NextResponse.json({ results }, { headers: { 'Cache-Control': 'no-store' } })
}
