'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import styles from './sales-snapshot.module.css'
import inventoryStyles from './progress-overview.module.css'
import { aggregateOrderTrend, orderTrend, stockMatrix } from '../../../../lib/shopee/read-utils.mjs'

const messages = {
  unauthorized: 'Access denied. Check your session.',
  configuration_error: 'Shopee configuration is incomplete.',
  invalid_period: 'Check the start and end dates.',
  invalid_request: 'Invalid request.',
  reauthorize: 'Reconnect the Shopee shop to continue.',
  read_failed: 'Unable to load Shopee data. Try again.'
}

async function readData(body, signal) {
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

function OrdersPreview({ shopId, today }) {
  const [period, setPeriod] = useState('monthly')
  const [from, setFrom] = useState(() => startForPeriod(today, 'monthly'))
  const [to, setTo] = useState(today)
  const [metric, setMetric] = useState('orders')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState(null)
  const chartRef = useRef(null)
  const cachedRange = useRef(null)
  const [width, setWidth] = useState(900)

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const measure = () => setWidth(Math.max(640, element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const load = useCallback(async (range, signal) => {
    setBusy(true)
    setError('')
    setHover(null)
    const cached = cachedRange.current
    if (cached && Date.now() - cached.loadedAt < 5 * 60 * 1000 &&
      range.from >= cached.from && range.to <= cached.to) {
      setResult({ days: orderTrend(cached.orders, range.from, range.to),
        incomplete: cached.incomplete, complete: true })
      setBusy(false)
      return
    }
    setResult(null)
    try {
      const start = Date.parse(`${range.from}T00:00:00Z`)
      const end = Date.parse(`${range.to}T00:00:00Z`)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || range.to > today) {
        throw new Error(messages.invalid_period)
      }
      const windowCount = Math.ceil((Math.floor((end - start) / 86400000) + 1) / 15)
      const orders = []
      let incomplete = 0
      let pages = 0
      let nextWindow = 0
      let completed = 0
      let stopped = false
      async function worker() {
        try {
          while (nextWindow < windowCount && !signal?.aborted && !stopped) {
            const windowIndex = nextWindow++
            let page = { window: windowIndex, cursor: '' }
            do {
              const data = await readData({ kind: 'orders', shopId, ...range, page }, signal)
              if (signal?.aborted || stopped) return
              orders.push(...data.orders)
              incomplete += data.incomplete || 0
              if (++pages > 200) throw new Error('Too many orders to display. Choose a shorter date range.')
              page = data.next?.window === windowIndex ? data.next : null
            } while (page && !signal?.aborted && !stopped)
            if (signal?.aborted || stopped) return
            completed += 1
            setResult({ days: orderTrend(orders, range.from, range.to), incomplete,
              complete: false, completed, windowCount })
          }
        } catch (error) {
          stopped = true
          throw error
        }
      }
      await Promise.all(Array.from({ length: Math.min(2, windowCount) }, worker))
      if (signal?.aborted) return
      cachedRange.current = { ...range, orders, incomplete, loadedAt: Date.now() }
      setResult({ days: orderTrend(orders, range.from, range.to), incomplete, complete: true })
    } catch (err) {
      if (!signal?.aborted) setError(err.message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }, [shopId, today])

  useEffect(() => {
    const controller = new AbortController()
    void load({ from, to }, controller.signal)
    return () => controller.abort()
  }, [load, from, to])

  const points = aggregateOrderTrend(result?.days || [], period)
  const values = points.map(point => point[metric])
  const maximum = Math.max(0, ...values)
  const step = Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const height = 320
  const plot = { left: 48, right: 16, top: 22, bottom: 44 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const x = index => plot.left + (points.length > 1 ? index * plotWidth / (points.length - 1) : plotWidth / 2)
  const y = value => plot.top + plotHeight * (1 - value / ceiling)
  const line = values.map((value, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(value)}`).join(' ')
  const tickEvery = Math.max(1, Math.ceil(points.length / 7))
  const format = value => new Intl.NumberFormat('en-US').format(value)
  const dateLabel = date => date && !Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    ? new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T00:00:00Z`)) : '—'
  const pointLabel = date => period === 'annually' ? date : period === 'monthly'
    ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(new Date(`${date}-01T00:00:00Z`)) : dateLabel(date)
  const metricLabel = metric === 'orders' ? 'Orders' : 'Products Sold'
  const total = values.reduce((sum, value) => sum + value, 0)

  return <section className={styles.chartCard} aria-label="Shopee sales trend">
    <div className={styles.chartControls}>
      <div className={styles.metricToggle} role="group" aria-label="Chart metric">
        <button type="button" className={metric === 'orders' ? styles.metricActive : ''} aria-pressed={metric === 'orders'} onClick={() => { setMetric('orders'); setHover(null) }}>Orders</button>
        <button type="button" className={metric === 'quantity' ? styles.metricActive : ''} aria-pressed={metric === 'quantity'} onClick={() => { setMetric('quantity'); setHover(null) }}>Products Sold</button>
      </div>
      <div className={styles.metricToggle} role="group" aria-label="Chart interval">
        {['daily', 'monthly', 'annually'].map(option => <button key={option} type="button" className={period === option ? styles.metricActive : ''}
          aria-pressed={period === option} onClick={() => {
            setPeriod(option)
            setFrom(startForPeriod(today, option))
            setTo(today)
            setHover(null)
          }}>{option === 'annually' ? 'Annually' : option === 'monthly' ? 'Monthly' : 'Daily'}</button>)}
      </div>
      <div className={styles.chartDates}>
        <label>From<input type="date" value={from} max={to || today} onChange={event => setFrom(event.target.value)} required /></label>
        <label>To<input type="date" value={to} min={from} max={today} onChange={event => setTo(event.target.value)} required /></label>
      </div>
    </div>
    <div className={styles.chartSummary}><strong>{result ? format(total) : '—'}</strong><span>{metricLabel} · {dateLabel(from)}–{dateLabel(to)} · WIB · Excludes cancelled and unpaid orders{result && !result.complete ? ` · Loading ${result.completed}/${result.windowCount} time windows` : ''}</span></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!!result?.incomplete && <p className={styles.error}>{result.incomplete} order details are unavailable; the chart may be incomplete.</p>}
    <div ref={chartRef} className={styles.chartViewport} aria-busy={busy}>
      {result && !error ? <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img"
        aria-label={`${metricLabel} ${period} trend, total ${format(total)} from ${from} to ${to}`}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const pointX = (event.clientX - rect.left) * width / rect.width
          const index = Math.max(0, Math.min(points.length - 1, Math.round((pointX - plot.left) * (points.length - 1) / plotWidth)))
          setHover(points.length ? index : null)
        }} onPointerLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
          <line x1={plot.left} x2={width - plot.right} y1={y(step * tick)} y2={y(step * tick)} className={styles.chartGrid} />
          <text x={plot.left - 10} y={y(step * tick) + 4} textAnchor="end" className={styles.chartAxis}>{format(step * tick)}</text>
        </g>)}
        {line && <><path d={`${line} L ${x(points.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} className={styles.chartArea} />
          <path d={line} className={styles.chartLine} /></>}
        {points.map((point, index) => (index % tickEvery === 0 || index === points.length - 1) && <text key={point.date} x={x(index)} y={height - 13} textAnchor="middle" className={styles.chartAxis}>{pointLabel(point.date)}</text>)}
        {hover !== null && <><line x1={x(hover)} x2={x(hover)} y1={plot.top} y2={y(0)} className={styles.chartCrosshair} />
          <circle cx={x(hover)} cy={y(values[hover])} r="5" className={styles.chartPoint} /></>}
      </svg> : <div className={styles.chartPlaceholder}>{busy ? 'Loading Shopee data…' : error ? 'Chart unavailable.' : 'No data yet.'}</div>}
      {hover !== null && !busy && !error && points[hover] && <div className={styles.chartTooltip} style={{ left: Math.min(x(hover), width - 160), top: Math.max(14, y(values[hover]) - 68) }} role="tooltip">
        <strong>{pointLabel(points[hover].date)}</strong><span>{metricLabel}: {format(values[hover])}</span>
      </div>}
      {busy && result && <div className={styles.chartLoading}>Loading order data…</div>}
    </div>
    {result && !busy && !error && total === 0 && <p className={styles.chartEmpty}>No {metric === 'orders' ? 'orders' : 'products sold'} in this period.</p>}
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
    <div className={inventoryStyles.inventorySnapshotHeader}>
      <div><h3>Shopee Stock</h3></div>
      {result && <div className={inventoryStyles.inventoryRecordCount}>{matrix.products.length} products on this page</div>}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && !result && <div className={inventoryStyles.inventoryTableWrap} aria-busy="true"><div className={styles.skeleton} /></div>}
    {result && <div aria-live="polite">
      {!!result.incomplete && <p className={styles.error}>{result.incomplete} products could not be loaded completely. Try again.</p>}
      {!result.rows.length ? <div className={inventoryStyles.inventoryEmptyState}>No Shopee stock to display.</div> :
        <div className={inventoryStyles.inventoryTableWrap}>
          <table className={`${inventoryStyles.inventoryTable} ${inventoryStyles.inventoryMatrixTable}`}>
            <thead><tr><th>Item Name</th>{matrix.sizes.map(size => <th key={size} className={inventoryStyles.inventoryQtyCell}>{size === 'Tanpa ukuran' ? 'No size' : size === 'Ukuran tidak tersedia' ? 'Size unavailable' : size}</th>)}<th className={inventoryStyles.inventoryQtyCell}>Total</th></tr></thead>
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

function ShopPreview({ shop, today }) {
  const shopId = shop.id
  return <div className={styles.preview}>
    <OrdersPreview key={'orders-' + shopId} shopId={shopId} today={today} />
    <StockPreview key={'stock-' + shopId} shopId={shopId} />
  </div>
}

export default function SalesSnapshot({ reviewer = false }) {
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
    <h2>Sales Snapshot</h2>
    <p role="alert">{messages[state.status] || messages.read_failed}</p>
    {!reviewer && !!state.issues?.length && <ul>{state.issues.map(issue => <li key={issue.name}>
      {issue.name} · {issue.reason === 'missing' ? 'Missing' : 'Invalid format'}
    </li>)}</ul>}
    <button type="button" onClick={retry}>Try again</button>
  </section>
  if (!state.shops.length) return <section className={styles.panel}>
    <h2>Sales Snapshot</h2>
    <p>No Shopee shop connected.</p>
    {!reviewer && <Link href="/dashboard/integrations/shopee">Open Shopee Integration</Link>}
  </section>
  return <ShopPreview shop={state.shops[0]} today={state.today} />
}
