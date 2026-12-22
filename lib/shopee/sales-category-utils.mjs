const label = value => typeof value === 'string' && value.trim() ? value.trim() : 'Uncategorized'

export function groupSalesProducts(products, categories) {
  const categoryBySku = new Map((categories || []).map(row => [row.sku, row]))
  const groups = new Map()

  for (const product of products) {
    const metadata = categoryBySku.get(product.sku)
    const categoryName = label(metadata?.category)
    const procurementName = label(metadata?.procurementCategory)
    let category = groups.get(categoryName)
    if (!category) {
      category = { key: categoryName, name: categoryName, quantity: 0, gmv: 0, procurement: new Map() }
      groups.set(categoryName, category)
    }
    let procurement = category.procurement.get(procurementName)
    if (!procurement) {
      procurement = { key: `${categoryName}|${procurementName}`, name: procurementName,
        quantity: 0, gmv: 0, products: [] }
      category.procurement.set(procurementName, procurement)
    }
    const quantity = Number(product.quantity) || 0
    const gmv = product.gmv == null ? null : Number(product.gmv)
    category.quantity += quantity
    procurement.quantity += quantity
    category.gmv = category.gmv === null || gmv === null ? null : category.gmv + gmv
    procurement.gmv = procurement.gmv === null || gmv === null ? null : procurement.gmv + gmv
    procurement.products.push(product)
  }

  return [...groups.values()].map(category => ({ ...category,
    procurement: [...category.procurement.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
  })).sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
}
