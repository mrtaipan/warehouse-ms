'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { createClient } from '@/utils/supabase/browser'
import { compareRejectSizes, getRejectSizeGrade, getRejectReleaseKey } from '@/utils/reject-storage-selection.mjs'
import styles from './reject-storage-release.module.css'

const supabase = createClient()
const PAGE_SIZE = 1000
const getProductKey = (item) => String(item.sku || item.name || '').trim().toUpperCase()

function ProductPicker({ options, value, onChange, disabled }) {
  const id = useId()
  const [query, setQuery] = useState(() => options.find(([key]) => key === value)?.[1] || '')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selectedLabel = options.find(([key]) => key === value)?.[1] || ''
  const search = query === selectedLabel ? '' : query.trim().toLowerCase()
  const matches = options.filter(([key, label]) => !search || (key + ' ' + label).toLowerCase().includes(search))

  function choose(option) {
    setQuery(option[1])
    onChange(option[0])
    setOpen(false)
    setActive(0)
  }

  return (
    <div className={styles.productPicker}>
      <label htmlFor={id}>Product</label>
      <input
        id={id} role="combobox" autoComplete="off" value={query} disabled={disabled}
        placeholder="Search product or SKU" aria-autocomplete="list" aria-expanded={open}
        aria-controls={id + '-options'} aria-activedescendant={open && matches[active] ? id + '-option-' + active : undefined}
        onFocus={() => { setOpen(true); setActive(0) }}
        onBlur={() => { setOpen(false); setQuery(selectedLabel) }}
        onChange={(event) => { setQuery(event.target.value); if (value) onChange(''); setOpen(true); setActive(0) }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
            setActive((index) => Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))))
          } else if (event.key === 'Enter' && open && matches[active]) {
            event.preventDefault()
            choose(matches[active])
          }
        }}
      />
      {open && !disabled ? (
        <div id={id + '-options'} className={styles.productOptions} role="listbox" aria-label="Products">
          {matches.length ? matches.map((option, index) => (
            <div key={option[0]} id={id + '-option-' + index} role="option" aria-selected={value === option[0]}
              className={index === active ? styles.productOptionActive : styles.productOption}
              onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(option)}>
              {option[1]}
            </div>
          )) : <div className={styles.productOption}>No matching products</div>}
        </div>
      ) : null}
    </div>
  )
}

export async function loadRejectStorageOutbounds(sourceType) {
  const rows = []
  const column = sourceType === 'ARKLINE' ? 'arkline_line_id' : 'regular_reject_id'
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase.from('warehouse_reject_storage_outbounds')
      .select('id, regular_reject_id, arkline_line_id, qty, reason, destination, released_by, released_at')
      .not(column, 'is', null)
      .order('released_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if ((data || []).length < PAGE_SIZE) return rows
  }
}

export function getReleasedQtyBySource(rows, sourceType) {
  const amounts = new Map()
  const column = sourceType === 'ARKLINE' ? 'arkline_line_id' : 'regular_reject_id'
  for (const row of rows) {
    const key = String(row[column])
    amounts.set(key, (amounts.get(key) || 0) + Number(row.qty || 0))
  }
  return amounts
}

