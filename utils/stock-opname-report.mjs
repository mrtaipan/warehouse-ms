const number = (value) => Number(value) || 0
const add = (target, row) => {
  const delta = number(row.variance_qty)
  target.variance += delta
  target.added += Math.max(delta, 0)
  target.removed += Math.max(-delta, 0)
}
const totals = () => ({ variance: 0, added: 0, removed: 0 })

export function groupStockOpnameReport(rows) {
  const models = new Map()
  for (const row of rows) {
    const sku = String(row.sku_id || '').trim()
    const name = String(row.item_name || '').trim()
    const key = sku ? `sku:${sku.toUpperCase()}` : `name:${name.toUpperCase()}`
    if (!models.has(key)) models.set(key, { key, sku, name, ...totals(), sizes: new Map() })
    const model = models.get(key)
    const size = String(row.size || '').trim().toUpperCase()
    if (!model.sizes.has(size)) model.sizes.set(size, { size, ...totals(), sessions: new Map() })
    const sizeGroup = model.sizes.get(size)
    const sessionKey = String(row.session_id)
    if (!sizeGroup.sessions.has(sessionKey)) {
      sizeGroup.sessions.set(sessionKey, { id: row.session_id, postedAt: row.posted_at, ...totals(), rows: [] })
    }
    const session = sizeGroup.sessions.get(sessionKey)
    session.rows.push(row)
    add(model, row)
    add(sizeGroup, row)
    add(session, row)
  }
  const sizeOrder = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
  const rank = (size) => sizeOrder.includes(size) ? sizeOrder.indexOf(size) : sizeOrder.length
  return [...models.values()].sort((a, b) => (a.sku || a.name).localeCompare(b.sku || b.name, undefined, { numeric: true }))
    .map((model) => ({ ...model, sizes: [...model.sizes.values()]
      .sort((a, b) => rank(a.size) - rank(b.size) || a.size.localeCompare(b.size, undefined, { numeric: true }))
      .map((size) => ({ ...size, sessions: [...size.sessions.values()]
        .sort((a, b) => new Date(b.postedAt) - new Date(a.postedAt) || Number(b.id) - Number(a.id)) })) }))
}
