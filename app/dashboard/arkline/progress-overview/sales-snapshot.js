'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import styles from './sales-snapshot.module.css'
import inventoryStyles from './progress-overview.module.css'
import { orderTrend, stockMatrix } from '../../../../lib/shopee/read-utils.mjs'

const messages = {
  unauthorized: 'Akses ditolak. Periksa sesi admin.',
  configuration_error: 'Konfigurasi Shopee belum lengkap.',
  sandbox_required: 'Pratinjau ini hanya tersedia untuk Sandbox.',
  invalid_period: 'Periksa tanggal awal dan akhir.',
  invalid_request: 'Permintaan tidak valid.',
  reauthorize: 'Hubungkan ulang toko Shopee untuk melanjutkan.',
  read_failed: 'Data belum berhasil dibaca. Coba kembali.'
}

async function readData(body, signal) {
  let response, data
  try {
    response = await fetch('/api/shopee/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
    })
    data = await response.json()
  } catch {
    throw new Error('Tidak dapat menghubungi server. Coba kembali.')
  }
  if (!response.ok || data.status !== 'ok') {
    throw new Error((messages[data.status] || messages.read_failed) + (data.code ? ' · ' + data.code : ''))
  }
  return data
}

function OrdersPreview({ shopId, today }) {
  const initialFrom = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(today)
  const [metric, setMetric] = useState('orders')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState(null)
  const chartRef = useRef(null)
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

  const load = useCallback(async (period, signal) => {
    setBusy(true)
    setError('')
    setResult(null)
    setHover(null)
    try {
      const orders = []
      let page = { window: 0, cursor: '' }
      let incomplete = 0
      let pages = 0
      do {
        const data = await readData({ kind: 'orders', shopId, ...period, page }, signal)
        orders.push(...data.orders)
        incomplete += data.incomplete || 0
        page = data.next
        pages += 1
        if (pages > 200) throw new Error('Terlalu banyak order untuk ditampilkan. Pilih periode lebih singkat.')
      } while (page && !signal?.aborted)
      if (signal?.aborted) return
      setResult({ days: orderTrend(orders, period.from, period.to), incomplete })
    } catch (err) {
      if (!signal?.aborted) setError(err.message)
    } finally {
      if (!signal?.aborted) setBusy(false)
    }
  }, [shopId])

  useEffect(() => {
    const controller = new AbortController()
    void load({ from, to }, controller.signal)
    return () => controller.abort()
  }, [load, from, to])

  const days = result?.days || []
  const values = days.map(day => day[metric])
  const maximum = Math.max(0, ...values)
  const step = Math.max(1, Math.ceil(maximum / 4))
  const ceiling = step * 4
  const height = 320
  const plot = { left: 48, right: 16, top: 22, bottom: 44 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const x = index => plot.left + (days.length > 1 ? index * plotWidth / (days.length - 1) : plotWidth / 2)
  const y = value => plot.top + plotHeight * (1 - value / ceiling)
  const line = values.map((value, index) => `${index ? 'L' : 'M'} ${x(index)} ${y(value)}`).join(' ')
  const tickEvery = Math.max(1, Math.ceil(days.length / 7))
  const format = value => new Intl.NumberFormat('id-ID').format(value)
  const dateLabel = date => date && !Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00Z`)) : '—'
  const metricLabel = metric === 'orders' ? 'Order' : 'Kuantitas Produk'
  const total = values.reduce((sum, value) => sum + value, 0)

  return <section className={styles.chartCard} aria-label="Tren penjualan Shopee">
    <div className={styles.chartControls}>
      <div className={styles.metricToggle} role="group" aria-label="Metrik chart">
        <button type="button" className={metric === 'orders' ? styles.metricActive : ''} aria-pressed={metric === 'orders'} onClick={() => { setMetric('orders'); setHover(null) }}>Order</button>
        <button type="button" className={metric === 'quantity' ? styles.metricActive : ''} aria-pressed={metric === 'quantity'} onClick={() => { setMetric('quantity'); setHover(null) }}>Kuantitas Produk</button>
      </div>
      <div className={styles.chartDates}>
        <label>Dari<input type="date" value={from} max={to || today} onChange={event => setFrom(event.target.value)} required /></label>
        <label>Sampai<input type="date" value={to} min={from} max={today} onChange={event => setTo(event.target.value)} required /></label>
      </div>
    </div>
    <div className={styles.chartSummary}><strong>{result ? format(total) : '—'}</strong><span>{metric === 'orders' ? 'order' : 'unit produk'} · {dateLabel(from)}–{dateLabel(to)} · WIB</span></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!!result?.incomplete && <p className={styles.error}>{result.incomplete} detail order tidak tersedia; grafik bisa kurang lengkap.</p>}
    <div ref={chartRef} className={styles.chartViewport} aria-busy={busy}>
      {result && !error ? <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img"
        aria-label={`Tren ${metricLabel.toLowerCase()} harian, total ${format(total)} pada periode ${from} sampai ${to}`}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const pointX = (event.clientX - rect.left) * width / rect.width
          const index = Math.max(0, Math.min(days.length - 1, Math.round((pointX - plot.left) * (days.length - 1) / plotWidth)))
          setHover(days.length ? index : null)
        }} onPointerLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
          <line x1={plot.left} x2={width - plot.right} y1={y(step * tick)} y2={y(step * tick)} className={styles.chartGrid} />
          <text x={plot.left - 10} y={y(step * tick) + 4} textAnchor="end" className={styles.chartAxis}>{format(step * tick)}</text>
        </g>)}
        {line && <><path d={`${line} L ${x(days.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} className={styles.chartArea} />
          <path d={line} className={styles.chartLine} /></>}
        {days.map((day, index) => (index % tickEvery === 0 || index === days.length - 1) && <text key={day.date} x={x(index)} y={height - 13} textAnchor="middle" className={styles.chartAxis}>{dateLabel(day.date)}</text>)}
        {hover !== null && <><line x1={x(hover)} x2={x(hover)} y1={plot.top} y2={y(0)} className={styles.chartCrosshair} />
          <circle cx={x(hover)} cy={y(values[hover])} r="5" className={styles.chartPoint} /></>}
      </svg> : <div className={styles.chartPlaceholder}>{busy ? 'Memuat data Shopee…' : error ? 'Grafik belum dapat ditampilkan.' : 'Belum ada data.'}</div>}
      {hover !== null && !busy && !error && days[hover] && <div className={styles.chartTooltip} style={{ left: Math.min(x(hover), width - 160), top: Math.max(14, y(values[hover]) - 68) }} role="tooltip">
        <strong>{dateLabel(days[hover].date)}</strong><span>{metricLabel}: {format(values[hover])}</span>
      </div>}
      {busy && result && <div className={styles.chartLoading}>Memperbarui grafik…</div>}
    </div>
    {result && !busy && !error && total === 0 && <p className={styles.chartEmpty}>Belum ada {metric === 'orders' ? 'order' : 'unit produk'} pada periode ini.</p>}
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
      <div><h3>Stok Shopee</h3><p>Data stok langsung dari Shopee Sandbox.</p></div>
      {result && <div className={inventoryStyles.inventoryRecordCount}>{matrix.products.length} produk pada halaman ini</div>}
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {busy && !result && <div className={inventoryStyles.inventoryTableWrap} aria-busy="true"><div className={styles.skeleton} /></div>}
    {result && <div aria-live="polite">
      {!!result.incomplete && <p className={styles.error}>{result.incomplete} produk tidak dapat dibaca lengkap. Coba ambil ulang.</p>}
      {!result.rows.length ? <div className={inventoryStyles.inventoryEmptyState}>Belum ada stok Shopee yang ditampilkan.</div> :
        <div className={inventoryStyles.inventoryTableWrap}>
          <table className={`${inventoryStyles.inventoryTable} ${inventoryStyles.inventoryMatrixTable}`}>
            <thead><tr><th>Nama Item</th>{matrix.sizes.map(size => <th key={size} className={inventoryStyles.inventoryQtyCell}>{size}</th>)}<th className={inventoryStyles.inventoryQtyCell}>Total</th></tr></thead>
            <tbody>{matrix.products.map(product => <tr key={product.key}>
              <td><strong>{product.name || '—'}</strong>{product.sku && <small>{product.sku}</small>}</td>
              {matrix.sizes.map(size => {
                const cell = product.sizeQty.get(size)
                return <td key={size} className={inventoryStyles.inventoryQtyCell}>{cell?.hasStock ? cell.qty.toLocaleString('id-ID') : '—'}</td>
              })}
              <td className={inventoryStyles.inventoryQtyCell}>{product.hasStock ? product.total.toLocaleString('id-ID') : '—'}</td>
            </tr>)}</tbody>
            <tfoot><tr><th>Total</th>{matrix.sizes.map(size => <th key={size} className={inventoryStyles.inventoryQtyCell}>{matrix.products.reduce((sum, product) => sum + (product.sizeQty.get(size)?.qty || 0), 0).toLocaleString('id-ID')}</th>)}<th className={inventoryStyles.inventoryQtyCell}>{matrix.products.reduce((sum, product) => sum + product.total, 0).toLocaleString('id-ID')}</th></tr></tfoot>
          </table>
        </div>}
      {(trail.length > 0 || result.next !== null) && <div className={styles.paging}>
        <button type="button" disabled={busy || !trail.length}
          onClick={() => load(trail.at(-1), trail.slice(0, -1))}>Sebelumnya</button>
        <button type="button" disabled={busy || result.next === null}
          onClick={() => load(result.next, [...trail, offset])}>Berikutnya</button>
      </div>}
    </div>}
  </section>
}

