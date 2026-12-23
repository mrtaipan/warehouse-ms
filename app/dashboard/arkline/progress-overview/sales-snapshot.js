'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import styles from './sales-snapshot.module.css'
import inventoryStyles from './progress-overview.module.css'
import { aggregateOrderTrend, stockMatrix } from '../../../../lib/shopee/read-utils.mjs'
import { dateChunks, dateRangeDays, updateStartDate } from '../../../../lib/shopee/order-cache-utils.mjs'
import { buildTopProductSeries } from '../../../../lib/shopee/product-trend-utils.mjs'
import { groupSalesProducts } from '../../../../lib/shopee/sales-category-utils.mjs'
import { buildProductPareto } from '../../../../lib/shopee/pareto-utils.mjs'

const messages = {
  unauthorized: 'Access denied. Check your session.',
  configuration_error: 'Shopee configuration is incomplete.',
  invalid_period: 'Check the start and end dates.',
  invalid_request: 'Invalid request.',
  reauthorize: 'Reconnect the Shopee shop to continue.',
  cache_timeout: 'Shopee sales query timed out. Choose a shorter date range.',
  cache_unavailable: 'Order cache is unavailable. Try again.',
  shop_unavailable: 'The Shopee shop is no longer connected.',
  incomplete_orders: 'Shopee returned incomplete order details. Try again.',
  read_failed: 'Unable to load Shopee data. Try again.'
}

export async function readData(body, signal) {
  let response, data
  try {
    response = await fetch('/api/shopee/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
    })
    data = await response.json()
  } catch {
    throw new Error('Unable to reach the server. Try again.')
  }
  if (!response.ok || data.status !== 'ok') {
    throw new Error((messages[data.status] || messages.read_failed) + (data.code ? ' · ' + data.code : ''))
  }
  return data
}

async function orderCacheRequest(body, signal) {
  const params = body.action ? '' : `?${new URLSearchParams(body)}`
  let response, data
  try {
    response = await fetch(`/api/shopee/order-cache${params}`, body.action
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal }
      : { cache: 'no-store', signal })
    data = await response.json()
  } catch {
    throw new Error('Unable to reach the server. Try again.')
  }
  if (!response.ok || data.status !== 'ok') {
    throw new Error((messages[data.status] || messages.read_failed) + (data.code ? ' · ' + data.code : ''))
  }
  return data
}

