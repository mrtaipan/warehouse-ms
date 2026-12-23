'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus, Printer, RotateCcw, Trash2, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/browser'
import styles from './stock-opname-client.module.css'
import { groupStockOpnameReport } from '@/utils/stock-opname-report.mjs'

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

const signed = (value) => `${value > 0 ? '+' : ''}${fmt(value)}`
const varianceClass = (value) => value > 0 ? styles.positive : value < 0 ? styles.negative : ''

function ReportBalance({ value }) {
  return <span className={styles.balance}>
    <span className={styles.balanceMetric}><small>Added</small><span className={styles.positive}>+{fmt(value.added)}</span></span>
    <span className={styles.balanceMetric}><small>Removed</small><span className={styles.negative}>-{fmt(value.removed)}</span></span>
    <span className={styles.balanceMetric}><small>Net</small><strong className={varianceClass(value.variance)}>{signed(value.variance)}</strong></span>
  </span>
}

function SelectionCheck({ checked, partial = false, onChange, label }) {
  return <input type="checkbox" className={styles.reportCheck} checked={checked}
    ref={(node) => { if (node) node.indeterminate = partial }}
    onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}
    onChange={onChange} aria-label={label} />
}

function ModelReport({ models }) {
  const [expanded, setExpanded] = useState(new Set())
  const sizes = [...SIZES, ...new Set(models.flatMap((model) => model.sizes.map((size) => size.size))
    .filter((size) => size && !SIZES.includes(size)))]
  if (models.some((model) => model.sizes.some((size) => !size.size))) sizes.push('-')
  const sizeKey = (size) => size.size || '-'
  const totals = new Map(sizes.map((size) => [size, 0]))
  let grandTotal = 0
  for (const model of models) {
    grandTotal += model.variance
    for (const size of model.sizes) totals.set(sizeKey(size), (totals.get(sizeKey(size)) || 0) + size.variance)
  }

  function toggleModel(key) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  return <div className={styles.tableScroll}>
    <table className={`${styles.table} ${styles.matrixTable}`}>
      <thead><tr><th>SKU / Product</th>{sizes.map((size) => <th key={size}>{size}</th>)}<th className={styles.matrixTotal}>Total</th></tr></thead>
      {models.map((model) => <tbody key={model.key}>
        <tr>
          <th scope="row"><button type="button" className={styles.matrixExpand} aria-expanded={expanded.has(model.key)} onClick={() => toggleModel(model.key)}>
            <span className={styles.expandMark} aria-hidden="true">{expanded.has(model.key) ? '-' : '+'}</span>
            <span className={styles.modelIdentity}><span className={styles.matrixName}>{model.name || '-'}</span><span className={styles.matrixSku}>{model.sku || '-'}</span></span>
          </button></th>
          {sizes.map((size) => {
            const entry = model.sizes.find((item) => sizeKey(item) === size)
            return <td key={size} className={entry ? varianceClass(entry.variance) : ''}>{entry ? signed(entry.variance) : ''}</td>
          })}
          <td className={`${styles.matrixTotal} ${varianceClass(model.variance)}`}>{signed(model.variance)}</td>
        </tr>
        {expanded.has(model.key) ? <tr><td colSpan={sizes.length + 2} className={styles.matrixDetails}>
          {model.sizes.map((size) => <details className={styles.sizeGroup} key={size.size}>
            <summary><strong>Size {size.size || '-'}</strong><ReportBalance value={size} /></summary>
            <div className={styles.sessionHistory}>
              {size.sessions.map((session) => <div className={styles.historyEntry} key={session.id}>
                <div className={styles.historyHeading}><strong>{sessionCode(session.id)}</strong><span>{dateTime(session.postedAt)}</span><ReportBalance value={session} /></div>
                <div className={styles.tableScroll}><table className={styles.table}>
                  <thead><tr><th>Location</th><th>WMS</th><th>Physical</th><th className={styles.centerDifference}>Difference</th><th>Reason</th></tr></thead>
                  <tbody>{session.rows.map((row, index) => <tr key={index}>
                    <td>{row.location_name || '-'}</td><td>{fmt(row.system_qty)}</td><td>{fmt(row.counted_qty)}</td>
                    <td className={`${styles.centerDifference} ${varianceClass(row.variance_qty)}`}>{signed(row.variance_qty)}</td><td>{row.reason || '-'}</td>
                  </tr>)}</tbody>
                </table></div>
              </div>)}
            </div>
          </details>)}
        </td></tr> : null}
      </tbody>)}
      <tfoot><tr><th>Total</th>{sizes.map((size) => <td key={size} className={varianceClass(totals.get(size))}>{totals.get(size) ? signed(totals.get(size)) : ''}</td>)}<td className={`${styles.matrixTotal} ${varianceClass(grandTotal)}`}>{signed(grandTotal)}</td></tr></tfoot>
    </table>
  </div>
}

