export function buildInventoryDifference(wmsRows, shopeeRows, { wmsOnly = false } = {}) {
  const products = new Map()
  const skuKey = value => String(value || '').trim().toUpperCase()
  const sizeKey = value => skuKey(value) || 'NO SIZE'
  function productFor(sku, name) {
    if (!products.has(sku)) products.set(sku, {
      sku, name: name || sku, sizes: new Map(), categories: new Set(), procurement: new Set()
    })
    return products.get(sku)
  }
  function cellFor(product, size) {
    if (!product.sizes.has(size)) product.sizes.set(size, { wms: 0, shopee: null, unknown: false })
    return product.sizes.get(size)
  }
  for (const row of wmsRows) {
    const sku = skuKey(row.sku_id || row.source_variant_code)
    if (!sku) continue
    const product = productFor(sku, row.item_name)
    if (row.categoryLabel) product.categories.add(row.categoryLabel)
    if (row.procurementCategory) product.procurement.add(row.procurementCategory)
    const cell = cellFor(product, sizeKey(row.size))
    cell.wms += Number(row.qty) || 0
  }
  const wmsSkus = new Set(products.keys())
  const seen = new Set()
  for (const row of shopeeRows) {
    const identity = row.itemId ? JSON.stringify([row.itemId, row.modelId || '']) : ''
    if (identity && seen.has(identity)) continue
    if (identity) seen.add(identity)
    const itemSku = skuKey(row.itemSku)
    const modelSku = skuKey(row.modelSku)
    const sku = [modelSku, itemSku].find(key => wmsSkus.has(key)) || itemSku || modelSku
    if (!sku || (wmsOnly && !wmsSkus.has(sku))) continue
    const product = productFor(sku, row.name)
    const cell = cellFor(product, sizeKey(row.size))
    if (typeof row.available !== 'number' || !Number.isFinite(row.available)) {
      cell.unknown = true
    } else {
      cell.shopee = (cell.shopee ?? 0) + row.available
    }
  }
  return [...products.values()].map(product => ({
    ...product,
    sizes: new Map([...product.sizes].map(([size, cell]) => {
      const shopee = cell.unknown ? null : cell.shopee
      return [size, { wms: cell.wms, shopee, difference: shopee === null ? null : cell.wms - shopee }]
    }))
  }))
}

export function sortInventorySizes(sizes) {
  const preferred = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
  return [...sizes].sort((a, b) => {
    const left = preferred.indexOf(a)
    const right = preferred.indexOf(b)
    if (left !== -1 || right !== -1) return (left === -1 ? Infinity : left) - (right === -1 ? Infinity : right)
    return a.localeCompare(b, undefined, { numeric: true })
  })
}