function startForPeriod(today, period) {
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

function periodKey(date, period) {
  return period === 'annually' ? date.slice(0, 4) : period === 'monthly' ? date.slice(0, 7) : date
}

function periodBoundary(key, period, end, today) {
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

function PeriodDateField({ label, period, value, today, onChange }) {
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

function SizeBreakdownChart({ product }) {
  const sizes = [...(product.sizes || [])].sort((a, b) => Number(b.quantity || 0) - Number(a.quantity || 0))
  const maxQty = Math.max(0, ...sizes.map(row => Number(row.quantity || 0)))
  const total = Number(product.quantity || 0)
  const format = value => new Intl.NumberFormat('en-US').format(value)
  const percent = value => total > 0
    ? `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(100 * Number(value || 0) / total)}%` : '—'

  return <div className={styles.sizePanel}>
    <div className={styles.sizeHeading}><span>Size breakdown</span><strong>{product.name}</strong></div>
    {sizes.length ? <div className={styles.sizeChart} aria-label={`Units sold by size for ${product.name}`}>
      {sizes.map(row => <div key={row.size} className={styles.sizeBarRow}>
        <div className={styles.sizeBarLabels}><span>{row.size}</span><span><strong>{format(row.quantity)}</strong><small>({percent(row.quantity)})</small></span></div>
        <div className={styles.sizeBarTrack} aria-hidden="true"><span style={{ width: `${maxQty > 0 ? 100 * Number(row.quantity || 0) / maxQty : 0}%` }} /></div>
      </div>)}
    </div> : <p className={styles.sizeEmpty}>No size data for this product.</p>}
    <div className={styles.sizeTotal}><span>Total units</span><strong>{format(total)}</strong></div>
  </div>
}

function ProductRanking({ products = [], categories = [], totalProducts = 0, totalUnits, totalGmv,
  missingItemOrders = 0, missingPriceOrders = 0, busy, search = '' }) {
  const [selectedSku, setSelectedSku] = useState('')
  const [showOther, setShowOther] = useState(false)
  const [categorized, setCategorized] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState([])
  const query = search.trim().toUpperCase()
  const filtered = products.filter(product => !query || `${product.sku} ${product.name}`.toUpperCase().includes(query))
  const selected = filtered.find(product => product.sku === selectedSku) || null
  const format = value => new Intl.NumberFormat('en-US').format(value)
  const money = value => `Rp\u00a0${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(value)}`
  const complete = products.length === Number(totalProducts) && missingItemOrders === 0
  const units = totalUnits != null ? Number(totalUnits) : products.reduce((sum, product) => sum + Number(product.quantity || 0), 0)
  const gmv = totalGmv == null ? null : Number(totalGmv)
  const top = filtered.slice(0, 5)
  const other = filtered.slice(5)
  const groups = groupSalesProducts(filtered, categories)
  const otherUnits = other.reduce((sum, product) => sum + Number(product.quantity || 0), 0)
  const otherGmv = other.every(product => product.gmv != null)
    ? other.reduce((sum, product) => sum + Number(product.gmv), 0) : null
  const percent = quantity => complete && units > 0
    ? `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(100 * quantity / units)}%` : '—'
  const gmvPercent = value => complete && missingPriceOrders === 0 && gmv !== null && gmv > 0 && value != null
    ? `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(100 * Number(value) / gmv)}%` : '—'
  const expanded = key => expandedGroups.includes(key)
  const toggleGroup = key => setExpandedGroups(current => current.includes(key)
    ? current.filter(value => value !== key) : [...current, key])

  function productRow(product, index, beforeOther = false, nested = false) {
    return <tr key={product.sku} className={`${selected === product ? styles.rankingSelected : ''} ${beforeOther ? styles.rankingBeforeOther : ''} ${nested ? styles.rankingNested : ''}`.trim()}>
      <td className={styles.rankingIndex}>{index == null ? '' : index + 1}</td>
      <td><button type="button" className={styles.rankingProductButton}
        aria-pressed={selected === product} onClick={() => setSelectedSku(product.sku)}>
        <strong>{product.name}</strong>
      </button></td>
      <td className={styles.rankingNumber}>{format(product.quantity)}</td>
      <td className={styles.rankingNumberMuted}>{percent(product.quantity)}</td>
      <td className={styles.rankingNumber}>{product.gmv == null ? '—' : money(product.gmv)}</td>
      <td className={styles.rankingNumberMuted}>{gmvPercent(product.gmv)}</td>
    </tr>
  }

  function groupRow(group, key, level) {
    return <tr key={key} className={level === 0 ? styles.rankingCategory : styles.rankingProcurement}>
      <td className={styles.rankingIndex} />
      <td><div className={styles.rankingGroupContent}>
        <button type="button" className={styles.rankingExpand} aria-expanded={expanded(key)}
          aria-label={`${expanded(key) ? 'Collapse' : 'Expand'} ${level === 0 ? 'category' : 'procurement category'} ${group.name}`}
          onClick={() => toggleGroup(key)}>{expanded(key) ? '-' : '+'}</button>
        <strong className={styles.rankingGroupName}>{group.name}</strong>
      </div></td>
      <td className={styles.rankingNumber}>{format(group.quantity)}</td>
      <td className={styles.rankingNumberMuted}>{percent(group.quantity)}</td>
      <td className={styles.rankingNumber}>{group.gmv == null ? '—' : money(group.gmv)}</td>
      <td className={styles.rankingNumberMuted}>{gmvPercent(group.gmv)}</td>
    </tr>
  }

  return <section className={styles.rankingCard} aria-label="Top selling products">
    <label className={styles.rankingCategorized}><input type="checkbox" checked={categorized}
      onChange={event => setCategorized(event.target.checked)} /> Categorized</label>
    {missingItemOrders > 0 && <p className={styles.rankingProgress} role="status">
      Loading item details for {format(missingItemOrders)} cached orders. Rankings will update as they arrive.
    </p>}
    {missingPriceOrders > 0 && <p className={styles.rankingProgress} role="status">
      Loading prices for {format(missingPriceOrders)} cached orders. GMV will update as they arrive.
    </p>}
    {!complete && <p className={styles.rankingProgress} role="status">Full ranking is still loading. Percentages will appear when complete.</p>}
    {!filtered.length ? <div className={styles.rankingEmpty}>{busy || missingItemOrders ? 'Loading product sales…' : query ? 'No products match your search.' : 'No products sold in this period.'}</div>
      : <div className={styles.rankingLayout}>
        <div className={styles.rankingTableWrap}>
          <table className={styles.rankingTable} aria-label="Top selling products">
            <thead><tr><th scope="col">#</th><th scope="col">Product</th><th scope="col" className={styles.rankingNumber}>Qty</th>
              <th scope="col" className={styles.rankingNumber}>Qty %</th><th scope="col" className={styles.rankingGmvHeading}>GMV</th>
              <th scope="col" className={styles.rankingNumber}>GMV %</th></tr></thead>
            <tbody>{categorized ? groups.flatMap(group => {
              const categoryKey = `category:${group.key}`
              const rows = [groupRow(group, categoryKey, 0)]
              if (expanded(categoryKey)) for (const procurement of group.procurement) {
                const procurementKey = `procurement:${procurement.key}`
                rows.push(groupRow(procurement, procurementKey, 1))
                if (expanded(procurementKey)) rows.push(...procurement.products.map(product => productRow(product, null, false, true)))
              }
              return rows
            }) : <>{top.map((product, index) => productRow(product, index, index === 4 && complete && other.length > 0))}
              {complete && other.length > 0 && <tr className={styles.rankingOther}>
                <td className={styles.rankingIndex}><button type="button" className={styles.rankingExpand}
                  aria-expanded={showOther} aria-label={`${showOther ? 'Collapse' : 'Expand'} Other products`}
                  onClick={() => setShowOther(value => !value)}>{showOther ? '-' : '+'}</button></td>
                <td><span className={styles.rankingOtherLabel}><strong>Other</strong><small>{format(other.length)} products</small></span></td>
                <td className={styles.rankingNumber}>{format(otherUnits)}</td>
                <td className={styles.rankingNumberMuted}>{percent(otherUnits)}</td>
                <td className={styles.rankingNumber}>{otherGmv == null ? '—' : money(otherGmv)}</td>
                <td className={styles.rankingNumberMuted}>{gmvPercent(otherGmv)}</td>
              </tr>}
              {showOther && complete && other.map((product, index) => productRow(product, index + 5))}</>}
            </tbody>
          </table>
          {gmv === null && complete && missingPriceOrders === 0 && <p className={styles.rankingNote}>
            GMV is unavailable where Shopee does not provide a usable item price, including some bundle deals.
          </p>}
        </div>
        {selected ? <SizeBreakdownChart product={selected} />
          : <div className={styles.sizePanel}><p>Select a product to view its size breakdown.</p></div>}
      </div>}
  </section>
}

const productLineColors = ['#0f766e', '#c56a28', '#4f67b7', '#9c4d74', '#788b35', '#b95f5f', '#5e72a8', '#9b7d33']

function ProductPareto({ result, busy, search }) {
  const viewportRef = useRef(null)
  const [viewportWidth, setViewportWidth] = useState(800)
  const [hovered, setHovered] = useState(null)
  const products = result?.allProducts || result?.products || []
  const pareto = useMemo(() => {
    if (!result || busy || !result.complete) return null
    const ranked = result.allProducts || result.products || []
    if (ranked.length !== Number(result.totalProducts) ||
      Number(result.missingItemOrders || 0) > 0 || Number(result.missingPriceOrders || 0) > 0) return null
    return buildProductPareto(ranked, result.totalGmv)
  }, [result, busy])
  const query = search.trim().toUpperCase()
  const matches = pareto?.points.map(point => !query || `${point.sku} ${point.name}`.toUpperCase().includes(query)) || []

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const measure = () => setViewportWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!query || !pareto || !viewportRef.current) return
    const first = pareto.points.findIndex(point => `${point.sku} ${point.name}`.toUpperCase().includes(query))
    const width = Math.max(viewportWidth, 96 + pareto.points.length * 56 + 40)
    const step = (width - 76 - 42) / pareto.points.length
    if (first >= 0) viewportRef.current.scrollLeft = Math.max(0, first * step - 120)
  }, [query, pareto, viewportWidth])

  if (!result || busy || !result.complete) return <div className={styles.chartPlaceholder}>
    {busy ? 'Finishing order sync for Pareto analysis…' : 'Pareto analysis is unavailable until the order snapshot is complete.'}
  </div>
  if (!products.length) return <div className={styles.chartPlaceholder}>No products sold in this period.</div>
  if (!pareto) return <div className={styles.chartPlaceholder}>
    Complete product prices are required for Pareto analysis.
  </div>

  const { points, total, thresholdCount } = pareto
  const width = Math.max(viewportWidth, 96 + points.length * 56 + 40)
  const height = 336
  const plot = { left: 76, right: 42, top: 20, bottom: 46 }
  const plotHeight = height - plot.top - plot.bottom
  const step = (width - plot.left - plot.right) / points.length
  const x = index => plot.left + step * (index + .5)
  const yPercent = value => plot.top + plotHeight * (1 - value / 100)
  const maxGmv = Math.max(...points.map(point => Number(point.gmv)))
  const yGmv = value => plot.top + plotHeight * (1 - Number(value) / maxGmv)
  const line = points.map((point, index) => `${index ? 'L' : 'M'} ${x(index)} ${yPercent(point.cumulativePercent)}`).join(' ')
  const firstMatch = matches.findIndex(Boolean)
  const current = hovered != null && points[hovered] ? points[hovered] : points[Math.max(0, firstMatch)]
  const money = value => `Rp\u00a0${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(value)}`
  const compactMoney = value => `Rp ${new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`
  const percent = value => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value)}%`
  const matchCount = matches.filter(Boolean).length

  return <div className={styles.pareto}>
    <div className={styles.paretoSummary}>
      <strong>{thresholdCount} <span>of {points.length} products</span></strong>
      <span>contribute at least 80% of GMV</span>
    </div>
    {query && <p className={styles.paretoSearch}>{matchCount ? `${matchCount} matching products highlighted.` : 'No products match your search.'} Percentages still include all products.</p>}
    <div ref={viewportRef} className={styles.paretoViewport}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`Pareto chart of ${points.length} products by GMV. The first ${thresholdCount} products contribute at least 80 percent of GMV.`}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const index = Math.floor((event.clientX - rect.left - plot.left) / step)
          setHovered(index >= 0 && index < points.length ? index : null)
        }} onPointerLeave={() => setHovered(null)}>
        {[0, 25, 50, 75, 100].map(tick => <g key={tick}>
          <line x1={plot.left} x2={width - plot.right} y1={yPercent(tick)} y2={yPercent(tick)} className={styles.chartGrid} />
          <text x={plot.left - 8} y={yPercent(tick) + 4} textAnchor="end" className={styles.chartAxis}>{compactMoney(maxGmv * tick / 100)}</text>
          <text x={width - plot.right + 8} y={yPercent(tick) + 4} className={styles.chartAxis}>{tick}%</text>
        </g>)}
        <line x1={plot.left} x2={width - plot.right} y1={yPercent(80)} y2={yPercent(80)} className={styles.paretoThreshold} />
        <line x1={x(thresholdCount - 1)} x2={x(thresholdCount - 1)} y1={plot.top} y2={yPercent(0)} className={styles.paretoThresholdVertical} />
        {points.map((point, index) => <g key={point.sku}>
          <rect x={x(index) - Math.min(16, step * .32)} y={yGmv(point.gmv)}
            width={Math.min(32, step * .64)} height={Math.max(0, yPercent(0) - yGmv(point.gmv))}
            className={`${styles.paretoBar} ${query && !matches[index] ? styles.paretoMuted : ''} ${hovered === index ? styles.paretoBarActive : ''}`.trim()} />
          {(index === 0 || index === points.length - 1 || (index + 1) % 5 === 0) &&
            <text x={x(index)} y={height - 16} textAnchor="middle" className={styles.chartAxis}>#{index + 1}</text>}
        </g>)}
        <path d={line} className={styles.paretoLine} />
        <circle cx={x(thresholdCount - 1)} cy={yPercent(points[thresholdCount - 1].cumulativePercent)} r="5" className={styles.paretoThresholdPoint} />
        {hovered != null && points[hovered] && <circle cx={x(hovered)} cy={yPercent(points[hovered].cumulativePercent)} r="5" className={styles.paretoPoint} />}
      </svg>
    </div>
    <div className={styles.paretoDetail} aria-live="polite">
      <span className={styles.paretoRank}>#{current.rank}</span>
      <strong>{current.name}</strong>
      <span>{money(current.gmv)} GMV</span>
      <span>{percent(current.cumulativePercent)} cumulative</span>
    </div>
    <div className={styles.paretoLegend}><span><i className={styles.paretoLegendBar} />Product GMV</span>
      <span><i className={styles.paretoLegendLine} />Cumulative GMV</span>
      <span><i className={styles.paretoLegendThreshold} />80% threshold</span></div>
    <p className={styles.rankingNote}>Based on {money(total)} GMV across all products in the selected period. Scroll to inspect more products.</p>
  </div>
}

function TopProductChart({ shopId, from, to, period, search, ordersBusy }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [showSizes, setShowSizes] = useState(false)
  const [selectedSku, setSelectedSku] = useState('')
  const [highlightedKey, setHighlightedKey] = useState(null)
  const [hover, setHover] = useState(null)
  const [width, setWidth] = useState(900)
  const chartRef = useRef(null)
  const chartId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const rangeKey = `${from}|${to}`

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const measure = () => setWidth(Math.max(640, element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (ordersBusy) return
    const controller = new AbortController()
    void orderCacheRequest({ shopId, from, to, mode: 'product-trends' }, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setData({ ...result, rangeKey }); setError(null) } })
      .catch(issue => { if (!controller.signal.aborted) setError({ rangeKey, message: issue.message }) })
    return () => controller.abort()
  }, [shopId, from, to, rangeKey, ordersBusy])

  const current = data?.rangeKey === rangeKey && !ordersBusy ? data : null
  const currentError = error?.rangeKey === rangeKey ? error.message : ''
  const trend = useMemo(() => buildTopProductSeries(current, {
    from, to, period, search, showSizes, selectedSku
  }), [current, from, to, period, search, showSizes, selectedSku])
  const activeKey = trend.series.some(series => series.key === highlightedKey) ? highlightedKey : null
  const height = 300
  const plot = { left: 56, right: 18, top: 20, bottom: 40 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const maximum = Math.max(0, ...trend.series.flatMap(series => series.values))
  const step = Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const x = index => plot.left + (trend.buckets.length > 1
    ? index * plotWidth / (trend.buckets.length - 1) : plotWidth / 2)
  const y = value => plot.top + plotHeight * (1 - value / ceiling)
  const tickEvery = Math.max(1, Math.ceil(trend.buckets.length / 6))
  const markerEvery = Math.max(1, Math.ceil(trend.buckets.length / 90))
  const weekBoundaries = period === 'daily' ? trend.buckets.reduce((indices, bucket, index) => {
    if (new Date(`${bucket}T00:00:00Z`).getUTCDay() === 0) indices.push(index)
    return indices
  }, []) : []
  const lineFor = series => series.values.map((value, index) =>
    `${index ? 'L' : 'M'} ${x(index)} ${y(value)}`).join(' ')
  const areaFor = series => `${lineFor(series)} L ${x(trend.buckets.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`
  const format = value => new Intl.NumberFormat('en-US').format(value)
  const formatShare = value => value == null ? '—'
    : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value)}%`
  const hoveredTotal = hover == null ? 0 : trend.series.reduce((sum, series) => sum + series.values[hover], 0)
  const bucketLabel = value => period === 'annually' ? value
    : new Intl.DateTimeFormat('en-US', { month: 'short',
      ...(period === 'daily' ? { day: 'numeric' } : { year: 'numeric' }), timeZone: 'UTC' })
      .format(new Date(`${value}${period === 'monthly' ? '-01' : ''}T00:00:00Z`))

  return <div className={styles.productTrend}>
    <div className={styles.productTrendOptions}>
      <label><input type="checkbox" checked={showSizes} onChange={event => { setShowSizes(event.target.checked); setHighlightedKey(null); setHover(null) }} /> Show sizes</label>
      {showSizes && !!trend.products.length && <select aria-label="Product for size breakdown"
        value={trend.selected?.sku || ''} onChange={event => { setSelectedSku(event.target.value); setHighlightedKey(null); setHover(null) }}>
        {trend.products.map(product => <option key={product.sku} value={product.sku}>{product.name}</option>)}
      </select>}
    </div>
    {currentError && <p className={styles.error} role="alert">{currentError}</p>}
    <div ref={chartRef} className={styles.chartViewport} aria-busy={!current && !currentError}>
      {!current ? <div className={styles.chartPlaceholder}>{currentError ? 'Chart unavailable.' : 'Loading product trends…'}</div>
          : !trend.series.length ? <div className={styles.chartPlaceholder}>{search ? 'No top 5 products match your search.' : 'No products sold in this period.'}</div>
          : <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img"
            aria-label={`Top selling products by ${period} period`}
            onPointerMove={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              const pointX = (event.clientX - rect.left) * width / rect.width
              const pointY = (event.clientY - rect.top) * height / rect.height
              if (pointX < plot.left || pointX > width - plot.right || pointY < plot.top || pointY > height - plot.bottom) {
                setHover(null)
                return
              }
              const index = Math.max(0, Math.min(trend.buckets.length - 1,
                Math.round((pointX - plot.left) * (trend.buckets.length - 1) / plotWidth)))
              setHover(trend.buckets.length ? index : null)
            }} onPointerLeave={() => setHover(null)}>
            <defs>{trend.series.map((series, index) => <linearGradient key={series.key}
              id={`${chartId}-area-${index}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={productLineColors[index % productLineColors.length]} stopOpacity=".12" />
              <stop offset="100%" stopColor={productLineColors[index % productLineColors.length]} stopOpacity="0" />
            </linearGradient>)}</defs>
            {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
              <line x1={plot.left} x2={width - plot.right} y1={y(step * tick)} y2={y(step * tick)} className={styles.chartGrid} />
              <text x={plot.left - 8} y={y(step * tick) + 4} textAnchor="end" className={styles.chartAxis}>{format(step * tick)}</text>
            </g>)}
            {weekBoundaries.map(index => <line key={`week-${index}`} x1={x(index)} x2={x(index)}
              y1={plot.top} y2={y(0)} className={styles.productTrendWeekBoundary} />)}
            <text transform={`translate(16 ${plot.top + plotHeight / 2}) rotate(-90)`}
              textAnchor="middle" className={styles.chartAxis}>Units sold</text>
            {trend.series.map((series, seriesIndex) => {
              const color = productLineColors[seriesIndex % productLineColors.length]
              const muted = activeKey && activeKey !== series.key
              return <g key={series.key} opacity={muted ? .18 : 1}>
                <path d={areaFor(series)} fill={`url(#${chartId}-area-${seriesIndex})`} />
                <path d={lineFor(series)} fill="none" stroke={color} strokeWidth="7"
                  strokeLinecap="round" strokeLinejoin="round" className={styles.productTrendLineShadow} />
                <path d={lineFor(series)} fill="none" stroke={color}
                  strokeWidth={activeKey === series.key ? 3.5 : 2.75}
                  strokeLinecap="round" strokeLinejoin="round" />
                {series.values.map((value, index) => {
                  if (value <= 0 || (trend.buckets.length > 90 && index % markerEvery !== 0 &&
                    index !== trend.buckets.length - 1 && hover !== index)) return null
                  const active = hover === index
                  return <g key={index}>
                    {active && <circle cx={x(index)} cy={y(value)} r="10" fill={color} opacity=".14" />}
                    <circle cx={x(index)} cy={y(value)} r={active ? 5.5 : trend.buckets.length > 90 ? 2 : 3.5}
                      fill="#fff" stroke={color} strokeWidth={active ? 3 : 2.25} />
                  </g>
                })}
              </g>
            })}
            {trend.buckets.map((bucket, index) => (index % tickEvery === 0 || index === trend.buckets.length - 1) &&
              <text key={bucket} x={x(index)} y={height - 12} className={styles.chartAxis}
                textAnchor={index === 0 ? 'start' : index === trend.buckets.length - 1 ? 'end' : 'middle'}>{bucketLabel(bucket)}</text>)}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={plot.top} y2={y(0)} className={styles.chartCrosshair} />}
          </svg>}
      {hover !== null && !!current && trend.buckets[hover] &&
        trend.series.some(series => (!activeKey || series.key === activeKey) && series.values[hover] > 0) &&
        <div className={styles.chartTooltip}
        style={{ left: Math.max(12, Math.min(x(hover) + 14, width - 318)), top: 14 }} role="tooltip">
        <strong>{bucketLabel(trend.buckets[hover])}</strong>
        {trend.series.filter(series => (!activeKey || series.key === activeKey) && series.values[hover] > 0)
          .sort((a, b) => b.values[hover] - a.values[hover])
          .map((series) => <span key={series.key} className={styles.productTrendTooltipRow}>
            <span><i style={{ background: productLineColors[trend.series.indexOf(series) % productLineColors.length] }} />{series.label}</span>
            <b>{format(series.values[hover])} <small>({formatShare(hoveredTotal > 0 ? 100 * series.values[hover] / hoveredTotal : null)})</small></b>
          </span>)}
      </div>}
    </div>
    {!!trend.series.length && <div className={styles.productTrendLegend} aria-label="Chart series">
      {trend.series.map((series, index) => <button key={series.key} type="button"
        className={`${styles.productTrendLegendButton} ${activeKey === series.key ? styles.productTrendLegendActive : ''} ${activeKey && activeKey !== series.key ? styles.productTrendLegendMuted : ''}`.trim()}
        aria-pressed={activeKey === series.key} aria-label={`Highlight ${series.label}, ${formatShare(series.sharePercent)} of ${showSizes ? 'SKU units' : 'shown product units'} in the selected range`}
        onClick={() => setHighlightedKey(current => current === series.key ? null : series.key)}>
        <i style={{ background: productLineColors[index % productLineColors.length] }} />{series.label}
        <small className={styles.productTrendLegendShare}>({formatShare(series.sharePercent)})</small>
      </button>)}
      {!!weekBoundaries.length && <span className={styles.productTrendWeekLegend}><i aria-hidden="true" />Week boundary (Sunday)</span>}
    </div>}
  </div>
}

