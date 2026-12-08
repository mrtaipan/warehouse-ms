'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Download, Plus, Printer, RotateCcw, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/browser'
import styles from './stock-opname-client.module.css'

const supabase = createClient()
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
const fmt = (value) => new Intl.NumberFormat('en-US').format(Number(value) || 0)
const dateTime = (value) => value ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(value)) : '-'
const sessionCode = (id) => `SO-ARK-${String(id).padStart(5, '0')}`
const summaryPercent = (done, total) => total ? Math.round(done / total * 100) : 0

function errorMessage(error) {
  if (!error) return ''
  if (error.code === 'PGRST205' || /stock_opname.*does not exist|schema cache/i.test(error.message || '')) {
    return 'Stock Opname belum tersedia di database. Jalankan SQL warehouse_stock_opname_arkline.sql terlebih dahulu.'
  }
  return error.message || 'Something went wrong.'
}

function downloadCsv(rows) {
  const columns = ['Session', 'Posted', 'Scope', 'Location', 'Type', 'SKU', 'Product', 'Size', 'WMS Qty', 'Physical Qty', 'Difference', 'Reason']
  const values = rows.map((row) => [sessionCode(row.session_id), dateTime(row.posted_at), row.scope, row.location_name,
    row.location_type, row.sku_id, row.item_name, row.size, row.system_qty, row.counted_qty, row.variance_qty, row.reason])
  const csv = [columns, ...values].map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `arkline-stock-opname-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function printRows(rows, popup) {
  const doc = popup.document
  doc.title = 'Arkline Stock Opname Report'
  const style = doc.createElement('style')
  style.textContent = 'body{font:12px Arial,sans-serif;color:#111827;margin:24px}h1{font-size:20px;margin:0 0 8px}p{color:#475569;margin:0 0 20px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #d7dde5;padding:7px 6px;text-align:left;vertical-align:top}th{background:#f1f3f5}td:nth-child(7),td:nth-child(8),td:nth-child(9){text-align:right}thead{display:table-header-group}@page{size:landscape;margin:14mm}'
  doc.head.append(style)
  const title = doc.createElement('h1')
  title.textContent = 'Arkline Stock Opname'
  doc.body.append(title)
  const meta = doc.createElement('p')
  meta.textContent = `${rows.length} item line(s) | Printed ${dateTime(new Date())}`
  doc.body.append(meta)
  const table = doc.createElement('table')
  const head = doc.createElement('thead')
  const headRow = doc.createElement('tr')
  ;['Session', 'Posted', 'Location', 'SKU', 'Product', 'Size', 'WMS', 'Physical', 'Difference', 'Reason'].forEach((value) => {
    const cell = doc.createElement('th'); cell.textContent = value; headRow.append(cell)
  })
  head.append(headRow)
  table.append(head)
  const body = doc.createElement('tbody')
  rows.forEach((row) => {
    const tr = doc.createElement('tr')
    ;[sessionCode(row.session_id), dateTime(row.posted_at), row.location_name, row.sku_id, row.item_name,
      row.size, fmt(row.system_qty), fmt(row.counted_qty), fmt(row.variance_qty), row.reason].forEach((value) => {
      const cell = doc.createElement('td'); cell.textContent = String(value ?? ''); tr.append(cell)
    })
    body.append(tr)
  })
  table.append(body)
  doc.body.append(table)
  popup.focus()
  popup.print()
}

export default function StockOpnameClient({ canCount, canPost, currentUserId, onStockChanged }) {
  const [sessions, setSessions] = useState([])
  const [cycle, setCycle] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [locations, setLocations] = useState([])
  const [selectedLocationId, setSelectedLocationId] = useState(null)
  const [items, setItems] = useState([])
  const [drafts, setDrafts] = useState({})
  const [scope, setScope] = useState('FULL')
  const [sessionNote, setSessionNote] = useState('')
  const [locationSearch, setLocationSearch] = useState('')
  const [newSku, setNewSku] = useState('')
  const [newSize, setNewSize] = useState('')
  const [products, setProducts] = useState([])
  const [selectedProduct, setSelectedProduct] = useState(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showReview, setShowReview] = useState(false)
  const [reviewRows, setReviewRows] = useState([])
  const [reviewLoading, setReviewLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reportFrom, setReportFrom] = useState('')
  const [reportTo, setReportTo] = useState('')
  const [reportSku, setReportSku] = useState('')
  const [reportSessionId, setReportSessionId] = useState('')
  const [reportRows, setReportRows] = useState([])
  const [reportLoading, setReportLoading] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    const [summaryResult, cycleResult] = await Promise.all([
      supabase.rpc('stock_opname_summaries', { p_limit: 200 }),
      supabase.rpc('stock_opname_location_cycle'),
    ])
    setLoading(false)
    if (summaryResult.error || cycleResult.error) {
      setError(errorMessage(summaryResult.error || cycleResult.error))
      return
    }
    setSessions(summaryResult.data || [])
    setCycle(cycleResult.data || [])
    setSelectedId((current) => current && summaryResult.data?.some((row) => row.id === current)
      ? current : summaryResult.data?.[0]?.id || null)
    setError('')
  }, [])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (!showCreate && !showReview) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { setShowCreate(false); setShowReview(false) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [showCreate, showReview])

  useEffect(() => {
    if (!selectedId) { setLocations([]); setSelectedLocationId(null); return }
    let cancelled = false
    supabase.from('warehouse_stock_opname_lines')
      .select('id,session_id,rack_location_id,completed_at')
      .eq('session_id', selectedId).eq('line_kind', 'LOCATION')
      .order('rack_location_id').then(({ data, error: loadError }) => {
        if (cancelled) return
        if (loadError) { setError(errorMessage(loadError)); return }
        setLocations(data || [])
        setSelectedLocationId((current) => data?.some((row) => row.rack_location_id === current)
          ? current : data?.find((row) => !row.completed_at)?.rack_location_id || data?.[0]?.rack_location_id || null)
      })
    return () => { cancelled = true }
  }, [selectedId])

  const loadItems = useCallback(async () => {
    if (!selectedId || !selectedLocationId) { setItems([]); setDrafts({}); return }
    const rows = []
    for (let offset = 0; ; offset += 500) {
      const { data, error: loadError } = await supabase.from('warehouse_stock_opname_lines')
        .select('id,sku_id,item_name,size,system_qty,counted_qty,reason')
        .eq('session_id', selectedId).eq('rack_location_id', selectedLocationId)
        .eq('line_kind', 'ITEM').order('item_name').order('size').range(offset, offset + 499)
      if (loadError) { setError(errorMessage(loadError)); return }
      rows.push(...(data || []))
      if (!data || data.length < 500) break
    }
    setItems(rows)
    setDrafts(Object.fromEntries(rows.map((row) => [row.id, {
      delta: row.counted_qty == null ? '' : String(Number(row.counted_qty) - Number(row.system_qty)), reason: row.reason || '',
    }])))
  }, [selectedId, selectedLocationId])

  useEffect(() => { loadItems() }, [loadItems])

  useEffect(() => {
    if (!showAdd || newSku.trim().length < 2) { setProducts([]); return }
    let cancelled = false
    const timeout = setTimeout(async () => {
      const { data } = await supabase.from('arkline_dir_products')
        .select('sku_induk,nama_produk').eq('is_active', true)
        .ilike('sku_induk', `%${newSku.trim().replaceAll('%', '')}%`).limit(10)
      if (!cancelled) setProducts(data || [])
    }, 250)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [showAdd, newSku])

  const selectedSession = sessions.find((row) => row.id === selectedId)
  const selectedLocation = locations.find((row) => row.rack_location_id === selectedLocationId)
  const locationInfo = useMemo(() => new Map(cycle.map((row) => [row.rack_location_id, row])), [cycle])
  const filteredLocations = locations.filter((row) => {
    const info = locationInfo.get(row.rack_location_id)
    return !locationSearch || `${info?.location_name || ''} ${info?.location_type || ''}`.toLowerCase().includes(locationSearch.toLowerCase())
  }).sort((a, b) => Number(Boolean(a.completed_at)) - Number(Boolean(b.completed_at)) ||
    (locationInfo.get(a.rack_location_id)?.location_name || '').localeCompare(locationInfo.get(b.rack_location_id)?.location_name || '', undefined, { numeric: true }))
  const editable = canCount && ['IN_PROGRESS', 'REVIEW'].includes(selectedSession?.status)
  const dirty = items.some((row) => (drafts[row.id]?.delta ?? '') !== (row.counted_qty == null ? '' : String(Number(row.counted_qty) - Number(row.system_qty))) ||
    (drafts[row.id]?.reason ?? '') !== (row.reason || ''))
  const selectedVariance = items.reduce((sum, row) => {
    const value = drafts[row.id]?.delta
    return sum + (value === '' || value == null ? 0 : Number(value))
  }, 0)

  function selectLocation(id) {
    if (dirty && !window.confirm('Discard unsaved counts at this location?')) return
    setSelectedLocationId(id)
    setShowAdd(false)
    setError('')
  }

  function toggleAddItem() {
    if (dirty && !window.confirm('Discard unsaved counts before adding an item?')) return
    setShowAdd((value) => !value)
  }

  async function runAction(action, success) {
    setBusy(true); setError(''); setNotice('')
    try {
      await action()
      setNotice(success)
      await refresh()
    } catch (actionError) { setError(errorMessage(actionError)) }
    finally { setBusy(false) }
  }

  async function createSession() {
    await runAction(async () => {
      const { data, error: actionError } = await supabase.rpc('stock_opname_create_session', { p_scope: scope, p_notes: sessionNote })
      if (actionError) throw actionError
      setSelectedId(data)
      setShowCreate(false)
      setSessionNote('')
    }, 'Stock opname session created.')
  }

  async function saveLocation(complete) {
    const counts = []
    for (const row of items) {
      const draft = drafts[row.id] || { delta: '', reason: '' }
      if (draft.delta === '') {
        if (complete) { setError(`Enter a + or - adjustment for ${row.sku_id || row.item_name}. Use 0 if it matches.`); return }
        continue
      }
      const delta = Number(draft.delta)
      const physical = Number(row.system_qty) + delta
      if (!Number.isInteger(delta) || !Number.isInteger(physical) || physical < 0) { setError(`The adjustment for ${row.sku_id || row.item_name} must leave a non-negative whole-number balance.`); return }
      if (delta !== 0 && !draft.reason.trim()) {
        setError(`Add a reason for ${row.sku_id || row.item_name}.`); return
      }
      counts.push({ id: row.id, counted_qty: physical, reason: draft.reason.trim() })
    }
    await runAction(async () => {
      const { error: actionError } = await supabase.rpc('stock_opname_save_location', {
        p_session_id: selectedId, p_rack_location_id: selectedLocationId,
        p_counts: counts, p_complete: complete,
      })
      if (actionError) throw actionError
      await loadItems()
    }, complete ? 'Location marked complete.' : 'Counts saved.')
  }

  async function addItem() {
    if (!selectedProduct || !newSize) { setError('Choose a product and size.'); return }
    await runAction(async () => {
      const { error: actionError } = await supabase.rpc('stock_opname_add_item', {
        p_session_id: selectedId, p_rack_location_id: selectedLocationId,
        p_sku: selectedProduct.sku_induk, p_size: newSize,
      })
      if (actionError) throw actionError
      setShowAdd(false); setNewSku(''); setNewSize(''); setSelectedProduct(null)
      await loadItems()
    }, 'Item added. Enter its physical qty before completing the location.')
  }

  async function postSession() {
    await runAction(async () => {
      const { error: actionError } = await supabase.rpc('stock_opname_post_session', { p_session_id: selectedId })
      if (actionError) throw actionError
      setShowReview(false)
      await onStockChanged?.()
    }, 'Stock opname posted. Warehouse stock and Movement History have been updated.')
  }

  async function openReview() {
    setReviewLoading(true); setError(''); setShowReview(true)
    const rows = []
    for (let offset = 0; ; offset += 500) {
      const { data, error: loadError } = await supabase.from('warehouse_stock_opname_lines')
        .select('id,rack_location_id,sku_id,item_name,size,system_qty,counted_qty,reason')
        .eq('session_id', selectedId).eq('line_kind', 'ITEM')
        .order('rack_location_id').order('sku_id').range(offset, offset + 499)
      if (loadError) { setError(errorMessage(loadError)); setReviewLoading(false); return }
      rows.push(...(data || []))
      if (!data || data.length < 500) break
    }
    setReviewRows(rows.filter((row) => Number(row.counted_qty) !== Number(row.system_qty)))
    setReviewLoading(false)
  }

  async function cancelSession() {
    if (!window.confirm(`Cancel ${sessionCode(selectedId)}? No stock will be changed.`)) return
    await runAction(async () => {
      const { error: actionError } = await supabase.rpc('stock_opname_cancel_session', { p_session_id: selectedId })
      if (actionError) throw actionError
    }, 'Session cancelled.')
  }

  const reportParams = { p_from: reportFrom || null, p_to: reportTo || null,
    p_sku: reportSku.trim() || null, p_session_id: reportSessionId ? Number(reportSessionId) : null }

  async function fetchReport(all = false) {
    setReportLoading(true); setError('')
    try {
      const result = []
      const pageSize = all ? 500 : 100
      for (let offset = 0; ; offset += pageSize) {
        const { data, error: loadError } = await supabase.rpc('stock_opname_report', {
          ...reportParams, p_limit: pageSize, p_offset: offset,
        })
        if (loadError) throw loadError
        result.push(...(data || []))
        if (!all || !data || data.length < pageSize) break
        if (result.length >= 20000) throw new Error('Report exceeds 20,000 rows. Narrow the period or SKU before printing.')
      }
      if (!all) setReportRows(result)
      return result
    } catch (loadError) { setError(errorMessage(loadError)); return null }
    finally { setReportLoading(false) }
  }

  async function outputReport(type) {
    const popup = type === 'print' ? window.open('', '_blank') : null
    if (type === 'print' && !popup) { setError('Allow pop-ups to print the report.'); return }
    const rows = await fetchReport(true)
    if (!rows) { popup?.close(); return }
    if (!rows.length) { popup?.close(); setError('No posted stock opname records match these filters.'); return }
    try { if (type === 'csv') downloadCsv(rows); else printRows(rows, popup) }
    catch (outputError) { setError(errorMessage(outputError)) }
  }

  return <section className={styles.root} aria-label="Stock Opname">
    <div className={styles.titleRow}>
      <div><h2>Stock Opname</h2><span className={styles.groupLabel}>ARKLINE</span></div>
      <div className={styles.titleActions}>
        <button type="button" className={styles.iconButton} onClick={refresh} disabled={loading || busy} title="Refresh" aria-label="Refresh"><RotateCcw size={17} /></button>
        {canCount ? <button type="button" className={styles.primaryButton} onClick={() => setShowCreate(true)} disabled={busy}><Plus size={17} /> New session</button> : null}
      </div>
    </div>
    {error && !showCreate && !showReview ? <p role="alert" className={styles.error}>{error}</p> : null}
    {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
    {loading ? <p className={styles.empty}>Loading stock opname...</p> : <>
      <div className={styles.metricStrip}>
        <div><span>Active sessions</span><strong>{sessions.filter((row) => ['IN_PROGRESS','REVIEW'].includes(row.status)).length}</strong></div>
        <div><span>Last posted</span><strong>{dateTime(sessions.find((row) => row.status === 'POSTED')?.posted_at)}</strong></div>
        <div><span>Locations never counted</span><strong>{fmt(cycle.filter((row) => !row.last_posted_at).length)}</strong></div>
      </div>
      <div className={styles.sectionHeading}><h3>Sessions</h3><span>{sessions.length} recent</span></div>
      {sessions.length ? <div className={styles.tableScroll}><table className={styles.table}>
        <thead><tr><th>Session</th><th>Scope</th><th>Started</th><th>Locations</th><th>Items</th><th>Difference</th><th>Status</th></tr></thead>
        <tbody>{sessions.map((row) => <tr key={row.id} className={selectedId === row.id ? styles.selectedRow : ''}>
          <td><button type="button" className={styles.sessionLink} onClick={() => { if (!dirty || window.confirm('Discard unsaved counts?')) setSelectedId(row.id) }}>{sessionCode(row.id)}</button></td><td>{row.scope}</td><td>{dateTime(row.created_at)}</td>
          <td>{row.completed_locations}/{row.location_count}</td><td>{row.counted_items}/{row.item_count}</td>
          <td className={styles.num}>+{fmt(row.added_qty)} / -{fmt(row.removed_qty)}</td>
          <td><span className={`${styles.status} ${styles[`status${row.status}`]}`}>{row.status.replaceAll('_', ' ')}</span></td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>No stock opname sessions yet.</p>}

      {selectedSession ? <div className={styles.sessionArea}>
        <div className={styles.sessionHeading}>
          <div><h3>{sessionCode(selectedSession.id)} <span className={styles.scope}>{selectedSession.scope}</span></h3>
            <p>{selectedSession.notes || 'Arkline location count'} · {fmt(selectedSession.completed_locations)} of {fmt(selectedSession.location_count)} locations completed</p>
          </div>
          <div className={styles.sessionActions}>
            {editable && (selectedSession.created_by === currentUserId || canPost) ? <button type="button" className={styles.ghostButton} onClick={cancelSession} disabled={busy}><X size={16} /> Cancel</button> : null}
            {canPost && selectedSession.status === 'REVIEW' ? <button type="button" className={styles.primaryButton} onClick={openReview} disabled={busy}>Review & Post</button> : null}
          </div>
        </div>
        <div className={styles.progressTrack} role="progressbar" aria-label="Locations completed" aria-valuenow={summaryPercent(selectedSession.completed_locations, selectedSession.location_count)} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${summaryPercent(selectedSession.completed_locations, selectedSession.location_count)}%` }} /></div>
        <div className={styles.sessionMetrics}>
          <span>{summaryPercent(selectedSession.completed_locations, selectedSession.location_count)}% locations</span>
          <span>{fmt(selectedSession.counted_items)}/{fmt(selectedSession.item_count)} items counted</span>
          <span>{fmt(selectedSession.difference_items)} items differ</span>
          <span>+{fmt(selectedSession.added_qty)} / -{fmt(selectedSession.removed_qty)} pcs</span>
        </div>
        <div className={styles.workGrid}>
          <div className={styles.locationPane}>
            <div className={styles.paneHeading}><h4>Locations</h4><span>{locations.length}</span></div>
            <input className={styles.input} type="search" placeholder="Search location" aria-label="Search location" value={locationSearch} onChange={(event) => setLocationSearch(event.target.value)} />
            <div className={styles.locationList}>{filteredLocations.map((row) => {
              const info = locationInfo.get(row.rack_location_id)
              return <button type="button" key={row.id} className={`${styles.locationChoice} ${selectedLocationId === row.rack_location_id ? styles.locationChoiceActive : ''}`} onClick={() => selectLocation(row.rack_location_id)}>
                <span><strong>{info?.location_name || `Location ${row.rack_location_id}`}</strong><small>{info?.location_type || ''}</small></span>
                {row.completed_at ? <Check size={17} className={styles.doneIcon} /> : <span className={styles.pendingDot} />}
              </button>
            })}</div>
          </div>
          <div className={styles.countPane}>
            {selectedLocation ? <>
              <div className={styles.paneHeading}><div><h4>{locationInfo.get(selectedLocationId)?.location_name || `Location ${selectedLocationId}`}</h4><span>{selectedLocation.completed_at ? 'Location counted' : 'Count in progress'} · {items.length} items</span></div>
                {editable ? <button type="button" className={styles.iconButton} title="Add item found physically" aria-label="Add item" onClick={toggleAddItem}><Plus size={17} /></button> : null}
              </div>
              {showAdd && editable ? <div className={styles.addItem}>
                <label>Found item not listed in WMS</label>
                <div className={styles.addFields}><div className={styles.productSearch}>
                  <input className={styles.input} value={newSku} onChange={(event) => { setNewSku(event.target.value); setSelectedProduct(null) }} placeholder="Search Arkline SKU" aria-label="Arkline SKU" />
                  {products.length && !selectedProduct ? <div className={styles.suggestions}>{products.map((product) => <button type="button" key={product.sku_induk} onClick={() => { setSelectedProduct(product); setNewSku(product.sku_induk); setProducts([]) }}><strong>{product.sku_induk}</strong><span>{product.nama_produk}</span></button>)}</div> : null}
                </div><select className={styles.input} value={newSize} onChange={(event) => setNewSize(event.target.value)} aria-label="Size"><option value="">Size</option>{SIZES.map((value) => <option key={value}>{value}</option>)}</select>
                  <button type="button" className={styles.primaryButton} onClick={addItem} disabled={busy || !selectedProduct || !newSize}>Add</button></div>
              </div> : null}
              {items.length ? <div className={styles.tableScroll}><table className={styles.table}>
                <thead><tr><th>SKU / Product</th><th>Size</th><th className={styles.num}>WMS</th><th className={styles.num}>Adjust + / -</th><th className={styles.num}>Physical after SO</th><th>Reason if different</th></tr></thead>
                <tbody>{items.map((row) => {
                  const draft = drafts[row.id] || { delta: '', reason: '' }
                  const variance = draft.delta === '' ? null : Number(draft.delta)
                  return <tr key={row.id}>
                    <td className={styles.productCell}><strong>{row.sku_id || '-'}</strong><span>{row.item_name}</span></td><td>{row.size || '-'}</td><td className={styles.num}>{fmt(row.system_qty)}</td>
                    <td><input className={`${styles.input} ${styles.qtyInput}`} type="number" step="1" inputMode="decimal" placeholder="0" value={draft.delta} disabled={!editable || busy} aria-label={`Adjustment ${row.sku_id}`} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], delta: event.target.value } }))} /></td>
                    <td className={`${styles.num} ${variance == null ? '' : variance > 0 ? styles.positive : variance < 0 ? styles.negative : ''}`}>{variance == null ? '-' : fmt(Number(row.system_qty) + variance)}</td>
                    <td><input className={styles.input} value={draft.reason} disabled={!editable || busy} placeholder={variance ? 'Required' : 'Optional'} aria-label={`Reason ${row.sku_id}`} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], reason: event.target.value } }))} /></td>
                  </tr>
                })}</tbody>
              </table></div> : <p className={styles.empty}>No WMS items here. Verify that the location is physically empty, or add an item found during counting.</p>}
              {editable ? <div className={styles.countActions}><span>{selectedVariance > 0 ? '+' : ''}{fmt(selectedVariance)} pcs in this location</span><button type="button" className={styles.ghostButton} onClick={() => saveLocation(false)} disabled={busy || !dirty}>Save draft</button><button type="button" className={styles.primaryButton} onClick={() => saveLocation(true)} disabled={busy}><Check size={17} /> Save & complete location</button></div> : null}
            </> : <p className={styles.empty}>Select a location to review its count.</p>}
          </div>
        </div>
      </div> : null}

      <div className={styles.sectionHeading}><h3>Next to count</h3><span>Oldest location first</span></div>
      <div className={styles.nextList}>{cycle.slice(0, 6).map((row) => <div key={row.rack_location_id}><strong>{row.location_name}</strong><span>{row.location_type}</span><small>{row.last_posted_at ? `Last SO ${dateTime(row.last_posted_at)}` : 'Never counted'}</small></div>)}</div>

      <div className={styles.sectionHeading}><h3>Posted reports</h3><span>Filter by period, session, or SKU</span></div>
      <div className={styles.reportFilters}>
        <label>From<input className={styles.input} type="date" value={reportFrom} onChange={(event) => setReportFrom(event.target.value)} /></label>
        <label>To<input className={styles.input} type="date" value={reportTo} onChange={(event) => setReportTo(event.target.value)} /></label>
        <label>Session<select className={styles.input} value={reportSessionId} onChange={(event) => setReportSessionId(event.target.value)}><option value="">All posted</option>{sessions.filter((row) => row.status === 'POSTED').map((row) => <option key={row.id} value={row.id}>{sessionCode(row.id)}</option>)}</select></label>
        <label>SKU<input className={styles.input} type="search" placeholder="Search SKU" value={reportSku} onChange={(event) => setReportSku(event.target.value)} /></label>
        <div className={styles.reportActions}><button type="button" className={styles.ghostButton} onClick={() => fetchReport(false)} disabled={reportLoading}>Show report</button><button type="button" className={styles.iconButton} onClick={() => outputReport('csv')} disabled={reportLoading} title="Download CSV" aria-label="Download CSV"><Download size={17} /></button><button type="button" className={styles.iconButton} onClick={() => outputReport('print')} disabled={reportLoading} title="Print report" aria-label="Print report"><Printer size={17} /></button></div>
      </div>
      {reportLoading ? <p className={styles.empty}>Loading report...</p> : reportRows.length ? <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Session</th><th>Posted</th><th>Location</th><th>SKU / Product</th><th>Size</th><th className={styles.num}>WMS</th><th className={styles.num}>Physical</th><th className={styles.num}>+ / -</th><th>Reason</th></tr></thead><tbody>{reportRows.map((row, index) => <tr key={`${row.session_id}-${row.location_name}-${row.sku_id}-${row.size}-${index}`}><td>{sessionCode(row.session_id)}</td><td>{dateTime(row.posted_at)}</td><td>{row.location_name}</td><td className={styles.productCell}><strong>{row.sku_id}</strong><span>{row.item_name}</span></td><td>{row.size || '-'}</td><td className={styles.num}>{fmt(row.system_qty)}</td><td className={styles.num}>{fmt(row.counted_qty)}</td><td className={styles.num}>{row.variance_qty > 0 ? '+' : ''}{fmt(row.variance_qty)}</td><td>{row.reason || '-'}</td></tr>)}</tbody></table><p className={styles.reportLimit}>Showing first {reportRows.length} rows. Print or download includes all matching rows.</p></div> : null}
    </>}

    {showCreate && typeof document !== 'undefined' ? createPortal(<div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false) }}><div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="new-so-title"><div className={styles.modalHead}><h3 id="new-so-title">New Stock Opname</h3><button type="button" className={styles.iconButton} onClick={() => setShowCreate(false)} aria-label="Close"><X size={18} /></button></div><p>Arkline stock at active warehouse locations will be captured as the starting balance.</p>{error ? <p role="alert" className={styles.error}>{error}</p> : null}<label>Scope<select className={styles.input} value={scope} onChange={(event) => setScope(event.target.value)}><option value="FULL">Full · Pallet & Shelving</option><option value="PALLET">Pallet</option><option value="SHELVING">Shelving</option></select></label><label>Session note<textarea className={styles.input} rows="3" value={sessionNote} onChange={(event) => setSessionNote(event.target.value)} placeholder="Optional" /></label><div className={styles.modalActions}><button type="button" className={styles.ghostButton} onClick={() => setShowCreate(false)}>Cancel</button><button type="button" className={styles.primaryButton} onClick={createSession} disabled={busy}>{busy ? 'Creating...' : 'Create session'}</button></div></div></div>, document.body) : null}
    {showReview && typeof document !== 'undefined' ? createPortal(<div className={styles.backdrop}><div className={styles.reviewModal} role="dialog" aria-modal="true" aria-labelledby="review-so-title"><div className={styles.modalHead}><div><h3 id="review-so-title">Review {sessionCode(selectedId)}</h3><p>{selectedSession?.scope} · {fmt(selectedSession?.location_count)} locations · {fmt(selectedSession?.difference_items)} differing items</p></div><button type="button" className={styles.iconButton} onClick={() => setShowReview(false)} aria-label="Close review"><X size={18} /></button></div>{error ? <p role="alert" className={styles.error}>{error}</p> : null}{reviewLoading ? <p className={styles.empty}>Loading differences...</p> : reviewRows.length ? <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Location</th><th>SKU / Product</th><th>Size</th><th className={styles.num}>WMS</th><th className={styles.num}>Adjust</th><th className={styles.num}>Physical</th><th>Reason</th></tr></thead><tbody>{reviewRows.map((row) => { const delta = Number(row.counted_qty) - Number(row.system_qty); return <tr key={row.id}><td>{locationInfo.get(row.rack_location_id)?.location_name || row.rack_location_id}</td><td className={styles.productCell}><strong>{row.sku_id}</strong><span>{row.item_name}</span></td><td>{row.size || '-'}</td><td className={styles.num}>{fmt(row.system_qty)}</td><td className={`${styles.num} ${delta > 0 ? styles.positive : styles.negative}`}>{delta > 0 ? '+' : ''}{fmt(delta)}</td><td className={styles.num}>{fmt(row.counted_qty)}</td><td>{row.reason}</td></tr> })}</tbody></table></div> : <p className={styles.empty}>All counted items match WMS. Posting will record the completed count without changing stock.</p>}<div className={styles.modalActions}><button type="button" className={styles.ghostButton} onClick={() => setShowReview(false)}>Back</button><button type="button" className={styles.primaryButton} onClick={postSession} disabled={busy || reviewLoading}>{busy ? 'Posting...' : 'Post Stock Opname'}</button></div></div></div>, document.body) : null}
  </section>
}
