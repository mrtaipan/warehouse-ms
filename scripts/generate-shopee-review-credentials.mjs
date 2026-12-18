import { randomBytes, scryptSync } from 'node:crypto'

const password = randomBytes(24).toString('base64url')
const salt = randomBytes(16)
const hash = scryptSync(password, salt, 64)

process.stdout.write(`Username: shopee-reviewer\nPassword: ${password}\n`)
process.stdout.write(`SHOPEE_REVIEW_PASSWORD_HASH=${salt.toString('hex')}:${hash.toString('hex')}\n`)
process.stdout.write(`SHOPEE_REVIEW_SESSION_SECRET=${randomBytes(32).toString('hex')}\n`)
