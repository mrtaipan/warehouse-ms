export function getProductVariantMergeCompatibility(options) {
  if (options.some((option) =>
    !Number.isSafeInteger(Number(option.brandId)) || Number(option.brandId) < 1 ||
    !Number.isSafeInteger(Number(option.categoryId)) || Number(option.categoryId) < 1
  )) {
    return { canMerge: false, reason: 'Brand and category must be set for every selected SKU.' }
  }

  const brands = new Set(options.map((option) => Number(option.brandId)))
  const categories = new Set(options.map((option) => Number(option.categoryId)))
  if (brands.size !== 1 || categories.size !== 1) {
    return { canMerge: false, reason: 'Merged SKU rows must have the same brand and category.' }
  }

  return { canMerge: true, reason: '' }
}
