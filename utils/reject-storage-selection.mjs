export function getRejectSizeGrade(item) {
  return {
    size: String(item?.size ?? '').trim().toUpperCase(),
    grade: String(item?.grade ?? '').trim().toUpperCase(),
  }
}

export function getRejectSizeGradeKey(item) {
  const { size, grade } = getRejectSizeGrade(item)
  return JSON.stringify([size, grade])
}

export function getRejectReleaseKey(item, sourceType) {
  if (sourceType !== 'ARKLINE') return getRejectSizeGradeKey(item)
  const { size, grade } = getRejectSizeGrade(item)
  return JSON.stringify([size, grade, String(item?.sourceType || '').trim().toUpperCase()])
}

export const REJECT_STORAGE_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL']

export function compareRejectSizes(left, right) {
  const a = String(left ?? '').trim().toUpperCase()
  const b = String(right ?? '').trim().toUpperCase()
  const aIndex = REJECT_STORAGE_SIZES.indexOf(a)
  const bIndex = REJECT_STORAGE_SIZES.indexOf(b)
  if (aIndex !== -1 || bIndex !== -1) {
    return (aIndex === -1 ? Infinity : aIndex) - (bIndex === -1 ? Infinity : bIndex)
  }
  return a.localeCompare(b, undefined, { numeric: true })
}
