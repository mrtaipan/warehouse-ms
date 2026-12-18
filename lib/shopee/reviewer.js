import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto'

export const REVIEWER_COOKIE = 'shopee_review_session'
export const REVIEWER_USERNAME = 'shopee-reviewer'
const SESSION_SECONDS = 7 * 24 * 60 * 60

function credentials() {
  const [salt, hash] = String(process.env.SHOPEE_REVIEW_PASSWORD_HASH || '').split(':')
  const secret = process.env.SHOPEE_REVIEW_SESSION_SECRET || ''
  if (!/^[a-f0-9]{32}$/i.test(salt || '') || !/^[a-f0-9]{128}$/i.test(hash || '') ||
    !/^[a-f0-9]{64}$/i.test(secret)) return null
  return { salt, hash, secret }
}

export function reviewerConfigured() {
  return Boolean(credentials())
}

export function reviewerPasswordValid(username, password) {
  const config = credentials()
  if (!config || username !== REVIEWER_USERNAME || typeof password !== 'string' || password.length > 256) return false
  const expected = Buffer.from(config.hash, 'hex')
  const actual = scryptSync(password, Buffer.from(config.salt, 'hex'), 64)
  return timingSafeEqual(expected, actual)
}

export function reviewerSession() {
  const config = credentials()
  if (!config) return null
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS
  const payload = `v1.${expires}`
  const signature = createHmac('sha256', Buffer.from(config.secret, 'hex')).update(payload).digest('hex')
  return { value: `${payload}.${signature}`, maxAge: SESSION_SECONDS }
}

export function reviewerSessionValid(value) {
  const config = credentials()
  const match = typeof value === 'string' && /^v1\.(\d+)\.([a-f0-9]{64})$/.exec(value)
  if (!config || !match) return false
  const expires = Number(match[1])
  if (!Number.isSafeInteger(expires) || expires <= Math.floor(Date.now() / 1000) ||
    expires > Math.floor(Date.now() / 1000) + SESSION_SECONDS) return false
  const expected = createHmac('sha256', Buffer.from(config.secret, 'hex'))
    .update(`v1.${match[1]}`).digest()
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex'))
}
