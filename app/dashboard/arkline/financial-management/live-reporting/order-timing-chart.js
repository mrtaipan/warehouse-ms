'use client'

import { useState } from 'react'
import { ORDER_TIME_BANDS, ORDER_WEEKDAYS, rankOrderTiming } from '@/lib/shopee/order-timing.mjs'
import styles from './live-reporting.module.css'

const BAND_COLORS = ['#2563eb', '#0f766e', '#c2410c', '#7c3aed', '#dc2626', '#0891b2', '#ca8a04', '#be185d']
const number = new Intl.NumberFormat('en-US')

function curve(points) {
  return points.slice(1).map(([x, y], index) => {
    const [previousX, previousY] = points[index]
    const middle = (previousX + x) / 2
    return `C ${middle} ${previousY}, ${middle} ${y}, ${x} ${y}`
  }).join(' ')
}

export default function OrderTimingChart({ bins, total }) {
  const [active, setActive] = useState(null)
  const [highlightedBand, setHighlightedBand] = useState(null)
  function toggleBand(index) {
    setHighlightedBand(current => current === index ? null : index)
  }
  if (!total) return <div className={styles.emptyState}>No cached Shopee orders for the selected period.</div>

  const totals = bins.map(day => day.reduce((sum, count) => sum + count, 0))
  const max = Math.max(...totals, 1)
  const x = index => 52 + index * 103
  const y = count => 204 - count / max * 172
  const layers = rankOrderTiming(bins).map((band, index) => {
    const { lower, upper } = band
    const top = upper.map((count, day) => [x(day), y(count)])
    const bottom = lower.map((count, day) => [x(day), y(count)]).reverse()
    const path = `M ${top[0].join(' ')} ${curve(top)} L ${bottom[0].join(' ')} ${curve(bottom)} Z`
    return { ...band, path, lower, upper }
  })
  const peak = bins.flatMap((day, dayIndex) => day.map((count, bandIndex) => ({ count, dayIndex, bandIndex })))
    .reduce((best, item) => item.count > best.count ? item : best)
  const drawLayers = layers.map((layer, index) => ({ ...layer, index }))
    .sort((a, b) => Number(a.index === highlightedBand) - Number(b.index === highlightedBand))

  return (
    <div className={styles.orderTiming}>
      <div className={styles.orderTimingLegend} aria-label="Time ranges in WIB">
        {ORDER_TIME_BANDS.map((band, index) => (
          <button key={band.start} type="button" aria-pressed={highlightedBand === index}
            style={{ '--band-color': BAND_COLORS[index] }}
            onClick={() => toggleBand(index)}>
            <i style={{ backgroundColor: BAND_COLORS[index] }} />{band.label}
          </button>
        ))}
      </div>
      <div className={styles.orderTimingPlot}>
        <svg viewBox="0 0 722 236" role="group" aria-label="Shopee order counts by weekday and three-hour interval">
          {drawLayers.map(layer => <path key={layer.start} d={layer.path} fill={BAND_COLORS[layer.index]}
            opacity={highlightedBand === null || highlightedBand === layer.index ? 1 : 0.18}
            className={styles.orderTimingRibbon} role="button" tabIndex={0}
            aria-label={`Highlight ${layer.label} WIB`} aria-pressed={highlightedBand === layer.index}
            onClick={() => toggleBand(layer.index)}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                toggleBand(layer.index)
              }
            }}><title>{layer.label} WIB</title></path>)}
          {totals.map((count, day) => (
            <g key={ORDER_WEEKDAYS[day]}>
              <text x={x(day)} y={Math.max(17, y(count) - 9)} textAnchor="middle" className={styles.orderTimingCount}>{number.format(count)}</text>
              <text x={x(day)} y="225" textAnchor="middle" className={styles.orderTimingDay}>{ORDER_WEEKDAYS[day]}</text>
            </g>
          ))}
          {layers.flatMap((layer, band) => bins.map((day, dayIndex) => {
            const height = Math.max(0, y(layer.lower[dayIndex]) - y(layer.upper[dayIndex]))
            if (!height) return null
            const label = `${ORDER_WEEKDAYS[dayIndex]}, ${layer.label} WIB: ${number.format(day[band])} orders`
            return <rect key={`${dayIndex}-${band}`} x={x(dayIndex) - 15} y={y(layer.upper[dayIndex])}
              width="30" height={height} fill="transparent" className={styles.orderTimingHit}
              onClick={() => toggleBand(band)}
              onMouseEnter={() => setActive(label)} onMouseLeave={() => setActive(null)}
              ><title>{label}</title></rect>
          }))}
        </svg>
      </div>
      <p className={styles.orderTimingInsight} aria-live="polite">
        {active || `Busiest slot: ${ORDER_WEEKDAYS[peak.dayIndex]} ${ORDER_TIME_BANDS[peak.bandIndex].label} WIB · ${number.format(peak.count)} orders`}
      </p>
    </div>
  )
}
