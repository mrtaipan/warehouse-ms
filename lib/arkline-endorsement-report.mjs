export function endorsementDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const part = type => parts.find(item => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function endorsementPayments(record) {
  if (Array.isArray(record.payments)) return record.payments
  return record.payment ? [record.payment] : []
}

export function endorsementPaymentSummary(record) {
  const feeCents = Math.round(Number(record.endorsement_fee || 0) * 100)
  let submittedCents = 0
  let paidCents = 0
  for (const payment of endorsementPayments(record)) {
    const cents = Math.round(Number(payment.amount || 0) * 100)
    if (payment.status === 'PAID') paidCents += cents
    else if (['SUBMITTED', 'APPROVED'].includes(payment.status)) submittedCents += cents
  }
  return {
    fee: feeCents / 100,
    submitted: submittedCents / 100,
    paid: paidCents / 100,
    remaining: Math.max(feeCents - submittedCents - paidCents, 0) / 100,
  }
}

export function filterFeaturedCategories(products, catalog, category = '', procurement = '') {
  const normalized = catalog.map(product => ({ ...product, sku: String(product.sku || '').trim().toUpperCase(), category: String(product.category || '').trim().toUpperCase(), procurementCategory: String(product.procurementCategory || '').trim().toUpperCase() }))
  const bySku = new Map(normalized.map(product => [product.sku, product]))
  const sorted = values => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
  return {
    categories: sorted(normalized.map(product => product.category)),
    procurementCategories: sorted(normalized.filter(product => !category || product.category === category).map(product => product.procurementCategory)),
    products: products.filter(product => {
      const metadata = bySku.get(String(product.sku || '').trim().toUpperCase())
      return (!category || metadata?.category === category) && (!procurement || metadata?.procurementCategory === procurement)
    }),
  }
}

export function buildContentDeliverableReport(records, search = '') {
  const groups = new Map()
  for (const record of records) {
    const quantities = new Map()
    for (const entry of record.deliverable_entries || []) {
      const code = String(entry.type?.code || '').trim().toUpperCase()
      const qty = Number(entry.qty)
      if (!code || !Number.isInteger(qty) || qty <= 0) continue
      const group = groups.get(code) || { code, name: entry.type?.name || code, frequency: 0, feeCents: 0 }
      group.frequency += qty
      groups.set(code, group)
      quantities.set(code, (quantities.get(code) || 0) + qty)
    }
    const total = [...quantities.values()].reduce((sum, qty) => sum + qty, 0)
    if (!total) continue
    const fee = Number(record.endorsement_fee || 0)
    const cents = Number.isFinite(fee) ? Math.max(0, Math.round(fee * 100)) : 0
    // Allocate each registration once; distribute rounding cents deterministically.
    const allocations = [...quantities].map(([code, qty]) => {
      const exact = cents * (qty / total)
      return { code, cents: Math.floor(exact), remainder: exact - Math.floor(exact) }
    }).sort((a, b) => b.remainder - a.remainder || a.code.localeCompare(b.code))
    const remaining = cents - allocations.reduce((sum, item) => sum + item.cents, 0)
    for (let index = 0; index < remaining; index += 1) allocations[index].cents += 1
    for (const allocation of allocations) groups.get(allocation.code).feeCents += allocation.cents
  }
  const query = search.trim().toLowerCase()
  return [...groups.values()]
    .map(({ feeCents, ...group }) => ({ ...group, allocatedFee: feeCents / 100 }))
    .filter(group => `${group.code} ${group.name}`.toLowerCase().includes(query))
    .sort((a, b) => b.frequency - a.frequency || a.code.localeCompare(b.code))
}

function allocateProductFee(items, fee) {
  const weights = new Map()
  for (const item of items) weights.set(item.sku, (weights.get(item.sku) || 0) + Math.round(Number(item.qty || 0) * Number(item.unit_value || 0) * 100))
  const total = [...weights.values()].reduce((sum, value) => sum + value, 0)
  if (total <= 0) return new Map()
  const cents = Math.round(Number(fee || 0) * 100)
  const allocations = [...weights].map(([sku, weight]) => {
    const exact = cents * (weight / total)
    return { sku, cents: Math.floor(exact), remainder: exact - Math.floor(exact) }
  }).sort((a, b) => b.remainder - a.remainder || a.sku.localeCompare(b.sku))
  const remaining = cents - allocations.reduce((sum, row) => sum + row.cents, 0)
  for (let index = 0; index < remaining; index += 1) allocations[index].cents += 1
  return new Map(allocations.map(row => [row.sku, row.cents / 100]))
}

export function buildEndorsementReport(records, from = '', to = '') {
  const filtered = records.filter(row => {
    const date = endorsementDate(row.created_at)
    return date && (!from || date >= from) && (!to || date <= to)
  })
  const groups = new Map()
  const partners = new Map()
  let unallocatedFee = 0
  for (const row of filtered) {
    const allocations = allocateProductFee(row.items || [], row.endorsement_fee)
    if (!allocations.size) unallocatedFee += Number(row.endorsement_fee || 0)
    const username = String(row.username || '').trim().replace(/^@+/, '').toLowerCase()
    const partnerKey = username || `unassigned:${row.id}`
    const partner = partners.get(partnerKey) || { key: partnerKey, username: username ? `@${username}` : 'No username', names: new Set(), frequency: 0, fee: 0, productValue: 0, quantity: 0, latestDate: '' }
    partner.names.add(row.recipient_name || '')
    partner.frequency += 1
    partner.fee += Number(row.endorsement_fee || 0)
    partner.productValue += (row.items || []).reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.unit_value || 0), 0)
    partner.quantity += (row.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
    const registered = endorsementDate(row.created_at)
    if (registered > partner.latestDate) partner.latestDate = registered
    partners.set(partnerKey, partner)
    for (const item of row.items || []) {
      const group = groups.get(item.sku) || { sku: item.sku, name: item.product_name, qty: 0, productValue: 0, allocatedFee: 0, registrations: new Set(), recipients: new Set() }
      if (!group.registrations.has(row.id)) group.allocatedFee += allocations.get(item.sku) || 0
      group.qty += Number(item.qty || 0)
      group.productValue += Number(item.qty || 0) * Number(item.unit_value || 0)
      group.registrations.add(row.id)
      group.recipients.add(row.username || row.recipient_name)
      groups.set(item.sku, group)
    }
  }
  return {
    records: filtered,
    unallocatedFee,
    products: [...groups.values()].map(product => ({ ...product, allocatedFee: Math.round(product.allocatedFee * 100) / 100, totalValue: Math.round((product.productValue + product.allocatedFee) * 100) / 100 })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
    partners: [...partners.values()].map(partner => ({ ...partner, totalValue: partner.fee + partner.productValue })).sort((a, b) => b.frequency - a.frequency || b.totalValue - a.totalValue || a.username.localeCompare(b.username)),
  }
}
