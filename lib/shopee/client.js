import { createHmac, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export function shopeeConfigIssues() {
  const issues = []
  const check = (name, valid) => {
    if (!process.env[name]) issues.push({ name, reason: 'missing' })
    else if (!valid(process.env[name])) issues.push({ name, reason: 'invalid' })
  }
  check('SHOPEE_PARTNER_ID', value => /^\d+$/.test(value))
  check('SHOPEE_PARTNER_KEY', value => !!value.trim() && value === value.trim())
  check('SHOPEE_TOKEN_ENCRYPTION_KEY', value => /^[a-fA-F0-9]{64}$/.test(value))
  check('SHOPEE_API_BASE_URL', value => [
    'https://partner.test-stable.shopeemobile.com', 'https://partner.shopeemobile.com',
    'https://openplatform.sandbox.test-stable.shopee.sg'
  ].includes(value.replace(/\/$/, '')))
  check('SHOPEE_REDIRECT_URL', value => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && url.pathname === '/api/shopee/callback' && !url.search && !url.hash
    } catch { return false }
  })
  return issues
}

export function shopeeConfig() {
  const { SHOPEE_PARTNER_ID: partnerId, SHOPEE_PARTNER_KEY: partnerKey,
    SHOPEE_API_BASE_URL: baseUrl, SHOPEE_REDIRECT_URL: redirectUrl,
    SHOPEE_TOKEN_ENCRYPTION_KEY: encryptionKey } = process.env
  if (shopeeConfigIssues().length) throw new Error('Shopee configuration incomplete')
  const host = new URL(baseUrl)
  const callback = new URL(redirectUrl)
  if (!['https://partner.test-stable.shopeemobile.com', 'https://partner.shopeemobile.com',
    'https://openplatform.sandbox.test-stable.shopee.sg'].includes(host.origin) ||
    host.pathname !== '/' || callback.protocol !== 'https:' ||
    callback.pathname !== '/api/shopee/callback' || callback.search || callback.hash) {
    throw new Error('Invalid Shopee configuration')
  }
  return { partnerId, partnerKey, baseUrl: host.origin, redirectUrl, encryptionKey }
}

export function shopeeEnvironment(config) {
  return config.baseUrl === 'https://partner.shopeemobile.com' ? 'live' : 'sandbox'
}

export function signedUrl(config, path, shop = null) {
  const timestamp = Math.floor(Date.now() / 1000)
  const base = config.partnerId + path + timestamp + (shop ? shop.accessToken + shop.shopId : '')
  const sign = createHmac('sha256', config.partnerKey).update(base).digest('hex')
  const url = new URL(path, config.baseUrl)
  for (const [key, value] of Object.entries({ partner_id: config.partnerId, timestamp, sign,
    ...(shop ? { access_token: shop.accessToken, shop_id: shop.shopId } : {}) })) {
    url.searchParams.set(key, String(value))
  }
  return url
}

export async function shopeeRequest(url, body) {
  let response, data
  try {
    response = await fetch(url, { method: body ? 'POST' : 'GET',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      cache: 'no-store', signal: AbortSignal.timeout(15000) })
  } catch {
    throw Object.assign(new Error('Shopee connection failed'), { shopeeCode: 'error_network' })
  }
  try { data = await response.json() } catch {
    throw Object.assign(new Error('Invalid Shopee response'), { shopeeCode: 'invalid_response' })
  }
  if (!response.ok || data.error) {
    const error = new Error('Shopee API request failed')
    const safeCodes = ['error_sign', 'error_auth', 'error_param', 'invalid_partner_id',
      'error_partner_key_expired', 'error_access_token_expired', 'invalid_code',
      'error_ip_whitelist', 'error_rate_limit', 'source_ip_undeclared', 'error_api_permission',
      'error_api_call_restricted', 'error_network', 'error_server']
    error.shopeeCode = safeCodes.includes(data.error) ? data.error : response.ok ? 'api_error' : 'error_http'
    throw error
  }
  return data
}

export function encryptToken(value, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64')).join('.')
}

export function decryptToken(value, key) {
  const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}
