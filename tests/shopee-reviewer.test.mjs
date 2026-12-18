import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import test from 'node:test'
import { reviewerConfigured, reviewerPasswordValid, reviewerSession, reviewerSessionValid } from '../lib/shopee/reviewer.js'

test('reviewer session requires configured credentials and rejects tampering', () => {
  const originalHash = process.env.SHOPEE_REVIEW_PASSWORD_HASH
  const originalSecret = process.env.SHOPEE_REVIEW_SESSION_SECRET
  try {
    delete process.env.SHOPEE_REVIEW_PASSWORD_HASH
    delete process.env.SHOPEE_REVIEW_SESSION_SECRET
    assert.equal(reviewerConfigured(), false)
    assert.equal(reviewerPasswordValid('shopee-reviewer', 'password'), false)
    assert.equal(reviewerSession(), null)

    const salt = randomBytes(16)
    const password = 'test-reviewer-password'
    process.env.SHOPEE_REVIEW_PASSWORD_HASH = `${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
    process.env.SHOPEE_REVIEW_SESSION_SECRET = randomBytes(32).toString('hex')
    assert.equal(reviewerConfigured(), true)
    assert.equal(reviewerPasswordValid('shopee-reviewer', password), true)
    assert.equal(reviewerPasswordValid('admin', password), false)
    assert.equal(reviewerPasswordValid('shopee-reviewer', 'wrong'), false)
    const session = reviewerSession()
    assert.equal(reviewerSessionValid(session.value), true)
    assert.equal(reviewerSessionValid(session.value.slice(0, -1) + (session.value.endsWith('0') ? '1' : '0')), false)
    process.env.SHOPEE_REVIEW_SESSION_SECRET = randomBytes(32).toString('hex')
    assert.equal(reviewerSessionValid(session.value), false)
  } finally {
    if (originalHash === undefined) delete process.env.SHOPEE_REVIEW_PASSWORD_HASH
    else process.env.SHOPEE_REVIEW_PASSWORD_HASH = originalHash
    if (originalSecret === undefined) delete process.env.SHOPEE_REVIEW_SESSION_SECRET
    else process.env.SHOPEE_REVIEW_SESSION_SECRET = originalSecret
  }
})
