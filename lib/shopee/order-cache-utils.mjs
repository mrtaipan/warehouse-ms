const DAY_MS = 86400000
const WIB_MS = 7 * 3600000

export function dateChunks(days, include, maxDays = 15) {
  const chunks = []
  let current = null
  let previous = null
  for (const day of days) {
    if (!include(day)) {
      current = null
      previous = null
      continue
    }
    const date = day.date
    const adjacent = previous && Date.parse(`${date}T00:00:00Z`) -
      Date.parse(`${previous}T00:00:00Z`) === DAY_MS
    if (!current || !adjacent || current.length === maxDays) {
      current = []
      chunks.push(current)
    }
    current.push(date)
    previous = date
  }
  return chunks.map(chunk => ({ from: chunk[0], to: chunk.at(-1) }))
}

export function dateRangeDays(from, to) {
  const days = []
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return days
  for (let time = start; time <= end; time += DAY_MS) {
    days.push({ date: new Date(time).toISOString().slice(0, 10) })
  }
  return days
}

export function updateStartDate(lastSyncedAt) {
  const time = Date.parse(lastSyncedAt)
  return Number.isFinite(time)
    ? new Date(time - DAY_MS + WIB_MS).toISOString().slice(0, 10) : null
}
