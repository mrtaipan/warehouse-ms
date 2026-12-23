'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { dateChunks, dateRangeDays } from '@/lib/shopee/order-cache-utils.mjs'
import { financeTrend } from '@/lib/shopee/finance-utils.mjs'
import styles from './sales-revenue.module.css'

const messages = {
  unauthorized: 'Access denied. Check your Financial Reporting permission.',
  configuration_error: 'Shopee configuration is incomplete.',
  invalid_period: 'Check the start and end dates.',
  invalid_request: 'Invalid request.',
  shop_unavailable: 'No Shopee shop is connected.',
  cache_unavailable: 'Financial data cache is unavailable.',
  reauthorize: 'Reconnect the Shopee shop to continue.',
  token_unavailable: 'Shopee session refresh is unavailable. Try again or reconnect the shop.',
  read_failed: 'Unable to load Shopee financial data.',
  invalid_response: 'Shopee returned incomplete financial data.',
  invalid_income_response: 'Shopee returned an unexpected released-income response. Sync is paused.',
  invalid_detail_response: 'Shopee returned an unexpected order-finance response. Sync is paused.'
}

const money = value => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0
}).format(Number(value) || 0)
const compact = value => new Intl.NumberFormat('en-US', {
  notation: 'compact', maximumFractionDigits: 1
}).format(value)
const monthLabel = value => new Intl.DateTimeFormat('en-US', {
  month: 'short', year: 'numeric'
}).format(new Date(`${value}-01T00:00:00Z`))

async function requestData(path, body, signal) {
  let response, data
  try {
    response = await fetch(path, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal }
      : { cache: 'no-store', signal })
    data = await response.json()
  } catch { throw new Error('Unable to reach the server. Try again.') }
  if (!response.ok || data.status !== 'ok') {
    throw new Error((messages[data.status] || messages.read_failed) +
      (data.code ? ` · ${data.code}` : ''))
  }
  return data
}

function startForPeriod(today, interval) {
  const date = new Date(`${today}T00:00:00Z`)
  if (interval === 'monthly') {
    date.setUTCDate(1)
    date.setUTCMonth(date.getUTCMonth() - 2)
  } else if (interval === 'annually') {
    date.setUTCMonth(0, 1)
    date.setUTCFullYear(date.getUTCFullYear() - 2)
  } else date.setUTCDate(date.getUTCDate() - 29)
  return date.toISOString().slice(0, 10)
}

const metrics = [
  { key: 'gross', label: 'Revenue' },
  { key: 'released', label: 'Released Income' },
  { key: 'potential', label: 'Potential Income' },
  { key: 'fees', label: 'Platform Fees' }
]

