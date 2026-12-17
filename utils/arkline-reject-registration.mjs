export function getEligibleRejectSources(options, qty) {
  const requestedQty = Number(qty)
  return options.filter((option) => option.qty > 0 && (!Number.isInteger(requestedQty) || requestedQty <= 0 || option.qty >= requestedQty))
}

export function groupShelvingRejectSources(rows) {
  const locations = new Map()
  for (const row of rows) {
    const rackId = row.rack_location_id
    if (rackId == null) continue
    const qty = Number(row.qty || 0)
    const existing = locations.get(rackId)
    if (existing) {
      existing.qty += qty
      if (qty > existing.representativeQty) {
        existing.id = String(row.id)
        existing.representativeQty = qty
      }
      continue
    }
    locations.set(rackId, {
      id: String(row.id),
      qty,
      representativeQty: qty,
      label: [row.rack_location?.location_id, row.rack_location?.location_code, row.rack_location?.sub_location].filter(Boolean).join(' / '),
    })
  }
  return [...locations.values()].map(({ representativeQty, ...option }) => option)
}

export function formatRejectStorageSource(value, inventorySource, stockAppliedAt, sourceLocationLabel) {
  const normalized = String(value || 'QC_REJECT').toUpperCase()
  if (normalized === 'DELIVERY_REJECT') return 'Delivery Reject'
  if (normalized === 'LOAN_RE_QC') return 'Peminjaman Re-QC'
  if (normalized === 'PACKING_REJECT') {
    if (inventorySource === 'SHELVING') {
      if (!stockAppliedAt) return 'Packing Reject (Unregistered)'
      const location = String(sourceLocationLabel || '').replace(/^SHELVING\s*\/\s*/i, '').trim()
      return location ? `Packing Reject (Shelving: ${location.split('/').map((part) => part.trim()).filter(Boolean).join('/')})` : 'Packing Reject (Shelving)'
    }
    if (inventorySource === 'PALLET_RESTOCK') return 'Packing Reject (Restock Pallet)'
    if (inventorySource === 'OTHER') return 'Packing Reject (Other)'
    return 'Packing Reject (Unregistered)'
  }
  return 'QC Reject'
}

export function getRejectStorageGroupKey(line) {
  const normalize = (value) => String(value || '').trim().toUpperCase()
  return JSON.stringify([
    normalize(line.sourceType || 'QC_REJECT'),
    normalize(line.grade),
    normalize(line.reasonId || line.reasonName),
    normalize(line.inventorySource),
    Boolean(line.stockAppliedAt),
    normalize(line.sourceLocationLabel),
  ])
}

export function getJakartaDayRange(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null
  const start = new Date(`${date}T00:00:00+07:00`)
  if (Number.isNaN(start.getTime())) return null
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + 86_400_000).toISOString(),
  }
}

export function requiresRejectSourceChoice(options, inventorySource) {
  if (options.length <= 1) return false
  return inventorySource !== 'SHELVING' || options.some((option) => option.label !== options[0].label)
}

export function resolveRejectSource(options, inventorySource, sourceId) {
  if (sourceId) {
    const selected = options.find((option) => option.id === sourceId)
    if (selected) return selected
  }
  if (requiresRejectSourceChoice(options, inventorySource)) return null
  return options[0] || null
}
