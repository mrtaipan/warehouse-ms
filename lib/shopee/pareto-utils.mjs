export function buildProductPareto(products = [], totalGmv = null) {
  const total = totalGmv == null ? null : Number(totalGmv)
  if (!Number.isFinite(total) || total <= 0 || products.some(product =>
    !Number.isFinite(Number(product.gmv)) || product.gmv == null || Number(product.gmv) < 0)) return null

  const sorted = [...products].sort((a, b) => Number(b.gmv) - Number(a.gmv) ||
    String(a.name || a.sku).localeCompare(String(b.name || b.sku)))
  const sum = sorted.reduce((value, product) => value + Number(product.gmv), 0)
  if (Math.abs(sum - total) > Math.max(.01, total * 0.000001)) return null

  let running = 0
  const points = sorted.map((product, index) => {
    running += Number(product.gmv)
    return { ...product, rank: index + 1, cumulativePercent: Math.min(100, 100 * running / total) }
  })
  return { total, points, thresholdCount: points.findIndex(point => point.cumulativePercent >= 80) + 1 }
}
