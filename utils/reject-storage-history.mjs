import { compareRejectSizes } from './reject-storage-selection.mjs'

const normalize = (value) => String(value ?? '').trim().toUpperCase()

export function groupRejectStorageHistory(rows, items, sourceType, filters = {}) {
  const column = sourceType === 'ARKLINE' ? 'arkline_line_id' : 'regular_reject_id'
  const byId = new Map(items.map((item) => [String(item.id), item]))
  const groups = new Map()
  const query = normalize(filters.search)

  for (const row of rows) {
    if (row[column] == null) continue
    const item = byId.get(String(row[column]))
    const size = normalize(item?.size) || 'No size'
    if (filters.size && normalize(filters.size) !== normalize(size)) continue
    if (filters.source && normalize(filters.source) !== normalize(item?.sourceType)) continue
    if (filters.category && (filters.category === '__uncategorized__' ? Boolean(normalize(item?.categoryName)) : normalize(filters.category) !== normalize(item?.categoryName))) continue
    if (query && ![
      item?.name, item?.sku, item?.koli, item?.size, item?.grade, item?.categoryName,
      item?.sourceType, item?.poId, row.reason, row.destination, row.released_by,
    ].some((value) => normalize(value).includes(query))) continue

    const name = item?.name || 'Unknown product'
    const sku = item?.sku || ''
    const key = item?.productKey || normalize(sku || name)
    const group = groups.get(key) || { key, name, sku, qty: 0, sizes: new Map() }
    const sizeGroup = group.sizes.get(size) || { size, qty: 0, entries: [] }
    const qty = Number(row.qty) || 0
    group.qty += qty
    sizeGroup.qty += qty
    sizeGroup.entries.push({ ...row, koli: item?.koli || '-', sourceType: item?.sourceType || '' })
    group.sizes.set(size, sizeGroup)
    groups.set(key, group)
  }

  return Array.from(groups.values()).map((group) => ({
    ...group,
    sizes: Array.from(group.sizes.values()).sort((a, b) => compareRejectSizes(a.size, b.size)),
  })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.sku.localeCompare(b.sku))
}
