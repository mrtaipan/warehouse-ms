import { randomUUID } from 'node:crypto'
import { createAdminClient } from '@/utils/supabase/admin'
import { shopeeConfig, shopeeEnvironment, signedUrl, shopeeRequest, encryptToken, decryptToken } from './client'
import { tokenExpiresAt, tokenNeedsRefresh } from './token-expiry.mjs'

const columns = 'shop_id, access_token_encrypted, refresh_token_encrypted, expires_at, updated_at, refresh_state, refresh_attempt_id, refresh_started_at'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export async function getShopeeAccessToken(shopId) {
  const config = shopeeConfig()
  const environment = shopeeEnvironment(config)
  const db = createAdminClient()
  const table = () => db.from('shopee_connections')
  const attemptId = randomUUID()
  const deadline = Date.now() + 18000

  for (;;) {
    const { data: row, error } = await table().select(columns)
      .eq('environment', environment).eq('shop_id', shopId).single()
    if (error || !row) throw new Error('Shopee connection unavailable')
    if (row.refresh_state === 'reauthorize') throw new Error('Shopee reauthorization required')
    if (row.refresh_state === 'refreshing') {
      if (Date.now() - Date.parse(row.refresh_started_at) > 90000) {
        await table().update({ refresh_state: 'reauthorize' })
          .eq('environment', environment).eq('shop_id', shopId)
          .eq('refresh_attempt_id', row.refresh_attempt_id).eq('refresh_state', 'refreshing')
        throw new Error('Shopee reauthorization required')
      }
      if (Date.now() >= deadline) throw new Error('Shopee token refresh in progress')
      await pause(400)
      continue
    }
    if (!tokenNeedsRefresh(row.expires_at)) {
      return decryptToken(row.access_token_encrypted, config.encryptionKey)
    }

    const started = new Date().toISOString()
    const { data: claimed, error: claimError } = await table().update({
      refresh_state: 'refreshing', refresh_attempt_id: attemptId, refresh_started_at: started,
      updated_at: started
    }).eq('environment', environment).eq('shop_id', shopId)
      .eq('updated_at', row.updated_at).is('refresh_state', null).select('shop_id')
    if (claimError) throw new Error('Shopee token refresh unavailable')
    if (!claimed?.length) {
      if (Date.now() >= deadline) throw new Error('Shopee token refresh in progress')
      await pause(200)
      continue
    }

    const finishAttempt = values => table().update(values)
      .eq('environment', environment).eq('shop_id', shopId)
      .eq('refresh_attempt_id', attemptId).eq('refresh_state', 'refreshing').select('shop_id')
    let refreshToken
    try {
      refreshToken = decryptToken(row.refresh_token_encrypted, config.encryptionKey)
    } catch {
      await finishAttempt({ refresh_state: 'reauthorize' })
      throw new Error('Shopee reauthorization required')
    }

    let tokens
    try {
      tokens = await shopeeRequest(signedUrl(config, '/api/v2/auth/access_token/get'), {
        partner_id: Number(config.partnerId), shop_id: Number(shopId), refresh_token: refreshToken
      })
    } catch (error) {
      // A missing response may mean the single-use refresh token was consumed.
      const retryable = ['error_sign', 'error_param', 'error_partner_key_expired',
        'error_ip_whitelist', 'error_rate_limit'].includes(error?.shopeeCode)
      const reauthorize = !retryable
      await finishAttempt({ refresh_state: reauthorize ? 'reauthorize' : null,
        refresh_attempt_id: null, refresh_started_at: null, updated_at: new Date().toISOString() })
      throw new Error(reauthorize ? 'Shopee reauthorization required' : 'Shopee token refresh failed')
    }
    if (!tokens.access_token || !tokens.refresh_token) {
      await finishAttempt({ refresh_state: 'reauthorize' })
      throw new Error('Shopee reauthorization required')
    }

    let values
    try {
      values = {
        access_token_encrypted: encryptToken(tokens.access_token, config.encryptionKey),
        refresh_token_encrypted: encryptToken(tokens.refresh_token, config.encryptionKey),
        expires_at: tokenExpiresAt(tokens.expire_in),
        refresh_state: null, refresh_attempt_id: null, refresh_started_at: null,
        updated_at: new Date().toISOString()
      }
    } catch {
      await finishAttempt({ refresh_state: 'reauthorize' })
      throw new Error('Shopee reauthorization required')
    }
    for (let retry = 0; retry < 3; retry++) {
      const { data: saved, error: saveError } = await finishAttempt(values)
      if (!saveError) {
        if (!saved?.length) throw new Error('Shopee connection changed during refresh')
        return tokens.access_token
      }
      await pause(200 * (retry + 1))
    }
    // Do not reuse a refresh token after Shopee may have rotated it.
    await finishAttempt({ refresh_state: 'reauthorize' })
    throw new Error('Shopee token could not be saved')
  }
}
