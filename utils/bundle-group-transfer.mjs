const key = (value) => String(value || '').trim().toUpperCase()

export function buildBundleTransferGroups(bundles, components, transfers, selectedBundleIds, sourceType) {
  const selectedIds = new Set(selectedBundleIds.map(Number))
  const bundleById = new Map(bundles.filter((bundle) => selectedIds.has(Number(bundle.id))).map((bundle) => [Number(bundle.id), bundle]))
  const transfersByComponent = new Map()
  transfers.forEach((transfer) => {
    const componentId = Number(transfer.product_bundle_component_id || 0)
    if (!componentId) return
    const rows = transfersByComponent.get(componentId) || []
    rows.push(transfer)
    transfersByComponent.set(componentId, rows)
  })

  const groups = new Map()
  components.forEach((component) => {
    const bundle = bundleById.get(Number(component.bundle_id))
    if (!bundle) return
    const bundleId = Number(bundle.id)
    const size = bundle.is_size_dependent === false ? '-' : String(component.size_label || '-').trim()
    const group = groups.get(bundleId) || {
      key: `bundle:${bundleId}`,
      bundleId,
      grn: 'GRN Bundle',
      sku: bundle.bundle_code,
      productName: bundle.bundle_name,
      bundleUnitQty: Math.max(1, Number(bundle.bundle_unit_qty || 1)),
      rowsBySize: new Map(),
    }
    const sizeKey = key(size)
    const sizeRow = group.rowsBySize.get(sizeKey) || {
      key: `bundle:${bundleId}:${sizeKey}`,
      size,
      originalQty: 0,
      contributors: new Map(),
    }
    const originalQty = Number(component.allocated_qty || 0)
    let availableQty = key(bundle.storing_type) === key(sourceType) ? originalQty : 0
    ;(transfersByComponent.get(Number(component.id)) || []).forEach((transfer) => {
      if (key(transfer.source_type) === key(sourceType)) availableQty -= Number(transfer.transfer_qty || 0)
      if (key(transfer.target_type) === key(sourceType)) availableQty += Number(transfer.transfer_qty || 0)
    })
    const contributorKey = key(component.sku) || `COMPONENT:${component.id}`
    const contributor = sizeRow.contributors.get(contributorKey) || { originalQty: 0, availableQty: 0 }
    contributor.originalQty += originalQty
    contributor.availableQty += Math.max(0, availableQty)
    sizeRow.originalQty += originalQty
    sizeRow.contributors.set(contributorKey, contributor)
    group.rowsBySize.set(sizeKey, sizeRow)
    groups.set(bundleId, group)
  })

  return Array.from(groups.values()).map((group) => ({
    ...group,
    rows: Array.from(group.rowsBySize.values()).map((row) => {
      const originalBundles = row.originalQty / group.bundleUnitQty
      const contributorRows = Array.from(row.contributors.values())
      const qty = Number.isInteger(originalBundles) && originalBundles > 0 && contributorRows.length > 0
        ? Math.min(...contributorRows.map((contributor) => {
          const perBundle = contributor.originalQty / originalBundles
          return Number.isInteger(perBundle) && perBundle > 0
            ? Math.floor(contributor.availableQty / perBundle)
            : 0
        }))
        : 0
      return { key: row.key, size: row.size, qty }
    }),
  }))
}