function ShopPreview({ shop, today, reviewer = false }) {
  const shopId = shop.id
  return <div className={styles.preview}>
    <OrdersPreview key={'orders-' + shopId} shopId={shopId} today={today} />
    <StockPreview key={'stock-' + shopId} shopId={shopId} />
    {!reviewer && <details className={styles.guide}>
      <summary>Jika data Sandbox masih kosong</summary>
      <ol>
        <li>Di <a href="https://open.shopee.com/myconsole/management/app" target="_blank" rel="noreferrer">Shopee Open Platform</a>, buka Tools → Test Account-Sandbox v2 → Login Seller Center untuk toko yang terhubung.</li>
        <li>Buat produk uji secara manual di Seller Center Sandbox.</li>
        <li>Untuk order uji, buka Tools → Test Order → Create Test Order, pilih toko dan produk, lalu buat order. Shopee menyarankan menunggu sekitar 5 menit.</li>
        <li>Kembali ke sini. Stok dan order akan dimuat otomatis.</li>
      </ol>
    </details>}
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
      {issue.name} · {issue.reason === 'missing' ? 'Belum diisi' : 'Format tidak valid'}
    </li>)}</ul>}
    <button type="button" onClick={retry}>Coba lagi</button>
  </section>
  if (!state.shops.length) return <section className={styles.panel}>
    <h2>Sales Snapshot</h2>
    <p>Belum ada toko Sandbox terhubung.</p>
    {!reviewer && <Link href="/dashboard/integrations/shopee">Buka Integrasi Shopee</Link>}
  </section>
  return <ShopPreview shop={state.shops[0]} today={state.today} reviewer={reviewer} />
}
