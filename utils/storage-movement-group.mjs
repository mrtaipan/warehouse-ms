const normalize = (value) => String(value ?? '').trim().toUpperCase()

export function createStorageMovementGroupResolver(locations, storageRows, temporaryRows) {
  const locationById = new Map(locations.map((location) => [Number(location.id), location]))
  const storageGroupById = new Map(storageRows.map((row) => [
    Number(row.id),
    normalize(locationById.get(Number(row.rack_location_id))?.group_code),
  ]))
  const temporaryGroupById = new Map(temporaryRows.map((row) => [Number(row.id), normalize(row.group_code)]))
  const groupByLabel = new Map()

  locations.forEach((location) => {
    const group = normalize(location.group_code)
    if (!group) return

    const parts = [location.location_type, location.location_id, location.location_code, location.sub_location]
    const labels = [
      parts.map(String).join(' / '),
      parts.filter((part) => part != null && part !== '').join(' / '),
      location.location_name,
    ]
    labels.forEach((label) => {
      const normalizedLabel = normalize(label)
      if (!normalizedLabel) return
      const previous = groupByLabel.get(normalizedLabel)
      groupByLabel.set(normalizedLabel, groupByLabel.has(normalizedLabel) && previous !== group ? null : group)
    })
  })

  return (movement) => {
    const linkedTemporaryGroup = normalize(movement.temporary_item?.group_code)
    if (linkedTemporaryGroup) return linkedTemporaryGroup

    const temporaryGroup = temporaryGroupById.get(Number(movement.temporary_sales_item_id))
    if (temporaryGroup) return temporaryGroup

    const storageGroup = storageGroupById.get(Number(movement.warehouse_storage_id))
    if (storageGroup) return storageGroup

    const fromGroup = groupByLabel.get(normalize(movement.from_location_label))
    const toGroup = groupByLabel.get(normalize(movement.to_location_label))
    if (fromGroup && toGroup && fromGroup !== toGroup) return ''
    return fromGroup || toGroup || ''
  }
}
