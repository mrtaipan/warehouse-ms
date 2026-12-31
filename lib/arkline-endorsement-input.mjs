export function phoneSuffix(value) {
  return String(value || '').trim().replace(/^\+?62/, '').replace(/\D/g, '').replace(/^0+/, '')
}

export function normalizeEndorsementField(key, value) {
  if (['recipient', 'address', 'account', 'bank'].includes(key)) return value.toUpperCase()
  if (key === 'username') return value.toLowerCase()
  if (key === 'accountNumber') return value.replace(/\D/g, '')
  if (key === 'phone') return phoneSuffix(value)
  return value
}

export function endorsementUsernameSuggestions(records) {
  return [...new Set(records.map(row => String(row.username || '').trim().replace(/^@+/, '').toLowerCase()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .map(username => `@${username}`)
}

export function buildDeliverableQuantities(quantities) {
  const entries = []
  for (const [id, value] of Object.entries(quantities)) {
    if (value === '' || Number(value) === 0) continue
    if (!/^\d+$/.test(String(value)) || !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 2147483647) throw new Error('Deliverable quantities must be positive whole numbers.')
    entries.push({ deliverable_id: id, qty: Number(value) })
  }
  if (!entries.length) throw new Error('Enter a quantity for at least one deliverable.')
  return entries
}