export default function SalesRevenueClient({ today }) {
  const [interval, setInterval] = useState('monthly')
  const [from, setFrom] = useState(() => startForPeriod(today, 'monthly'))
  const [to, setTo] = useState(today)
  const [metric, setMetric] = useState('gross')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [error, setError] = useState('')
  const [hover, setHover] = useState(null)
  const [width, setWidth] = useState(900)
  const chartRef = useRef(null)
  const syncJob = useRef(null)
  const syncController = useRef(null)
  const [syncPending, setSyncPending] = useState(false)

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const measure = () => setWidth(Math.max(640, element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const getSnapshot = useCallback((range, signal) =>
    requestData(`/api/shopee/finance?${new URLSearchParams(range)}`, null, signal), [])

  const load = useCallback(async (range, signal) => {
    setBusy(true)
    setError('')
    setResult(null)
    setHover(null)
    try {
      if (!range.from || !range.to || range.from > range.to || range.to > today) {
        throw new Error(messages.invalid_period)
      }
      const snapshot = await getSnapshot(range, signal)
      if (!signal.aborted) setResult(snapshot)
    } catch (issue) {
      if (!signal.aborted) setError(issue.message)
    } finally {
      if (!signal.aborted) { setBusy(false); setPhase('') }
    }
  }, [today, getSnapshot])

  useEffect(() => {
    const controller = new AbortController()
    syncJob.current = null
    syncController.current = null
    setSyncPending(false)
    setPhase('')
    void load({ from, to }, controller.signal)
    return () => { controller.abort(); syncController.current?.abort() }
  }, [load, from, to])

  async function syncSelected() {
    if (!result || busy || syncController.current) return
    const controller = new AbortController()
    syncController.current = controller
    const range = { from, to }
    const { signal } = controller
    setBusy(true)
    setError('')
    try {
      if (!syncJob.current) {
        const covered = new Set(result.releaseCoverage.map(row => row.day))
        const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
        const recentRelease = new Date(Date.parse(`${today}T00:00:00Z`) - 13 * 86400000).toISOString().slice(0, 10)
        const orders = dateChunks(result.orders.days, day => !day.covered || day.date >= yesterday)
          .map(chunk => ({ type: 'orders', chunk, page: null }))
        // A payout may occur after the selected order date range.
        const releases = dateChunks(dateRangeDays(from, today), day => !covered.has(day.date) || day.date >= recentRelease, 14)
          .map(chunk => ({ type: 'releases', chunk, cursor: '' }))
        syncJob.current = { tasks: [...orders, ...releases], index: 0, asOf: Math.floor(Date.now() / 1000) }
      }
      const job = syncJob.current
      const shopId = result.shopId
      // Bound each click to five upstream requests, retaining the cursor for Continue.
      for (let requests = 0; requests < 5 && !signal.aborted; requests++) {
        const task = job.tasks[job.index]
        if (!task) {
          setPhase('Loading order finance')
          const response = await requestData('/api/shopee/finance', {
            action: 'detail-batch', shopId, ...range
          }, signal)
          if (!response.hasMore || !response.processed) {
            syncJob.current = null
            break
          }
        } else if (task.type === 'orders') {
          setPhase(`Updating orders · ${task.chunk.from}`)
          const response = await requestData('/api/shopee/order-cache', {
            action: 'page', shopId, ...task.chunk, timeRangeField: 'create_time',
            page: { ...(task.page || { window: 0, cursor: '' }), asOf: job.asOf }
          }, signal)
          if (response.next && response.next.window !== 0) throw new Error('Invalid Shopee pagination.')
          if (task.page && response.next?.cursor === task.page.cursor) throw new Error('Invalid Shopee pagination.')
          task.page = response.next
          if (!task.page) job.index++
        } else {
          setPhase(`Checking released income · ${task.chunk.from}`)
          const response = await requestData('/api/shopee/finance', {
            action: 'release-page', shopId, ...task.chunk, cursor: task.cursor
          }, signal)
          if (response.next && response.next === task.cursor) throw new Error('Invalid Shopee pagination.')
          task.cursor = response.next || ''
          if (!task.cursor) job.index++
        }
      }
      if (!signal.aborted) {
        const snapshot = await getSnapshot(range, signal)
        if (!signal.aborted) { setResult(snapshot); setSyncPending(Boolean(syncJob.current)) }
      }
    } catch (issue) {
      if (!signal.aborted) { setError(issue.message); setSyncPending(Boolean(syncJob.current)) }
    } finally {
      if (syncController.current === controller) syncController.current = null
      if (!signal.aborted) { setBusy(false); setPhase('') }
    }
  }

  const finance = result?.finance
  const totals = finance?.totals || {}
  const orderCount = result?.orders?.days.reduce((sum, day) => sum + day.orders, 0) || 0
  const uncoveredOrderDays = result?.orders?.days.filter(day => !day.covered).length || 0
  const incomplete = Number(finance?.awaitingDetails || 0) + Number(finance?.unavailableDetails || 0)
  const coveredReleaseDays = new Set(result?.releaseCoverage.map(row => row.day) || [])
  const unreconciledDays = result ? dateRangeDays(from, today)
    .filter(day => !coveredReleaseDays.has(day.date)).length : 0
  const noMoneyYet = orderCount > 0 && Number(totals.gross || 0) === 0 && incomplete > 0
  const feeRate = Number(totals.gross) > 0
    ? (Number(totals.fees) || 0) / Number(totals.gross) * 100 : null
  const points = financeTrend(finance?.days || [], interval)
  const values = points.map(point => Number(point[metric]) || 0)
  const maximum = Math.max(0, ...values)
  const step = Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const height = 320
  const plot = { left: 64, right: 16, top: 24, bottom: 44 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const x = index => plot.left + (points.length > 1
    ? index * plotWidth / (points.length - 1) : plotWidth / 2)
  const y = value => plot.top + plotHeight * (1 - value / ceiling)
  const line = values.map((value, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(value)}`).join(' ')
  const tickEvery = Math.max(1, Math.ceil(points.length / 7))
  const label = value => interval === 'annually' ? value : interval === 'monthly'
    ? monthLabel(value) : value.slice(5)
  const metricLabel = metrics.find(item => item.key === metric)?.label || 'Revenue'

  return <main className={styles.page}>
    <div className={styles.heading}><div><p className={styles.eyebrow}>Arkline Financial Management</p>
      <h1>Sales Revenue</h1><p>Sales income and platform costs by order date.</p></div>
      <span className={styles.source}>Shopee · IDR</span></div>
    <div className={styles.cards}>
      <article className={styles.card}><span>Revenue</span><strong>{!result || noMoneyYet ? '—' : money(totals.gross)}</strong>
        <small>Product sales after seller discounts, before platform fees</small></article>
      <article className={styles.card}><span>Released Income</span><strong>{result ? money(totals.released) : '—'}</strong>
        <small>Funds released to the seller balance</small></article>
      <article className={styles.card}><span>Potential Income</span><strong>{!result || noMoneyYet ? '—' : money(totals.potential)}</strong>
        <small>Estimated income from active orders not yet released</small></article>
      <article className={styles.card}><span>Platform Fees</span><strong>{!result || noMoneyYet ? '—' : money(totals.fees)}</strong>
        <small className={styles.feeRate}>{feeRate === null ? '—' : `${feeRate.toFixed(1)}%`} of Revenue</small></article>
    </div>
    <section className={styles.chartCard} aria-label="Sales revenue trend">
      <div className={styles.controls}>
        <div className={styles.toggle} role="group" aria-label="Chart metric">
          {metrics.map(item => <button key={item.key} type="button"
            className={metric === item.key ? styles.active : ''} aria-pressed={metric === item.key}
            onClick={() => { setMetric(item.key); setHover(null) }}>{item.label}</button>)}
        </div>
        <div className={styles.toggle} role="group" aria-label="Chart interval">
          {['daily', 'monthly', 'annually'].map(option => <button key={option} type="button"
            className={interval === option ? styles.active : ''} aria-pressed={interval === option}
            onClick={() => { setInterval(option); setFrom(startForPeriod(today, option)); setTo(today); setHover(null) }}>
            {option === 'annually' ? 'Annually' : option === 'monthly' ? 'Monthly' : 'Daily'}
          </button>)}
        </div>
        <div className={styles.dates}>
          <label>From<input type="date" value={from} max={to} onChange={event => setFrom(event.target.value)} /></label>
          <label>To<input type="date" value={to} min={from} max={today} onChange={event => setTo(event.target.value)} /></label>
        </div>
        <button type="button" className={styles.syncButton} disabled={busy || !result}
          onClick={syncSelected}>{syncPending ? 'Continue sync' : 'Sync selected period'}</button>
      </div>
      <div className={styles.chartTitle}><div><h2>{metricLabel} Trend</h2>
        <p>Order date · WIB · Excludes cancelled and unpaid orders</p></div>
        {busy && <span role="status">{phase || 'Loading Shopee data…'}</span>}</div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {!!uncoveredOrderDays && <p className={styles.notice} role="status">
        Order cache is incomplete for {uncoveredOrderDays.toLocaleString('en-US')} days. Sync to update the chart.
      </p>}
      {!!incomplete && <p className={styles.notice} role="status">
        {incomplete.toLocaleString('en-US')} orders still need financial details. Totals are partial.
      </p>}
      {!!unreconciledDays && <p className={styles.notice} role="status">
        Released income is not yet checked for {unreconciledDays.toLocaleString('en-US')} days. Sync to update partial totals.
      </p>}
      {syncPending && <p className={styles.notice} role="status">Sync paused. Continue to process the next batch.</p>}
      <div ref={chartRef} className={styles.viewport} aria-busy={busy}>
        {result ? <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height}
          role="img" aria-label={`${metricLabel} trend by ${interval} order date`}
          onPointerMove={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            const pointX = (event.clientX - rect.left) * width / rect.width
            const index = Math.max(0, Math.min(points.length - 1,
              Math.round((pointX - plot.left) * (points.length - 1) / plotWidth)))
            setHover(points.length ? index : null)
          }} onPointerLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
            <line x1={plot.left} x2={width - plot.right} y1={y(step * tick)} y2={y(step * tick)} className={styles.grid} />
            <text x={plot.left - 9} y={y(step * tick) + 4} textAnchor="end" className={styles.axis}>{compact(step * tick)}</text>
          </g>)}
          {line && <><path d={`${line} L ${x(points.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} className={styles.area} />
            <path d={line} className={styles.line} /></>}
          {points.map((point, index) => (index % tickEvery === 0 || index === points.length - 1) &&
            <text key={point.date} x={x(index)} y={height - 12} textAnchor="middle" className={styles.axis}>{label(point.date)}</text>)}
          {hover !== null && points[hover] && <><line x1={x(hover)} x2={x(hover)} y1={plot.top} y2={y(0)} className={styles.crosshair} />
            <circle cx={x(hover)} cy={y(values[hover])} r="5" className={styles.point} /></>}
        </svg> : <div className={styles.placeholder}>{busy ? 'Loading Shopee financial data…' : 'No data yet.'}</div>}
        {hover !== null && points[hover] && <div className={styles.tooltip} role="tooltip"
          style={{ left: Math.min(x(hover), width - 170), top: Math.max(12, y(values[hover]) - 66) }}>
          <strong>{label(points[hover].date)}</strong><span>{metricLabel}: {money(values[hover])}</span>
        </div>}
      </div>
      {result && !busy && maximum === 0 && <p className={styles.empty}>No {metricLabel.toLowerCase()} in this period.</p>}
    </section>
    <p className={styles.method}>Platform Fees include Shopee commission, service, transaction, campaign,
      affiliate and per-sale ads, and order processing fees when present. Transaction fee aliases are counted once.
      Platform Fees % = Platform Fees ÷ Revenue. Shipping, seller discounts and taxes are excluded from Platform Fees.</p>
  </main>
}
