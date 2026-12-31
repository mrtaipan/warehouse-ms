'use client'

import styles from './sales-snapshot.module.css'

export function startForPeriod(today, period) {
  const date = new Date(`${today}T00:00:00Z`)
  if (period === 'monthly') {
    date.setUTCDate(1)
    date.setUTCMonth(date.getUTCMonth() - 2)
  } else if (period === 'annually') {
    date.setUTCMonth(0, 1)
    date.setUTCFullYear(date.getUTCFullYear() - 2)
  } else {
    date.setUTCDate(date.getUTCDate() - 29)
  }
  return date.toISOString().slice(0, 10)
}

export function periodKey(date, period) {
  return period === 'annually' ? date.slice(0, 4) : period === 'monthly' ? date.slice(0, 7) : date
}

export function periodBoundary(key, period, end, today) {
  if (period === 'daily') return key
  if (period === 'monthly') {
    if (!end) return `${key}-01`
    const [year, month] = key.split('-').map(Number)
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return `${key}-${String(lastDay).padStart(2, '0')}` > today ? today : `${key}-${String(lastDay).padStart(2, '0')}`
  }
  return end && `${key}-12-31` > today ? today : `${key}-${end ? '12-31' : '01-01'}`
}

const monthOptions = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1).padStart(2, '0'),
  label: new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, index, 1)))
}))

export function PeriodDateField({ label, period, value, today, onChange }) {
  const [year, month = '01', day = '01'] = value.split('-')
  const years = Array.from({ length: Number(today.slice(0, 4)) - 2015 + 1 }, (_, index) => String(Number(today.slice(0, 4)) - index))
  const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()
  const latestMonth = today.slice(0, 7)
  const change = (nextYear, nextMonth, nextDay) => {
    if (period === 'annually') return onChange(nextYear)
    if (period === 'monthly') {
      const next = `${nextYear}-${nextMonth}`
      return onChange(next > latestMonth ? latestMonth : next)
    }
    const maxDay = new Date(Date.UTC(Number(nextYear), Number(nextMonth), 0)).getUTCDate()
    const next = `${nextYear}-${nextMonth}-${String(Math.min(Number(nextDay), maxDay)).padStart(2, '0')}`
    onChange(next > today ? today : next)
  }
  return <div className={styles.dateField} role="group" aria-label={`${label} ${period === 'annually' ? 'year' : period === 'monthly' ? 'month' : 'date'}`}>
    <span>{label}</span>
    <div className={styles.dateParts}>
      {period !== 'annually' && <select aria-label={`${label} month`} value={month}
        onChange={event => change(year, event.target.value, day)}>
        {monthOptions.map(option => <option key={option.value} value={option.value}
          disabled={`${year}-${option.value}` > latestMonth}>{option.label}</option>)}
      </select>}
      {period === 'daily' && <select aria-label={`${label} day`} value={day}
        onChange={event => change(year, month, event.target.value)}>
        {Array.from({ length: days }, (_, index) => String(index + 1).padStart(2, '0')).map(option =>
          <option key={option} value={option} disabled={`${year}-${month}-${option}` > today}>{Number(option)}</option>)}
      </select>}
      <select aria-label={`${label} year`} value={year}
        onChange={event => change(event.target.value, month, day)}>
        {years.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </div>
  </div>
}
