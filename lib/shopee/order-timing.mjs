export const ORDER_TIME_BANDS = Array.from({ length: 8 }, (_, index) => ({
  start: index * 3,
  label: `${index * 3}-${(index + 1) * 3}`,
}))

export const ORDER_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function createOrderTiming() {
  return ORDER_WEEKDAYS.map(() => Array(8).fill(0))
}

// Stack the most popular time band at the top of each weekday independently.
export function rankOrderTiming(bins) {
  const layers = ORDER_TIME_BANDS.map(band => ({ ...band, lower: [], upper: [] }))
  bins.forEach((day, dayIndex) => {
    const ranked = day.map((count, band) => ({ count, band }))
      .sort((a, b) => b.count - a.count || a.band - b.band)
    let ceiling = day.reduce((sum, count) => sum + count, 0)
    ranked.forEach(({ count, band }) => {
      layers[band].upper[dayIndex] = ceiling
      ceiling -= count
      layers[band].lower[dayIndex] = ceiling
    })
  })
  return layers
}

// Shopee timestamps are UTC instants; reporting uses Jakarta time (UTC+7).
export function addOrderTiming(bins, timestamp) {
  const instant = new Date(timestamp).getTime()
  if (!Number.isFinite(instant)) return false
  const wib = new Date(instant + 7 * 60 * 60 * 1000)
  bins[wib.getUTCDay()][Math.floor(wib.getUTCHours() / 3)] += 1
  return true
}
