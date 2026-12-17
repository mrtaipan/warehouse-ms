export function isHeadquarterGroup(group = '') {
  const normalized = String(group || '').trim().toUpperCase()
  return normalized === 'HQ' || normalized.includes('HEAD')
}

export function getDefaultPaymentTarget(group = '') {
  if (isHeadquarterGroup(group)) return null
  return String(group || '').trim().toUpperCase().includes('ARK') ? 'ARKLINE' : 'MOB'
}