export default function RejectStorageRelease({ sourceType, items, onSaved, onClose, initialItemId = '' }) {
  const initialItem = items.find((item) => String(item.id) === String(initialItemId))
  const [selectedKoli, setSelectedKoli] = useState(initialItem?.koli || '')
  const [selectedProduct, setSelectedProduct] = useState(initialItem ? getProductKey(initialItem) : '')
  const [selectedSize, setSelectedSize] = useState(initialItem ? getRejectReleaseKey(initialItem, sourceType) : '')
  const [qty, setQty] = useState('')
  const [reason, setReason] = useState('')
  const [releaseTarget, setReleaseTarget] = useState('')
  const [destination, setDestination] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const koliOptions = useMemo(() => Array.from(new Set(items.filter((item) => item.available > 0).map((item) => item.koli))).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })), [items])
  const koliItems = items.filter((item) => item.koli === selectedKoli && item.available > 0)
  const productOptions = Array.from(new Map(koliItems.map((item) => [getProductKey(item), item.sku ? `${item.name} · ${item.sku}` : item.name])).entries())
    .sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }))
  const productItems = koliItems.filter((item) => getProductKey(item) === selectedProduct)
  const sizeOptions = Array.from(new Map(productItems.map((item) => {
    const option = getRejectSizeGrade(item)
    return [getRejectReleaseKey(item, sourceType), { ...option, sourceType: item.sourceType }]
  })).entries()).sort((a, b) => compareRejectSizes(a[1].size, b[1].size) || a[1].grade.localeCompare(b[1].grade))
  const selectedItems = productItems.filter((item) => getRejectReleaseKey(item, sourceType) === selectedSize)
  const isArklineRelease = sourceType === 'ARKLINE' && selectedItems.length > 0
  const availableQty = selectedItems.reduce((sum, item) => sum + Number(item.available || 0), 0)

  function resetSelectionDetails() {
    setQty('')
    setReleaseTarget('')
    setDestination('')
    setError('')
  }

  useEffect(() => {
    function onKeyDown(event) { if (event.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, saving])

  async function handleSubmit(event) {
    event.preventDefault()
    const amount = Number(qty)
    if (!selectedItems.length || !Number.isInteger(amount) || amount < 1 || amount > availableQty) {
      setError('Enter a quantity within the available balance.')
      return
    }
    if (!reason.trim()) {
      setError('Enter the reason for releasing this item.')
      return
    }
    if (isArklineRelease && (!['GRADE_A', 'OTHER'].includes(releaseTarget) || (releaseTarget === 'OTHER' && !destination.trim()))) {
      setError('Choose a release target and enter the destination for Other.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const sourceIds = selectedItems.map((item) => String(item.id))
      const { error: saveError } = isArklineRelease
        ? await supabase.rpc('release_arkline_reject', {
          p_source_ids: sourceIds, p_qty: amount, p_reason: reason.trim(),
          p_target: releaseTarget, p_destination: releaseTarget === 'OTHER' ? destination.trim() : null,
        })
        : await supabase.rpc('release_reject_storage_selection', {
          p_source_type: sourceType, p_source_ids: sourceIds, p_qty: amount,
          p_reason: reason.trim(), p_destination: null,
        })
      if (saveError) throw saveError
      await onSaved()
      onClose()
    } catch (saveError) {
      setError(saveError.message || 'Could not release the item.')
    } finally {
      setSaving(false)
    }
  }

  if (typeof document === 'undefined') return null

  return createPortal((
    <div className={styles.overlay} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
      <form className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="reject-release-title" onSubmit={handleSubmit}>
        <header className={styles.header}>
          <div><span className={styles.eyebrow}>Reject Storage</span><h2 id="reject-release-title">Release from Koli</h2></div>
          <button type="button" className={styles.close} onClick={onClose} disabled={saving} aria-label="Close">×</button>
        </header>
        <div className={styles.sourceGrid}>
          <label>Koli Number
            <select value={selectedKoli} onChange={(event) => { setSelectedKoli(event.target.value); setSelectedProduct(''); setSelectedSize(''); resetSelectionDetails() }} required disabled={saving || Boolean(initialItemId)}>
              <option value="">Choose koli</option>
              {koliOptions.map((koli) => <option key={koli} value={koli}>{koli}</option>)}
            </select>
          </label>
          <ProductPicker key={selectedKoli} options={productOptions} value={selectedProduct}
            onChange={(value) => { setSelectedProduct(value); setSelectedSize(''); resetSelectionDetails() }}
            disabled={saving || !selectedKoli || Boolean(initialItemId)} />
          <label>Size
            <select value={selectedSize} onChange={(event) => { setSelectedSize(event.target.value); resetSelectionDetails() }} required disabled={saving || !selectedProduct || Boolean(initialItemId)}>
              <option value="">Choose size</option>
              {sizeOptions.map(([key, option]) => <option key={key} value={key}>{option.size || 'No size'}{option.grade ? ` · Grade ${option.grade}` : ''}{sourceType === 'ARKLINE' && option.sourceType ? ` · ${option.sourceType.replaceAll('_', ' ')}` : ''}</option>)}
            </select>
          </label>
        </div>
        {selectedSize ? (
          <div className={styles.releaseDetails}>
            <div className={styles.availability}><span>Available in koli</span><strong>{availableQty} <small>pcs</small></strong></div>
            <div className={styles.detailGrid}>
              <label>Qty to release
                <div className={styles.qtyControl}>
                  <input type="number" min="1" max={availableQty} step="1" value={qty} onChange={(event) => { const value = event.target.value; setQty(value === '' ? '' : String(Math.min(availableQty, Math.max(0, Number(value) || 0)))) }} required disabled={saving || availableQty < 1} />
                  <button type="button" onClick={() => setQty(String(availableQty))} disabled={saving || availableQty < 1} title="Use all available quantity">All</button>
                </div>
              </label>
              {isArklineRelease ? <>
                <label>Release to
                  <select value={releaseTarget} onChange={(event) => { setReleaseTarget(event.target.value); setDestination(''); setError('') }} required disabled={saving}>
                    <option value="">Choose destination</option>
                    <option value="GRADE_A">Grade A / Storage Queue</option>
                    <option value="OTHER">Other</option>
                  </select>
                </label>
                {releaseTarget === 'OTHER' ? <label className={styles.reasonField}>Destination
                  <input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Where is it going?" required disabled={saving} />
                </label> : null}
              </> : null}
              <label className={styles.reasonField}>Release reason
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Enter the reason for this release" rows="3" required disabled={saving} />
              </label>
            </div>
          </div>
        ) : null}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <footer><button type="button" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className={styles.primary} disabled={saving || !selectedSize || availableQty < 1 || !qty || !reason.trim() || (isArklineRelease && (!releaseTarget || (releaseTarget === 'OTHER' && !destination.trim())))}>{saving ? 'Processing...' : 'Confirm Release'}</button></footer>
      </form>
    </div>
  ), document.body)
}
