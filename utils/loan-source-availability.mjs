import { canonicalStockSize } from '../app/dashboard/storage/stock-sizes.js'

const skuKey = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

export function availableLoanStorageRows(rows) {
  const balances = new Map()
  const keyFor = (row) => [
    row.rack_location_id,
    skuKey(row.sku_id || row.source_variant_code),
    canonicalStockSize(row.size),
  ].join('|')

  for (const row of rows) {
    const key = keyFor(row)
    balances.set(key, (balances.get(key) || 0) + Number(row.qty || 0))
  }

  return rows.flatMap((row) => {
    if (Number(row.qty || 0) <= 0) return []
    const key = keyFor(row)
    const availableQty = Math.min(Number(row.qty), Math.max(0, balances.get(key) || 0))
    balances.set(key, (balances.get(key) || 0) - availableQty)
    return availableQty > 0 ? [{ ...row, availableQty }] : []
  })
}
