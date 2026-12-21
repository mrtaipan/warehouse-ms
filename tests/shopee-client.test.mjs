import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { encryptToken, decryptToken, shopeeEnvironment, signedUrl } from '../lib/shopee/client.js'

test('Shopee connections are scoped to the selected API environment', () => {
  assert.equal(shopeeEnvironment({ baseUrl: 'https://partner.shopeemobile.com' }), 'live')
  assert.equal(shopeeEnvironment({ baseUrl: 'https://openplatform.sandbox.test-stable.shopee.sg' }), 'sandbox')
})

test('Shopee tokens are authenticated and encrypted', () => {
  const key = randomBytes(32).toString('hex')
  const token = 'test-token'
  const encrypted = encryptToken(token, key)
  assert.notEqual(encrypted, token)
  assert.equal(decryptToken(encrypted, key), token)
  assert.throws(() => decryptToken(encrypted, randomBytes(32).toString('hex')))
})

test('shop signature includes token and shop ID', () => {
  const config = { partnerId: '123', partnerKey: 'test-key', baseUrl: 'https://partner.shopeemobile.com' }
  const path = '/api/v2/shop/get_shop_info'
  const url = signedUrl(config, path, { accessToken: 'token', shopId: '456' })
  const timestamp = url.searchParams.get('timestamp')
  const expected = createHmac('sha256', config.partnerKey)
    .update('123' + path + timestamp + 'token456').digest('hex')
  assert.equal(url.searchParams.get('sign'), expected)
})
