export function tokenExpiresAt(expireIn, now = Date.now()) {
  if (!Number.isSafeInteger(expireIn) || expireIn <= 0) throw new Error('Invalid token expiry')
  // Shopee responses can contain a duration in seconds or an epoch timestamp.
  const expires = expireIn >= 1_000_000_000 ? expireIn * 1000 : now + expireIn * 1000
  if (expires <= now || expires > now + 7 * 86400_000) throw new Error('Invalid token expiry')
  return new Date(expires).toISOString()
}

export function tokenNeedsRefresh(expiresAt, now = Date.now()) {
  const expires = Date.parse(expiresAt)
  // Treat old, implausibly distant expiry dates as needing a refresh too.
  return !Number.isFinite(expires) || expires <= now + 5 * 60_000 || expires > now + 7 * 86400_000
}
