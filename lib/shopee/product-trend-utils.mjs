import { dateRangeDays } from './order-cache-utils.mjs'

const bucketFor = (date, period) => period === 'annually' ? date.slice(0, 4)
  : period === 'monthly' ? date.slice(0, 7) : date

export function buildTopProductSeries(data, { from, to, period, search = '', showSizes = false, selectedSku = '' }) {
  const query = search.trim().toUpperCase()
  const products = (data?.products || []).filter(product => !query ||
    `${product.sku} ${product.name}`.toUpperCase().includes(query))
  const buckets = [...new Set(dateRangeDays(from, to).map(day => bucketFor(day.date, period)))]
  const selected = products.find(product => product.sku === selectedSku) || products[0] || null
  const rows = (data?.points || []).filter(row => products.some(product => product.sku === row.sku))
  const definitions = showSizes && selected
    ? [{ key: `${selected.sku}\u0000`, label: `${selected.sku} total`, sku: selected.sku, size: null },
      ...[...new Set(rows.filter(row => row.sku === selected.sku).map(row => row.size))]
        .map(size => ({ key: `${selected.sku}\u0000${size}`, label: size, sku: selected.sku, size }))]
    : products.map(product => ({ key: product.sku, label: product.sku, sku: product.sku, size: null }))
  const totals = new Map()
  for (const row of rows) {
    const bucket = bucketFor(row.date, period)
    const totalKey = `${bucket}\u0000${row.sku}\u0000`
    const sizeKey = `${bucket}\u0000${row.sku}\u0000${row.size}`
    totals.set(totalKey, (totals.get(totalKey) || 0) + Number(row.quantity || 0))
    totals.set(sizeKey, (totals.get(sizeKey) || 0) + Number(row.quantity || 0))
  }
  return { buckets, products, selected,
    series: definitions.map(definition => ({ ...definition,
      values: buckets.map(bucket => totals.get(`${bucket}\u0000${definition.sku}\u0000${definition.size || ''}`) || 0)
    })) }
}