function OrdersPreview({ shopId, today, search = '', onUpdated }) {
  const [view, setView] = useState('orders')
  const [productDisplay, setProductDisplay] = useState('list')
  const [ranges, setRanges] = useState(() => ({
    orders: { period: 'monthly', fromKey: periodKey(startForPeriod(today, 'monthly'), 'monthly'),
      toKey: periodKey(today, 'monthly') },
    list: { period: 'daily', fromKey: today, toKey: today },
    chart: { period: 'monthly', fromKey: periodKey(startForPeriod(today, 'monthly'), 'monthly'),
      toKey: periodKey(today, 'monthly') },
    pareto: { period: 'monthly', fromKey: periodKey(startForPeriod(today, 'monthly'), 'monthly'),
      toKey: periodKey(today, 'monthly') }
  }))
  const rangeKey = view === 'products' ? productDisplay : view
  const { period, fromKey, toKey } = ranges[rangeKey]
  const updateRange = patch => setRanges(current => ({ ...current,
    [rangeKey]: { ...current[rangeKey], ...patch }
  }))
  const from = periodBoundary(fromKey, period, false, today)
  const to = periodBoundary(toKey, period, true, today)
  const [metric, setMetric] = useState('orders')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState(null)
  const chartRef = useRef(null)
  const refreshOnOpen = useRef(true)
  const onUpdatedRef = useRef(onUpdated)
  const [width, setWidth] = useState(900)

  useEffect(() => { onUpdatedRef.current = onUpdated }, [onUpdated])

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const measure = () => setWidth(Math.max(640, element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view])

  const load = useCallback(async (range, signal) => {
    setBusy(true)
    setError('')
    setResult(null)
    setHover(null)
    try {
      const start = Date.parse(`${range.from}T00:00:00Z`)
      const end = Date.parse(`${range.to}T00:00:00Z`)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || range.to > today) {
        throw new Error(messages.invalid_period)
      }
      const opening = refreshOnOpen.current
      const asOf = Math.floor(Date.now() / 1000)
      const cacheQuery = { shopId, ...range, ...(view === 'orders' ? { mode: 'orders' } : {}) }
      const snapshot = await orderCacheRequest(cacheQuery, signal)
      if (signal?.aborted) return
      const missing = dateChunks(snapshot.days, day => !day.covered)
      const lastSyncedAt = snapshot.lastSyncedAt
      const updateFrom = opening && lastSyncedAt ? updateStartDate(lastSyncedAt) : null
      const updates = updateFrom && updateFrom <= today
        ? dateChunks(dateRangeDays(updateFrom, today), () => true) : []
      const windowCount = missing.length + updates.length
      let completed = 0
      let pagesSynced = 0
      let stopped = false
      setResult({ ...snapshot, complete: windowCount === 0,
        completed, windowCount, pagesSynced })

      async function syncRange(chunk, timeRangeField) {
        let page = { window: 0, cursor: '', asOf }
        let pages = 0
        do {
          const data = await orderCacheRequest({ action: 'page', shopId,
            ...chunk, timeRangeField, page }, signal)
          if (signal?.aborted || stopped) return
          page = data.next
          pagesSynced += 1
          if (pagesSynced === 1 || pagesSynced % 5 === 0) {
            setResult(previous => previous ? { ...previous, pagesSynced } : previous)
          }
          if (page && page.window !== 0) throw new Error('Invalid Shopee pagination.')
          if (++pages > 1000) throw new Error('Too many orders to sync. Choose a shorter date range.')
        } while (page && !signal?.aborted && !stopped)
        if (signal?.aborted || stopped) return
        completed += 1
        if (windowCount <= 12 || completed % 10 === 0) {
          const current = await orderCacheRequest(cacheQuery, signal)
          if (!signal?.aborted && !stopped) setResult({ ...current,
            complete: false, completed, windowCount, pagesSynced })
        } else {
          setResult(previous => previous ? { ...previous, completed, pagesSynced } : previous)
        }
      }

      async function syncChunks(chunks, timeRangeField) {
        let nextWindow = 0
        try {
          await Promise.all(Array.from({ length: Math.min(2, chunks.length) }, async () => {
            while (nextWindow < chunks.length && !signal?.aborted && !stopped) {
              await syncRange(chunks[nextWindow++], timeRangeField)
            }
          }))
        } catch (error) {
          stopped = true
          throw error
        }
      }

      await syncChunks(missing, 'create_time')
      if (signal?.aborted) return
      await syncChunks(updates, 'update_time')
      if (signal?.aborted) return
      if (opening) {
        await orderCacheRequest({ action: 'finish-update', shopId, asOf }, signal)
        refreshOnOpen.current = false
      }
      const final = await orderCacheRequest(cacheQuery, signal)
      if (!signal?.aborted) {
        setResult({ ...final, complete: final.days.every(day => day.covered),
          completed: windowCount, windowCount, pagesSynced })
      }
      let remaining = Number(final.missingItemOrders) || 0
      let enriched = 0
      while (remaining > 0 && !signal?.aborted) {
        const batch = await orderCacheRequest({ action: 'enrich-items', shopId, ...range }, signal)
        if (!batch.processed) break
        enriched += batch.processed
        remaining = Math.max(0, remaining - batch.processed)
        if (enriched % 250 === 0 || !batch.hasMore || remaining === 0) {
          const current = await orderCacheRequest(cacheQuery, signal)
          remaining = Number(current.missingItemOrders) || 0
          if (!signal?.aborted) setResult({ ...current, complete: current.days.every(day => day.covered),
            completed: windowCount, windowCount, pagesSynced })
        }
      }
      if (!signal?.aborted) setBusy(false)
      let priceRemaining = Number(final.missingPriceOrders) || 0
      let priceEnriched = 0
      while (priceRemaining > 0 && !signal?.aborted) {
        const batch = await orderCacheRequest({ action: 'enrich-prices', shopId, ...range }, signal)
        if (!batch.processed) break
        priceEnriched += batch.processed
        priceRemaining = Math.max(0, priceRemaining - batch.processed)
        if (priceEnriched % 250 === 0 || !batch.hasMore || priceRemaining === 0) {
          const current = await orderCacheRequest(cacheQuery, signal)
          priceRemaining = Number(current.missingPriceOrders) || 0
          if (!signal?.aborted) setResult({ ...current, complete: current.days.every(day => day.covered),
            completed: windowCount, windowCount, pagesSynced })
        }
      }
      if (!signal?.aborted) onUpdatedRef.current?.(new Date())
    } catch (err) {
      if (!signal?.aborted) setError(err.message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }, [shopId, today, view])

  useEffect(() => {
    const controller = new AbortController()
    void load({ from, to }, controller.signal)
    return () => controller.abort()
  }, [load, from, to])

  const points = aggregateOrderTrend(result?.days || [], period)
  const values = points.map(point => point[metric] == null ? null : Number(point[metric]))
  const knownValues = values.filter(Number.isFinite)
  const missingGmv = metric === 'gmv' && knownValues.length !== values.length
  const maximum = Math.max(0, ...knownValues)
  const step = Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const height = 320
  const plot = { left: metric === 'gmv' ? 88 : 48, right: 16, top: 22, bottom: 44 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const x = index => plot.left + (points.length > 1 ? index * plotWidth / (points.length - 1) : plotWidth / 2)
  const y = value => plot.top + plotHeight * (1 - value / ceiling)
  let connected = false
  const line = values.map((value, index) => {
    if (!Number.isFinite(value)) { connected = false; return '' }
    const command = connected ? 'L' : 'M'
    connected = true
    return `${command} ${x(index)} ${y(value)}`
  }).filter(Boolean).join(' ')
  const tickEvery = Math.max(1, Math.ceil(points.length / 7))
  const format = value => new Intl.NumberFormat('en-US').format(value)
  const formatMetric = value => value == null || !Number.isFinite(value) ? '—'
    : metric === 'gmv' ? `Rp\u00a0${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(value)}` : format(value)
  const formatAxis = value => metric === 'gmv'
    ? `Rp ${new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}` : format(value)
  const dateLabel = date => date && !Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    ? new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`)) : '—'
  const pointLabel = date => period === 'annually' ? date : period === 'monthly'
    ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(new Date(`${date}-01T00:00:00Z`)) : dateLabel(date)
  const metricLabel = metric === 'orders' ? 'Order' : metric === 'quantity' ? 'Product' : 'GMV'
  const total = missingGmv ? null : knownValues.reduce((sum, value) => sum + value, 0)
  const rankedProducts = result?.allProducts || result?.products || []
  const matchingProducts = search.trim()
    ? rankedProducts.filter(product => `${product.sku} ${product.name}`.toUpperCase().includes(search.trim().toUpperCase()))
    : rankedProducts
  const rankedTotalQty = search.trim()
    ? matchingProducts.reduce((sum, product) => sum + Number(product.quantity || 0), 0)
    : Number(result?.totalUnits ?? rankedProducts.reduce((sum, product) => sum + Number(product.quantity || 0), 0))
  const rankedSkuCount = search.trim() ? matchingProducts.length : Number(result?.totalProducts ?? rankedProducts.length)
  const rankedTotalGmv = !result || Number(result.missingItemOrders) > 0 ? null
    : search.trim()
      ? matchingProducts.every(product => product.gmv != null)
        ? matchingProducts.reduce((sum, product) => sum + Number(product.gmv), 0) : null
      : result.totalGmv == null ? null : Number(result.totalGmv)
  const formattedGmv = Number.isFinite(rankedTotalGmv)
    ? `Rp\u00a0${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(rankedTotalGmv)}` : '—'

  return <section className={styles.chartCard} aria-label="Shopee sales snapshot">
    <div className={styles.viewHeader}>
      <div className={styles.viewPicker}>
        <h3>Sales Performance Metrics</h3>
        <select aria-label="Sales performance view" value={view}
          onChange={event => { setView(event.target.value); setHover(null) }}>
          <option value="orders">Order Trends</option>
          <option value="products">Top Selling Products</option>
        </select>
      </div>
      <div className={styles.chartControls}>
        {view === 'orders' && <div className={styles.metricToggle} role="group" aria-label="Chart metric">
          <button type="button" className={metric === 'orders' ? styles.metricActive : ''} aria-pressed={metric === 'orders'} onClick={() => { setMetric('orders'); setHover(null) }}>Order</button>
          <button type="button" className={metric === 'quantity' ? styles.metricActive : ''} aria-pressed={metric === 'quantity'} onClick={() => { setMetric('quantity'); setHover(null) }}>Product</button>
          <button type="button" className={metric === 'gmv' ? styles.metricActive : ''} aria-pressed={metric === 'gmv'} onClick={() => { setMetric('gmv'); setHover(null) }}>GMV</button>
        </div>}
        {view === 'products' && <div className={styles.metricToggle} role="group" aria-label="Product display">
          <button type="button" className={productDisplay === 'list' ? styles.metricActive : ''}
            aria-pressed={productDisplay === 'list'} onClick={() => setProductDisplay('list')}>List</button>
          <button type="button" className={productDisplay === 'chart' ? styles.metricActive : ''}
            aria-pressed={productDisplay === 'chart'} onClick={() => setProductDisplay('chart')}>Line</button>
          <button type="button" className={productDisplay === 'pareto' ? styles.metricActive : ''}
            aria-pressed={productDisplay === 'pareto'} onClick={() => setProductDisplay('pareto')}>Pareto</button>
        </div>}
        <div className={styles.metricToggle} role="group" aria-label="Chart interval">
          {['daily', 'monthly', 'annually'].map(option => <button key={option} type="button" className={period === option ? styles.metricActive : ''}
            aria-pressed={period === option} onClick={() => {
              updateRange({ period: option,
                fromKey: view === 'products' && option === 'daily' ? today
                  : periodKey(startForPeriod(today, option), option),
                toKey: periodKey(today, option) })
              setHover(null)
            }}>{option === 'annually' ? 'Year' : option === 'monthly' ? 'Month' : 'Day'}</button>)}
        </div>
        <div className={styles.chartDates}>
          <PeriodDateField label="From" period={period} value={fromKey} today={today}
            onChange={value => updateRange({ fromKey: value })} />
          <span className={styles.dateSeparator} aria-hidden="true">||</span>
          <PeriodDateField label="To" period={period} value={toKey} today={today}
            onChange={value => updateRange({ toKey: value })} />
        </div>
      </div>
    </div>
    {view === 'orders' ? <>
    <div className={styles.chartSummary}><strong>{result ? formatMetric(total) : '—'}</strong><span>{metricLabel} · {dateLabel(from)}–{dateLabel(to)}{busy && result && !result.complete ? ` · Syncing ${result.completed}/${result.windowCount} time windows · ${result.pagesSynced} pages` : ''}{error && result ? ' · Cached data' : ''}</span></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div ref={chartRef} className={styles.chartViewport} aria-busy={busy}>
      {result ? <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img"
        aria-label={`${metricLabel} ${period} trend, total ${formatMetric(total)} from ${from} to ${to}`}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const pointX = (event.clientX - rect.left) * width / rect.width
          const index = Math.max(0, Math.min(points.length - 1, Math.round((pointX - plot.left) * (points.length - 1) / plotWidth)))
          setHover(points.length ? index : null)
        }} onPointerLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
          <line x1={plot.left} x2={width - plot.right} y1={y(step * tick)} y2={y(step * tick)} className={styles.chartGrid} />
          <text x={plot.left - 10} y={y(step * tick) + 4} textAnchor="end" className={styles.chartAxis}>{formatAxis(step * tick)}</text>
        </g>)}
        {line && <>{!missingGmv && <path d={`${line} L ${x(points.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} className={styles.chartArea} />}
          <path d={line} className={styles.chartLine} /></>}
        {knownValues.length === 1 && <circle cx={x(values.findIndex(Number.isFinite))} cy={y(knownValues[0])} r="4" className={styles.chartPoint} />}
        {points.map((point, index) => (index % tickEvery === 0 || index === points.length - 1) && <text key={point.date} x={x(index)} y={height - 13}
          textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'} className={styles.chartAxis}>{pointLabel(point.date)}</text>)}
        {hover !== null && <><line x1={x(hover)} x2={x(hover)} y1={plot.top} y2={y(0)} className={styles.chartCrosshair} />
          {Number.isFinite(values[hover]) && <circle cx={x(hover)} cy={y(values[hover])} r="5" className={styles.chartPoint} />}</>}
      </svg> : <div className={styles.chartPlaceholder}>{busy ? 'Loading Shopee data…' : error ? 'Chart unavailable.' : 'No data yet.'}</div>}
      {hover !== null && !busy && points[hover] && <div className={styles.chartTooltip} style={{ left: Math.min(x(hover), width - 160), top: Number.isFinite(values[hover]) ? Math.max(14, y(values[hover]) - 68) : 14 }} role="tooltip">
        <strong>{pointLabel(points[hover].date)}</strong><span>{metricLabel}: {formatMetric(values[hover])}</span>
      </div>}
      {busy && result && <div className={styles.chartLoading}>Loading order data…</div>}
    </div>
    {result && missingGmv && <p className={styles.chartEmpty}>GMV is unavailable for dates with missing item prices.</p>}
    {result && !busy && !error && total === 0 && <p className={styles.chartEmpty}>No {metric === 'orders' ? 'orders' : metric === 'quantity' ? 'products sold' : 'GMV'} in this period.</p>}
    </> : <>
      <div className={`${styles.chartSummary} ${styles.productSummary}`}>
        <div className={styles.productSummaryMetric}><strong>{result ? format(rankedTotalQty) : '—'}</strong><span>Total Qty,</span></div>
        <div className={styles.productSummaryGmv}><span>worth</span>
          <div className={styles.productSummaryMetric}><strong>{formattedGmv}</strong><span>Total GMV</span></div>
        </div>
        <span className={styles.productSummaryContext}>· {result ? `${format(rankedSkuCount)} ${search.trim() ? 'matching ' : ''}products` : '—'} · {dateLabel(from)}–{dateLabel(to)}</span>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {productDisplay === 'list'
        ? <ProductRanking products={result?.allProducts || result?.products || []} categories={result?.categories || []}
          totalProducts={result?.totalProducts}
          totalUnits={result?.totalUnits} totalGmv={result?.totalGmv}
          missingItemOrders={result?.missingItemOrders} missingPriceOrders={result?.missingPriceOrders}
          busy={busy} search={search} />
        : productDisplay === 'pareto'
          ? <ProductPareto result={result} busy={busy} search={search} />
          : <TopProductChart shopId={shopId} from={from} to={to} period={period} search={search} ordersBusy={busy} />}
    </>}
    <p className={styles.chartFootnote}>* Excludes cancelled and unpaid orders.</p>
  </section>
}

function StockPreview({ shopId }) {
  const [result, setResult] = useState(null)
  const [offset, setOffset] = useState(0)
  const [trail, setTrail] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matrix = stockMatrix(result?.rows || [])

  const load = useCallback(async (start, previous, signal) => {
    setBusy(true)
    setError('')
    try {
      const data = await readData({ kind: 'stock', shopId, offset: start }, signal)
      if (signal?.aborted) return
      setResult(data)
      setOffset(start)
      setTrail(previous)
    } catch (err) {
      if (!signal?.aborted) setError(err.message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }, [shopId])

  useEffect(() => {
    const controller = new AbortController()
    void load(0, [], controller.signal)
    return () => controller.abort()
  }, [load])

  return <section className={inventoryStyles.inventorySnapshotShell} aria-label="Shopee inventory snapshot">
    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && !result && <div className={inventoryStyles.inventoryTableWrap} aria-busy="true"><div className={styles.skeleton} /></div>}
    {result && <div aria-live="polite">
      {!!result.incomplete && <p className={styles.error}>{result.incomplete} products could not be loaded completely. Try again.</p>}
      {!result.rows.length ? <div className={inventoryStyles.inventoryEmptyState}>No Shopee stock to display.</div> :
        <div className={inventoryStyles.inventoryTableWrap}>
          <table className={`${inventoryStyles.inventoryTable} ${inventoryStyles.inventoryMatrixTable}`}>
            <thead><tr><th>Product Name</th>{matrix.sizes.map(size => <th key={size} className={inventoryStyles.inventoryQtyCell}>{size === 'Tanpa ukuran' ? 'No size' : size === 'Ukuran tidak tersedia' ? 'Size unavailable' : size}</th>)}<th className={inventoryStyles.inventoryQtyCell}>Total</th></tr></thead>
            <tbody>{matrix.products.map(product => <tr key={product.key}>
              <td><strong>{String(product.name || '—').toLocaleUpperCase('id-ID')}</strong></td>
              {matrix.sizes.map(size => {
                const cell = product.sizeQty.get(size)
                return <td key={size} className={inventoryStyles.inventoryQtyCell}>{cell?.hasStock ? cell.qty.toLocaleString('en-US') : '—'}</td>
              })}
              <td className={inventoryStyles.inventoryQtyCell}>{product.hasStock ? product.total.toLocaleString('en-US') : '—'}</td>
            </tr>)}</tbody>
            <tfoot><tr><th>Total</th>{matrix.sizes.map(size => <th key={size} className={inventoryStyles.inventoryQtyCell}>{matrix.products.reduce((sum, product) => sum + (product.sizeQty.get(size)?.qty || 0), 0).toLocaleString('en-US')}</th>)}<th className={inventoryStyles.inventoryQtyCell}>{matrix.products.reduce((sum, product) => sum + product.total, 0).toLocaleString('en-US')}</th></tr></tfoot>
          </table>
        </div>}
      {(trail.length > 0 || result.next !== null) && <div className={styles.paging}>
        <button type="button" disabled={busy || !trail.length}
          onClick={() => load(trail.at(-1), trail.slice(0, -1))}>Previous</button>
        <button type="button" disabled={busy || result.next === null}
          onClick={() => load(result.next, [...trail, offset])}>Next</button>
      </div>}
    </div>}
  </section>
}

function ShopPreview({ shop, today, search, onUpdated }) {
  const shopId = shop.id
  return <div className={styles.preview}>
    <OrdersPreview key={'orders-' + shopId} shopId={shopId} today={today} search={search} onUpdated={onUpdated} />
  </div>
}

export default function SalesSnapshot({ stockOnly = false, search = '', onUpdated }) {
  const [state, setState] = useState({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    async function loadShops() {
      try {
        const response = await fetch('/api/shopee/read', { cache: 'no-store', signal: controller.signal })
        const data = await response.json()
        if (!controller.signal.aborted) setState(data)
      } catch {
        if (!controller.signal.aborted) setState({ status: 'read_failed' })
      }
    }
    void loadShops()
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setState({ status: 'loading' })
    setAttempt(value => value + 1)
  }

  if (state.status === 'loading') return <div className={inventoryStyles.inventorySnapshotShell} aria-busy="true">
    <div className={inventoryStyles.inventoryTableWrap}><div className={styles.skeleton} /></div>
  </div>
  if (state.status !== 'ok') return <section className={styles.panel}>
    <h2>{stockOnly ? 'Inventory Snapshot' : 'Sales Snapshot'}</h2>
    <p role="alert">{messages[state.status] || messages.read_failed}</p>
    {!!state.issues?.length && <ul>{state.issues.map(issue => <li key={issue.name}>
      {issue.name} · {issue.reason === 'missing' ? 'Missing' : 'Invalid format'}
    </li>)}</ul>}
    <button type="button" onClick={retry}>Try again</button>
  </section>
  if (!state.shops.length) return <section className={styles.panel}>
    <h2>{stockOnly ? 'Inventory Snapshot' : 'Sales Snapshot'}</h2>
    <p>No Shopee shop connected.</p>
    <Link href="/dashboard/integrations/shopee">Open Shopee Integration</Link>
  </section>
  return stockOnly ? <StockPreview key={'stock-' + state.shops[0].id} shopId={state.shops[0].id} />
    : <ShopPreview shop={state.shops[0]} today={state.today} search={search} onUpdated={onUpdated} />
}