export default function StockOpnameClient({ canCount, canPost, currentUserId, onStockChanged }) {
  const [sessions, setSessions] = useState([])
  const [sessionMeta, setSessionMeta] = useState({})
  const [cycle, setCycle] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [locations, setLocations] = useState([])
  const [selectedLocationId, setSelectedLocationId] = useState(null)
  const [items, setItems] = useState([])
  const [drafts, setDrafts] = useState({})
  const [pendingRemovedIds, setPendingRemovedIds] = useState([])
  const manualIdRef = useRef(0)
  const [scope, setScope] = useState('FULL')
  const [sessionMode, setSessionMode] = useState('PRODUCT')
  const [createSkuSearch, setCreateSkuSearch] = useState('')
  const [createSelectedProducts, setCreateSelectedProducts] = useState([])
  const [createProducts, setCreateProducts] = useState([])
  const [showCreateProductOptions, setShowCreateProductOptions] = useState(false)
  const [createProductsLoading, setCreateProductsLoading] = useState(false)
  const [createLocationSearch, setCreateLocationSearch] = useState('')
  const [createLocationIds, setCreateLocationIds] = useState([])
  const [sessionNote, setSessionNote] = useState('')
  const [locationSearch, setLocationSearch] = useState('')
  const [newSku, setNewSku] = useState('')
  const [newSize, setNewSize] = useState('')
  const [products, setProducts] = useState([])
  const [selectedProduct, setSelectedProduct] = useState(null)
  const [showAddProductOptions, setShowAddProductOptions] = useState(false)
  const addProductFieldRef = useRef(null)
  const createProductFieldRef = useRef(null)
  const [countProductSku, setCountProductSku] = useState('')
  const [sessionProducts, setSessionProducts] = useState([])
  const [sessionProductsLoading, setSessionProductsLoading] = useState(false)
  const [productIndexVersion, setProductIndexVersion] = useState(0)
  const [showSession, setShowSession] = useState(false)
  const [sessionHasChanges, setSessionHasChanges] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showReview, setShowReview] = useState(false)
  const [reviewRows, setReviewRows] = useState([])
  const [reviewLoading, setReviewLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reportSku, setReportSku] = useState('')
  const [reportRows, setReportRows] = useState([])
  const [reportView, setReportView] = useState('SESSION')
  const [selectedPrint, setSelectedPrint] = useState(new Set())
  const [printing, setPrinting] = useState(false)
  const groupedReportModels = useMemo(() => groupStockOpnameReport(reportRows), [reportRows])
  const reportModels = useMemo(() => {
    const query = reportSku.trim().toUpperCase()
    return groupedReportModels.filter((model) => model.sku.toUpperCase().includes(query) ||
      model.name.toUpperCase().includes(query))
  }, [groupedReportModels, reportSku])
  const [reportLoading, setReportLoading] = useState(false)
  const dirty = pendingRemovedIds.length > 0 || items.some((row) => row.is_pending || (drafts[row.id]?.delta ?? '') !== (row.counted_qty == null ? '' : String(Number(row.counted_qty) - Number(row.system_qty))) ||
    (drafts[row.id]?.reason ?? '') !== (row.reason || ''))

  const refresh = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true)
    const [summaryResult, cycleResult] = await Promise.all([
      supabase.rpc('stock_opname_summaries', { p_limit: 200 }),
      supabase.rpc('stock_opname_location_cycle'),
    ])
    if (summaryResult.error || cycleResult.error) {
      setLoading(false)
      setError(errorMessage(summaryResult.error || cycleResult.error))
      return
    }
    const ids = (summaryResult.data || []).map((row) => row.id)
    const metaResult = ids.length
      ? await supabase.from('warehouse_stock_opname_sessions').select('id,selection_mode,selected_sku,selected_skus').in('id', ids)
      : { data: [], error: null }
    setLoading(false)
    if (metaResult.error) { setError(errorMessage(metaResult.error)); return }
    setSessions(summaryResult.data || [])
    setSessionMeta(Object.fromEntries((metaResult.data || []).map((row) => [row.id, row])))
    setCycle(cycleResult.data || [])
    setSelectedId((current) => current && summaryResult.data?.some((row) => row.id === current)
      ? current : null)
    setError('')
  }, [])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (!showSession && !showCreate && !showReview) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return
      if (showReview) setShowReview(false)
      else if (showCreate) setShowCreate(false)
      else if (!dirty || window.confirm('Discard unsaved counts?')) {
        setShowSession(false)
        setShowAdd(false)
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [showSession, showCreate, showReview, dirty, busy])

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
        .select('id,sku_id,item_name,size,system_qty,counted_qty,reason,is_manual')
        .eq('session_id', selectedId).eq('rack_location_id', selectedLocationId)
        .eq('line_kind', 'ITEM').order('item_name').order('size').range(offset, offset + 499)
      if (loadError) { setError(errorMessage(loadError)); return }
      rows.push(...(data || []))
      if (!data || data.length < 500) break
    }
    setItems(rows)
    setPendingRemovedIds([])
    setDrafts(Object.fromEntries(rows.map((row) => [row.id, {
      delta: row.counted_qty == null ? '' : String(Number(row.counted_qty) - Number(row.system_qty)), reason: row.reason || '',
    }])))
  }, [selectedId, selectedLocationId])

  useEffect(() => { loadItems() }, [loadItems])

  const countSelectionMode = sessionMeta[selectedId]?.selection_mode
  useEffect(() => {
    if (!selectedId || countSelectionMode !== 'PRODUCT') return undefined
    let cancelled = false
    setSessionProductsLoading(true)
    const load = async () => {
      const rows = []
      for (let offset = 0; ; offset += 500) {
        const { data, error: loadError } = await supabase.from('warehouse_stock_opname_lines')
          .select('id,rack_location_id,sku_id,item_name')
          .eq('session_id', selectedId).eq('line_kind', 'ITEM')
          .order('id').range(offset, offset + 499)
        if (cancelled) return
        if (loadError) { setError(errorMessage(loadError)); setSessionProductsLoading(false); return }
        rows.push(...(data || []))
        if (!data || data.length < 500) break
      }
      setSessionProducts(rows)
      setSessionProductsLoading(false)
    }
    load()
    return () => { cancelled = true }
  }, [selectedId, countSelectionMode, productIndexVersion])

  useEffect(() => {
    if (!showSession || !selectedId) return undefined
    let disposed = false
    setSessionHasChanges(true)
    supabase.from('warehouse_stock_opname_lines').select('id')
      .eq('session_id', selectedId)
      .or('counted_qty.not.is.null,counted_at.not.is.null,completed_at.not.is.null,is_manual.eq.true')
      .limit(1).then(({ data, error: loadError }) => {
        if (disposed) return
        if (loadError) setError(errorMessage(loadError))
        else setSessionHasChanges(Boolean(data?.length))
      })
    return () => { disposed = true }
  }, [showSession, selectedId, notice])

  useEffect(() => {
    if (!showAddProductOptions && !showCreateProductOptions) return undefined
    const handleOutside = (event) => {
      if (showAddProductOptions && !addProductFieldRef.current?.contains(event.target)) setShowAddProductOptions(false)
      if (showCreateProductOptions && !createProductFieldRef.current?.contains(event.target)) setShowCreateProductOptions(false)
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [showAddProductOptions, showCreateProductOptions])

  useEffect(() => {
    if (!showAdd || !showAddProductOptions) { setProducts([]); return undefined }
    let cancelled = false
    const timeout = setTimeout(async () => {
      const term = newSku.trim().replaceAll('%', '').replaceAll('_', '')
      if (!term) { setProducts([]); return }
      const base = () => supabase.from('arkline_dir_products').select('sku_induk,nama_produk').eq('is_active', true)
      const results = await Promise.all([
        base().ilike('sku_induk', `%${term}%`).order('sku_induk').limit(30),
        base().ilike('nama_produk', `%${term}%`).order('nama_produk').limit(30),
      ])
      if (cancelled) return
      const loadError = results.find((result) => result.error)?.error
      if (loadError) { setProducts([]); setError(errorMessage(loadError)); return }
      const unique = new Map(results.flatMap((result) => result.data || []).map((row) => [row.sku_induk, row]))
      setProducts([...unique.values()])
    }, 250)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [showAdd, showAddProductOptions, newSku])

  useEffect(() => {
    if (!showCreate || sessionMode !== 'PRODUCT' || !showCreateProductOptions) {
      setCreateProducts([])
      setCreateProductsLoading(false)
      return
    }
    let cancelled = false
    setCreateProductsLoading(true)
    const timeout = setTimeout(async () => {
      const term = createSkuSearch.trim().replaceAll('%', '').replaceAll('_', '')
      const base = () => supabase.from('arkline_dir_products').select('sku_induk,nama_produk').eq('is_active', true)
      const results = term
        ? await Promise.all([
          base().ilike('sku_induk', `%${term}%`).order('sku_induk').limit(20),
          base().ilike('nama_produk', `%${term}%`).order('nama_produk').limit(20),
        ])
        : [await base().order('sku_induk').limit(20)]
      if (!cancelled) {
        const unique = new Map(results.flatMap((result) => result.data || []).map((row) => [row.sku_induk, row]))
        setCreateProducts([...unique.values()].filter((row) => !createSelectedProducts.some((chosen) => chosen.sku_induk === row.sku_induk)).slice(0, 20))
        setCreateProductsLoading(false)
        const loadError = results.find((result) => result.error)?.error
        if (loadError) setError(errorMessage(loadError))
      }
    }, createSkuSearch.trim() ? 250 : 0)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [showCreate, sessionMode, showCreateProductOptions, createSkuSearch, createSelectedProducts])

  const selectedSession = sessions.find((row) => row.id === selectedId)
  const selectedSessionMeta = sessionMeta[selectedId]
  const selectedLocation = locations.find((row) => row.rack_location_id === selectedLocationId)
  const locationInfo = useMemo(() => new Map(cycle.map((row) => [row.rack_location_id, row])), [cycle])
  const countProductOptions = useMemo(() => {
    const names = new Map(sessionProducts.map((row) => [row.sku_id, row.item_name]))
    const skus = selectedSessionMeta?.selection_mode === 'PRODUCT'
      ? (selectedSessionMeta.selected_skus || [selectedSessionMeta.selected_sku]).filter(Boolean) : []
    return [...new Set([...skus, ...names.keys()].filter(Boolean))].sort().map((sku) => ({ sku, name: names.get(sku) }))
  }, [sessionProducts, selectedSessionMeta])
  const scopedLocations = countSelectionMode === 'PRODUCT' && countProductSku
    ? locations.filter((row) => sessionProducts.some((item) => item.sku_id === countProductSku && item.rack_location_id === row.rack_location_id)) : locations
  const filteredLocations = scopedLocations.filter((row) => {
    const info = locationInfo.get(row.rack_location_id)
    return !locationSearch || `${info?.location_name || ''} ${info?.location_type || ''}`.toLowerCase().includes(locationSearch.toLowerCase())
  }).sort((a, b) => Number(Boolean(a.completed_at)) - Number(Boolean(b.completed_at)) ||
    (locationInfo.get(a.rack_location_id)?.location_name || '').localeCompare(locationInfo.get(b.rack_location_id)?.location_name || '', undefined, { numeric: true }))
  const editable = canCount && ['IN_PROGRESS', 'REVIEW'].includes(selectedSession?.status)
  const selectedVariance = items.reduce((sum, row) => {
    const value = drafts[row.id]?.delta
    return sum + (value === '' || value == null ? 0 : Number(value))
  }, 0)

  function openSession(id) {
    setCountProductSku('')
    setSessionProducts([])
    setShowAdd(false)
    setShowAddProductOptions(false)
    setSelectedId(id)
    setSelectedLocationId(null)
    setLocations([])
    setItems([])
    setDrafts({})
    setPendingRemovedIds([])
    setShowSession(true)
    setError('')
  }

  function closeSession() {
    if (dirty && !window.confirm('Discard unsaved counts?')) return
    setShowSession(false)
    setShowAdd(false)
    setSelectedId(null)
    setError('')
  }

  function selectLocation(id) {
    if (id === selectedLocationId) return
    if (dirty && !window.confirm('Discard unsaved counts at this location?')) return
    setSelectedLocationId(id)
    setItems([]); setDrafts({}); setPendingRemovedIds([])
    setShowAdd(false)
    setShowAddProductOptions(false)
    setError('')
  }

  function selectCountProduct(sku) {
    const matching = sku ? locations.filter((row) => sessionProducts.some((item) => item.sku_id === sku && item.rack_location_id === row.rack_location_id)) : locations
    const nextId = matching.some((row) => row.rack_location_id === selectedLocationId)
      ? selectedLocationId : matching.find((row) => !row.completed_at)?.rack_location_id || matching[0]?.rack_location_id || null
    if (nextId !== selectedLocationId && dirty && !window.confirm('Discard unsaved counts at this location?')) return
    setCountProductSku(sku)
    if (nextId !== selectedLocationId) { setItems([]); setDrafts({}); setPendingRemovedIds([]) }
    setSelectedLocationId(nextId)
    setShowAdd(false)
    setShowAddProductOptions(false)
    setError('')
  }

  function toggleAddItem() {
    setNewSku('')
    setNewSize('')
    setSelectedProduct(null)
    setShowAdd((value) => !value)
    setShowAddProductOptions(false)
  }

  async function runAction(action, success) {
    setBusy(true); setError(''); setNotice('')
    try {
      await action()
      setNotice(success)
      await refresh({ silent: true })
    } catch (actionError) { setError(errorMessage(actionError)) }
    finally { setBusy(false) }
  }

  async function createSession() {
    if (sessionMode === 'PRODUCT' && !createSelectedProducts.length) { setError('Choose at least one Arkline product.'); return }
    if (sessionMode === 'LOCATION' && !createLocationIds.length) { setError('Choose at least one location.'); return }
    await runAction(async () => {
      const { data, error: actionError } = await supabase.rpc('stock_opname_create_targeted_session_multi', {
        p_mode: sessionMode, p_scope: scope, p_skus: sessionMode === 'PRODUCT' ? createSelectedProducts.map((product) => product.sku_induk) : [],
        p_location_ids: sessionMode === 'LOCATION' ? createLocationIds : null, p_notes: sessionNote,
      })
      if (actionError) throw actionError
      openSession(data)
      setShowCreate(false)
      setSessionNote('')
      setCreateSkuSearch('')
      setCreateSelectedProducts([])
      setShowCreateProductOptions(false)
      setCreateLocationIds([])
    }, 'Stock opname session created.')
  }

  async function saveLocation(complete) {
    const counts = []
    for (const row of items) {
      const draft = drafts[row.id] || { delta: '', reason: '' }
      if (draft.delta === '') {
        if (complete) { setError(`Enter a count for ${row.sku_id || row.item_name} before completing this location.`); return }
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
      const pendingItems = items.filter((row) => row.is_pending).map((row) => ({
        client_id: row.id, sku: row.sku_id, size: row.size,
      }))
      const { error: actionError } = await supabase.rpc('stock_opname_save_location_with_manual', {
        p_session_id: selectedId, p_rack_location_id: selectedLocationId,
        p_counts: counts, p_complete: complete, p_manual_items: pendingItems,
        p_remove_line_ids: pendingRemovedIds,
      })
      if (actionError) throw actionError
      await loadItems()
    }, complete ? 'Location marked complete.' : 'Draft saved.')
  }

  function addItem() {
    const sku = selectedProduct?.sku_induk
    if (!sku || !newSize) { setError('Choose a product and size.'); return }
    if (items.some((row) => String(row.sku_id).toUpperCase() === sku.toUpperCase() && String(row.size).toUpperCase() === newSize)) {
      setError('This SKU and size are already listed at this location.')
      return
    }
    const id = `manual-${++manualIdRef.current}`
    const row = { id, sku_id: sku, item_name: selectedProduct.nama_produk, size: newSize,
      system_qty: 0, counted_qty: null, reason: null, is_manual: true, is_pending: true }
    setItems((current) => [...current, row].sort((left, right) =>
      String(left.item_name).localeCompare(String(right.item_name)) || String(left.size).localeCompare(String(right.size))))
    setDrafts((current) => ({ ...current, [id]: { delta: '', reason: '' } }))
    setShowAdd(false); setNewSku(''); setNewSize(''); setSelectedProduct(null)
    setShowAddProductOptions(false)
    setError('')
    setNotice('Item added locally. Save draft or complete to keep it.')
  }

  function removeItem(row) {
    if (!editable || !row.is_manual || busy) return
    if (!window.confirm('Remove this manually added item and its SO count? Save draft or complete to keep the change.')) return
    if (!row.is_pending) setPendingRemovedIds((current) => [...current, row.id])
    setItems((current) => current.filter((item) => item.id !== row.id))
    setDrafts((current) => {
      const next = { ...current }
      delete next[row.id]
      return next
    })
    setNotice('Item removed locally. Save draft or complete to keep the change.')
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
    if (sessionHasChanges || !window.confirm(`Delete ${sessionCode(selectedId)}? This empty session will be removed.`)) return
    await runAction(async () => {
      const { error: actionError } = await supabase.rpc('stock_opname_cancel_session', { p_session_id: selectedId })
      if (actionError) throw actionError
      setShowSession(false)
      setSelectedId(null)
    }, 'Empty stock opname session deleted.')
  }

  const reportParams = { p_from: null, p_to: null, p_sku: null, p_session_id: null }

  async function fetchReport(all = false, params = reportParams) {
    setReportLoading(true); setError('')
    try {
      const result = []
      const pageSize = 500
      for (let offset = 0; ; offset += pageSize) {
        const { data, error: loadError } = await supabase.rpc('stock_opname_report', {
          ...params, p_limit: pageSize, p_offset: offset,
        })
        if (loadError) throw loadError
        result.push(...(data || []))
        if (!data || data.length < pageSize) break
        if (result.length >= 20000) throw new Error('Report exceeds 20,000 rows. Narrow the period or SKU before printing.')
      }
      if (!all) { setReportRows(result); setSelectedPrint(new Set()) }
      return result
    } catch (loadError) { setError(errorMessage(loadError)); return null }
    finally { setReportLoading(false) }
  }


  const postedSessions = sessions.filter((row) => row.status === 'POSTED')
  const printKeys = reportView === 'SESSION' ? postedSessions.map((row) => String(row.id)) : []

  function togglePrint(keys) {
    setSelectedPrint((current) => {
      const next = new Set(current)
      const remove = keys.every((key) => next.has(key))
      keys.forEach((key) => { if (remove) next.delete(key); else next.add(key) })
      return next
    })
  }

  function changeReportView(view) {
    if (view === reportView) return
    setReportView(view)
    setSelectedPrint(new Set())
    setError('')
    if (view === 'MODEL') fetchReport(false)
  }

  async function printSelected() {
    if (!selectedPrint.size) return
    const popup = window.open('', '_blank')
    if (!popup) { setError('Allow pop-ups to print the report.'); return }
    setPrinting(true); setError('')
    try {
      const rows = []
      for (const id of selectedPrint) {
        const result = await fetchReport(true, { p_from: null, p_to: null, p_sku: null, p_session_id: Number(id) })
        if (!result) { popup.close(); return }
        rows.push(...result)
      }
      if (!rows.length) { popup.close(); setError('No posted records to print.'); return }
      printRows(rows, popup)
    } catch (printError) {
      popup.close(); setError(errorMessage(printError))
    } finally { setPrinting(false) }
  }
  const activeSessionInfo = <p className={styles.tableMeta}>Active sessions: {sessions.filter((row) => ['IN_PROGRESS', 'REVIEW'].includes(row.status)).length}</p>
  const selectAllCheck = <SelectionCheck label="Select all printable records"
    checked={printKeys.length > 0 && printKeys.every((key) => selectedPrint.has(key))}
    partial={printKeys.some((key) => selectedPrint.has(key)) && !printKeys.every((key) => selectedPrint.has(key))}
    onChange={() => togglePrint(printKeys)} />

  return <section className={styles.root} aria-label="Stock Opname">
    <div className={styles.titleRow}>
      <div><span className={styles.groupLabel}>ARKLINE</span>
        <div className={styles.titleIdentity}><h2>Stock Opname</h2>
          <div className={styles.reportViewToggle} role="group" aria-label="Stock opname view">
            {['SESSION', 'MODEL'].map((view) => <button key={view} type="button" aria-pressed={reportView === view}
              disabled={reportLoading || printing} onClick={() => changeReportView(view)}>{view === 'SESSION' ? 'Session' : 'Model'}</button>)}
          </div>
        </div>
      </div>
      <div className={styles.titleActions}>
        <button type="button" className={styles.iconButton} onClick={() => refresh()} disabled={loading || busy} title="Refresh" aria-label="Refresh"><RotateCcw size={17} /></button>
        {reportView === 'SESSION' ? <button type="button" className={`${styles.iconButton} ${styles.printButton}`} onClick={printSelected}
          disabled={!selectedPrint.size || printing || reportLoading} title="Print selected" aria-label={`Print selected (${selectedPrint.size})`}>
          <Printer size={17} />{selectedPrint.size ? <span className={styles.printBadge}>{selectedPrint.size}</span> : null}
        </button> : null}
        {canCount ? <button type="button" className={styles.primaryButton} onClick={() => setShowCreate(true)} disabled={busy}><Plus size={17} /> New session</button> : null}
      </div>
    </div>
    {error && (!showSession || !selectedSession) && !showCreate && !showReview ? <p role="alert" className={styles.error}>{error}</p> : null}
    {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
    {loading ? <p className={styles.empty}>Loading stock opname...</p> : <>
      {reportView === 'MODEL' ? <>
        <div className={styles.modelFilters}>
          <input className={styles.input} type="search" aria-label="Search SKU or item name" placeholder="Search SKU or item name" value={reportSku} onChange={(event) => setReportSku(event.target.value)} />
        </div>
        {reportLoading ? <p className={styles.empty}>Loading...</p> : reportModels.length
          ? <ModelReport models={reportModels} />
          : <p className={styles.empty}>No posted stock opname records match these filters.</p>}
      </> : <>
      {activeSessionInfo}
      {sessions.length ? <div className={styles.tableScroll}><table className={styles.table}>
        <thead><tr><th className={styles.checkHeader}>{selectAllCheck}</th><th>Session</th><th>Scope</th><th>Started</th><th>Locations</th><th>Items</th><th className={styles.centerDifference}>Difference</th><th>Status</th></tr></thead>
        <tbody>{sessions.map((row) => <tr key={row.id} className={showSession && selectedId === row.id ? styles.selectedRow : ''}>
          <td>{row.status === 'POSTED' ? <SelectionCheck label={`Select ${sessionCode(row.id)}`}
            checked={selectedPrint.has(String(row.id))} onChange={() => togglePrint([String(row.id)])} /> : null}</td>
          <td><button type="button" className={styles.sessionLink} onClick={() => openSession(row.id)} aria-haspopup="dialog">{sessionCode(row.id)}</button></td><td>{row.scope}</td><td>{dateTime(row.created_at)}</td>
          <td>{row.completed_locations}/{row.location_count}</td><td>{row.counted_items}/{row.item_count}</td>
          <td className={styles.centerDifference}>+{fmt(row.added_qty)} / -{fmt(row.removed_qty)}</td>
          <td><span className={`${styles.status} ${styles[`status${row.status}`]}`}>{row.status.replaceAll('_', ' ')}</span></td>
        </tr>)}</tbody>
      </table></div> : <p className={styles.empty}>No stock opname sessions yet.</p>}
      </>}

      {showSession && selectedSession && typeof document !== 'undefined' ? createPortal(<div className={`${styles.backdrop} ${styles.sessionBackdrop}`}><div className={styles.sessionModal} role="dialog" aria-modal="true" aria-labelledby="so-session-title"><div className={styles.sessionArea}>
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
        <div className={styles.sessionHeading}>
          <div><h3 id="so-session-title">{sessionCode(selectedSession.id)} <span className={styles.scope}>{selectedSessionMeta?.selection_mode === 'PRODUCT' ? `${(selectedSessionMeta.selected_skus || [selectedSessionMeta.selected_sku]).filter(Boolean).length} SKU · ` : ''}{selectedSession.scope}</span></h3>
          </div>
          <div className={styles.sessionActions}>
            {editable && (selectedSession.created_by === currentUserId || canPost) ? <button type="button" className={`${styles.ghostButton} ${styles.deleteSession}`} onClick={cancelSession} disabled={busy || dirty || sessionHasChanges} title={dirty || sessionHasChanges ? 'Only untouched sessions can be deleted' : 'Delete empty session'}><Trash2 size={16} /> Delete session</button> : null}
            {canPost && selectedSession.status === 'REVIEW' ? <button type="button" className={styles.primaryButton} onClick={openReview} disabled={busy}>Review & Post</button> : null}
            <button type="button" className={styles.iconButton} onClick={closeSession} disabled={busy} aria-label="Close stock opname" title="Close"><X size={18} /></button>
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
          {countSelectionMode === 'PRODUCT' ? <label className={styles.countProductFilter}>SKU / Product
            <select className={styles.input} value={countProductSku} disabled={busy || sessionProductsLoading} onChange={(event) => selectCountProduct(event.target.value)}>
              <option value="">{sessionProductsLoading ? 'Loading products...' : 'All session products'}</option>
              {countProductOptions.map((product) => <option key={product.sku} value={product.sku}>{product.sku}{product.name ? ` | ${product.name}` : ''}</option>)}
            </select>
          </label> : null}
          <div className={styles.mobileLocationRow}>
          <label className={styles.mobileLocation}>Counting location
            <select className={styles.input} value={selectedLocationId || ''} disabled={busy} onChange={(event) => selectLocation(Number(event.target.value))}>
              <option value="" disabled>Select location</option>
              {scopedLocations.map((row) => <option key={row.id} value={row.rack_location_id}>{locationInfo.get(row.rack_location_id)?.location_name || `Location ${row.rack_location_id}`}{row.completed_at ? ' - Counted' : ''}</option>)}
            </select>
          </label>
            {editable && selectedLocation ? <button type="button" className={styles.ghostButton} title="Add item found physically" aria-expanded={showAdd} onClick={toggleAddItem}>Add Item</button> : null}
          </div>
          <div className={styles.locationPane}>
            <div className={styles.paneHeading}><h4>Locations</h4><span>{scopedLocations.length}</span></div>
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
              <div className={`${styles.paneHeading} ${styles.countHeading} ${styles.desktopCountHeading}`}><div className={styles.countLocationIdentity}><h4>{locationInfo.get(selectedLocationId)?.location_name || `Location ${selectedLocationId}`}</h4><span>{selectedLocation.completed_at ? 'Location counted' : 'Count in progress'} · {items.length} items</span></div>
                {editable ? <button type="button" className={styles.ghostButton} title="Add item found physically" aria-expanded={showAdd} onClick={toggleAddItem}>Add Item</button> : null}
              </div>
              {showAdd && editable ? <div className={styles.addItem}>
                <label>Found item not listed in WMS</label>
                <div className={styles.addFields}><div ref={addProductFieldRef} className={styles.productSearch} onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setShowAddProductOptions(false) }}>
                  <input className={styles.input} value={newSku} autoComplete="off" onClick={() => { if (!selectedProduct) setShowAddProductOptions(true) }} onKeyDown={(event) => { if (event.key === 'Escape' && showAddProductOptions) { event.stopPropagation(); setShowAddProductOptions(false) } }} onChange={(event) => { setNewSku(event.target.value); setSelectedProduct(null); setProducts([]); setShowAddProductOptions(true) }} placeholder="Search Arkline SKU or product" aria-label="Arkline SKU or product" />
                  {showAddProductOptions && products.length ? <div className={styles.suggestions}>{products.map((product) => <button type="button" key={product.sku_induk} onMouseDown={(event) => event.preventDefault()} onClick={() => { setSelectedProduct(product); setNewSku(product.sku_induk); setProducts([]); setShowAddProductOptions(false) }}><strong>{product.sku_induk}</strong><span>{product.nama_produk}</span></button>)}</div> : null}
                </div><select className={styles.input} value={newSize} onChange={(event) => setNewSize(event.target.value)} aria-label="Size"><option value="">Size</option>{SIZES.map((value) => <option key={value}>{value}</option>)}</select>
                  <button type="button" className={styles.primaryButton} onClick={addItem} disabled={busy || !selectedProduct || !newSize}>Add</button></div>
              </div> : null}
              {items.length ? <div className={`${styles.tableScroll} ${styles.countTableScroll}`}><table className={`${styles.table} ${styles.countTable}`}>
                <thead><tr><th>SKU / Product</th><th>Size</th><th className={styles.num}>WMS</th><th className={styles.num}>Adjust + / -</th><th className={styles.num}>Physical after SO</th><th>Reason if different</th></tr></thead>
                <tbody>{items.map((row) => {
                  const draft = drafts[row.id] || { delta: '', reason: '' }
                  const variance = draft.delta === '' ? null : Number(draft.delta)
                  return <tr key={row.id}>
                    <td className={styles.productCell}><strong>{row.sku_id || '-'}</strong><span>{row.item_name}</span>{editable && row.is_manual ? <button type="button" className={`${styles.removeItem} ${styles.ghostButton}`} disabled={busy} onClick={() => removeItem(row)}><Trash2 size={15} /> Remove item</button> : null}</td><td data-label="Size">{row.size || '-'}</td><td data-label="WMS qty" className={styles.num}>{fmt(row.system_qty)}</td>
                    <td data-label="Difference"><input className={`${styles.input} ${styles.qtyInput} ${styles.desktopCount}`} type="number" step="1" inputMode="decimal" placeholder="0" value={draft.delta} disabled={!editable || busy} aria-label={`Adjustment ${row.sku_id} ${row.size || '-'}`} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], delta: event.target.value } }))} /><span className={`${styles.mobileCount} ${variance > 0 ? styles.positive : variance < 0 ? styles.negative : ''}`}>{variance == null ? '-' : `${variance > 0 ? '+' : ''}${fmt(variance)}`}</span></td>
                    <td data-label="Physical qty" className={`${styles.physicalCell} ${styles.num}`}><span className={styles.desktopCount}>{variance == null ? '-' : fmt(Number(row.system_qty) + variance)}</span><input className={`${styles.input} ${styles.mobileCount}`} type="number" inputMode="numeric" min="0" step="1" value={variance == null ? '' : Number(row.system_qty) + variance} placeholder="Qty" disabled={!editable || busy} aria-label={`Physical qty ${row.sku_id} ${row.size || '-'}`} onChange={(event) => { const value = event.target.value; setDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], delta: value === '' ? '' : String(Number(value) - Number(row.system_qty)) } })) }} /></td>
                    <td data-label="Reason if different" className={styles.reasonCell}><input className={styles.input} value={draft.reason} disabled={!editable || busy} placeholder={variance ? 'Required' : 'Optional'} aria-label={`Reason ${row.sku_id} ${row.size || '-'}`} onChange={(event) => setDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], reason: event.target.value } }))} /></td>
                  </tr>
                })}</tbody>
              </table></div> : <p className={styles.empty}>No WMS items here. Verify that the location is physically empty, or add an item found during counting.</p>}
              {editable ? <div className={styles.countActions}><span>{selectedVariance > 0 ? '+' : ''}{fmt(selectedVariance)} pcs in this location{dirty ? ' · Unsaved' : ''}</span><button type="button" className={styles.ghostButton} onClick={() => saveLocation(false)} disabled={busy || !dirty}>Save draft</button><button type="button" className={styles.primaryButton} onClick={() => saveLocation(true)} disabled={busy}>Complete</button></div> : null}
            </> : <p className={styles.empty}>Select a location to review its count.</p>}
          </div>
        </div>
      </div></div></div>, document.body) : null}

    </>}

    {showCreate && typeof document !== 'undefined' ? createPortal(<div className={styles.backdrop}><div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="new-so-title">
      <div className={styles.modalHead}><h3 id="new-so-title">New Stock Opname</h3><button type="button" className={styles.iconButton} onClick={() => setShowCreate(false)} aria-label="Close"><X size={18} /></button></div>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <div className={styles.modeToggle} role="group" aria-label="Stock opname method">
        {[['PRODUCT', 'Product Based'], ['LOCATION', 'Location Based']].map(([value, label]) => <button key={value} type="button" aria-pressed={sessionMode === value} onClick={() => { setSessionMode(value); setScope(value === 'PRODUCT' ? 'FULL' : 'PALLET'); setCreateLocationIds([]); setError('') }}>{label}</button>)}
      </div>
      {sessionMode === 'PRODUCT' ? <>
        <div ref={createProductFieldRef} className={styles.createProductField} onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setShowCreateProductOptions(false) }}>
          <label htmlFor="stock-opname-create-sku">Arkline SKU / Product</label>
          <input id="stock-opname-create-sku" className={styles.input} type="search" autoComplete="off" value={createSkuSearch}
            onFocus={() => setShowCreateProductOptions(true)}
            onClick={() => setShowCreateProductOptions(true)}
            onChange={(event) => { setCreateSkuSearch(event.target.value); setShowCreateProductOptions(true) }}
            placeholder="Search SKU or product name" />
          {showCreateProductOptions ? <div className={styles.createResults} role="listbox" aria-label="Arkline products">
            {createProductsLoading ? <span className={styles.resultEmpty}>Loading products...</span>
              : createProducts.length ? createProducts.map((product) => <button type="button" role="option" aria-selected="false" key={product.sku_induk} onMouseDown={(event) => event.preventDefault()} onClick={() => { setCreateSelectedProducts((current) => current.some((item) => item.sku_induk === product.sku_induk) ? current : [...current, product]); setCreateSkuSearch(''); setShowCreateProductOptions(false) }}><strong>{product.sku_induk}</strong><span>{product.nama_produk}</span></button>)
                : <span className={styles.resultEmpty}>No matching products</span>}
          </div> : null}
        </div>
        {createSelectedProducts.length ? <div className={styles.selectedProducts} aria-label="Selected products">{createSelectedProducts.map((product) => <div key={product.sku_induk} className={styles.selectedProduct}><span><strong>{product.sku_induk}</strong> {product.nama_produk}</span><button type="button" onClick={() => setCreateSelectedProducts((current) => current.filter((item) => item.sku_induk !== product.sku_induk))} aria-label={`Remove ${product.sku_induk}`} title="Remove product"><X size={16} /></button></div>)}</div> : null}
        <label>Location scope<select className={styles.input} value={scope} onChange={(event) => setScope(event.target.value)}><option value="FULL">All locations</option><option value="PALLET">Pallet only</option><option value="SHELVING">Shelving only</option></select></label>
      </> : <>
        <label>Location type<select className={styles.input} value={scope} onChange={(event) => { setScope(event.target.value); setCreateLocationIds([]) }}><option value="PALLET">Pallet</option><option value="SHELVING">Shelving</option></select></label>
        <label>SEARCH LOCATION<input className={`${styles.input} ${styles.locationSearchInput}`} type="search" value={createLocationSearch} onChange={(event) => setCreateLocationSearch(event.target.value.toUpperCase())} placeholder="SEARCH LOCATION" /></label>
        <div className={styles.createLocationList} role="group" aria-label="Choose locations">{cycle.filter((row) => row.location_type?.toUpperCase() === scope && row.location_name?.toLowerCase().includes(createLocationSearch.toLowerCase())).map((row) => <label key={row.rack_location_id}><input type="checkbox" checked={createLocationIds.includes(row.rack_location_id)} onChange={(event) => setCreateLocationIds((current) => event.target.checked ? [...current, row.rack_location_id] : current.filter((id) => id !== row.rack_location_id))} /><span>{row.location_name}</span></label>)}</div>
        <span className={styles.selectionCount}>{createLocationIds.length} selected</span>
      </>}
      <label>Session note<textarea className={styles.input} rows="2" value={sessionNote} onChange={(event) => setSessionNote(event.target.value)} placeholder="Optional" /></label>
      <div className={styles.modalActions}><button type="button" className={styles.ghostButton} onClick={() => setShowCreate(false)}>Cancel</button><button type="button" className={styles.primaryButton} onClick={createSession} disabled={busy || (sessionMode === 'PRODUCT' ? !createSelectedProducts.length : !createLocationIds.length)}>{busy ? 'Creating...' : 'Create session'}</button></div>
    </div></div>, document.body) : null}
    {showReview && typeof document !== 'undefined' ? createPortal(<div className={styles.backdrop}><div className={styles.reviewModal} role="dialog" aria-modal="true" aria-labelledby="review-so-title"><div className={styles.modalHead}><div><h3 id="review-so-title">Review {sessionCode(selectedId)}</h3><p>{selectedSession?.scope} · {fmt(selectedSession?.location_count)} locations · {fmt(selectedSession?.difference_items)} differing items</p></div><button type="button" className={styles.iconButton} onClick={() => setShowReview(false)} aria-label="Close review"><X size={18} /></button></div>{error ? <p role="alert" className={styles.error}>{error}</p> : null}{reviewLoading ? <p className={styles.empty}>Loading differences...</p> : reviewRows.length ? <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Location</th><th>SKU / Product</th><th>Size</th><th className={styles.num}>WMS</th><th className={styles.num}>Adjust</th><th className={styles.num}>Physical</th><th>Reason</th></tr></thead><tbody>{reviewRows.map((row) => { const delta = Number(row.counted_qty) - Number(row.system_qty); return <tr key={row.id}><td>{locationInfo.get(row.rack_location_id)?.location_name || row.rack_location_id}</td><td className={styles.productCell}><strong>{row.sku_id}</strong><span>{row.item_name}</span></td><td>{row.size || '-'}</td><td className={styles.num}>{fmt(row.system_qty)}</td><td className={`${styles.num} ${delta > 0 ? styles.positive : styles.negative}`}>{delta > 0 ? '+' : ''}{fmt(delta)}</td><td className={styles.num}>{fmt(row.counted_qty)}</td><td>{row.reason}</td></tr> })}</tbody></table></div> : <p className={styles.empty}>All counted items match WMS. Posting will record the completed count without changing stock.</p>}<div className={styles.modalActions}><button type="button" className={styles.ghostButton} onClick={() => setShowReview(false)}>Back</button><button type="button" className={styles.primaryButton} onClick={postSession} disabled={busy || reviewLoading}>{busy ? 'Posting...' : 'Post Stock Opname'}</button></div></div></div>, document.body) : null}
  </section>
}
