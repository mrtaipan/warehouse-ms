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
