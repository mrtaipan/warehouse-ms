'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { createClient } from '@/utils/supabase/browser'
import { loadRejectStorageOutbounds } from '@/components/reject-storage-release'
import { groupRejectStorageHistory } from '@/utils/reject-storage-history.mjs'
import { compareRejectSizes } from '@/utils/reject-storage-selection.mjs'
import styles from './reject-storage-release.module.css'
import tableStyles from '@/app/dashboard/qc/retur-report/retur-report.module.css'

const supabase = createClient()

async function loadByIds(table, columns, ids) {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)))
  const rows = []
  for (let start = 0; start < uniqueIds.length; start += 200) {
    const { data, error } = await supabase.from(table).select(columns).in('id', uniqueIds.slice(start, start + 200))
    if (error) throw error
    rows.push(...(data || []))
  }
  return rows
}

async function loadArklineHistory() {
  const rows = await loadRejectStorageOutbounds('ARKLINE')
  const lines = await loadByIds('arkline_qc_rejection_storage_lines', 'id, storage_batch_id, size, grade', rows.map((row) => row.arkline_line_id))
  const batches = await loadByIds('arkline_qc_rejection_storage_batches', 'id, storage_number, sku_induk, model_name_snapshot, source_type, po_id', lines.map((line) => line.storage_batch_id))
  const byId = new Map(batches.map((batch) => [String(batch.id), batch]))
  const items = lines.map((line) => {
    const batch = byId.get(String(line.storage_batch_id))
    return {
      id: line.id, koli: batch?.storage_number || '-', sku: batch?.sku_induk || '',
      name: batch?.model_name_snapshot || batch?.sku_induk || 'Arkline item',
      size: line.size, grade: line.grade, sourceType: batch?.source_type || '', poId: batch?.po_id || '',
    }
  })
  return { rows, items }
}

function toggle(setter, key) {
  setter((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
}

function ExpandButton({ expanded, onClick, label, children }) {
  return <span className={tableStyles.storageKoliCell}>
    <button type="button" className={tableStyles.storageTableToggle} aria-expanded={expanded}
      aria-label={(expanded ? 'Collapse ' : 'Expand ') + label} onClick={onClick}>{expanded ? '-' : '+'}</button>
    {children}
  </span>
}

export default function StorageReleaseHistory({ regularItems, allowRegular = true, getReleasedBy }) {
  const [data, setData] = useState({ regular: [], arkline: [], arklineItems: [], errors: [] })
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const [size, setSize] = useState('')
  const [openProducts, setOpenProducts] = useState(() => new Set())
  const [openSizes, setOpenSizes] = useState(() => new Set())

  useEffect(() => {
    let active = true
    const requests = [
      allowRegular ? loadRejectStorageOutbounds('REGULAR').then((rows) => ({ type: 'regular', rows })) : Promise.resolve({ type: 'regular', rows: [] }),
      loadArklineHistory().then((result) => ({ type: 'arkline', ...result })),
    ]
    Promise.allSettled(requests).then((results) => {
      if (!active) return
      const next = { regular: [], arkline: [], arklineItems: [], errors: [] }
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          next.errors.push((index === 0 ? 'Reguler: ' : 'Arkline: ') + (result.reason?.message || 'Could not load release history.'))
        } else if (result.value.type === 'regular') next.regular = result.value.rows
        else { next.arkline = result.value.rows; next.arklineItems = result.value.items }
      })
      setData(next)
      setLoading(false)
    })
    return () => { active = false }
  }, [allowRegular, attempt])

  const allGroups = useMemo(() => [
    ...groupRejectStorageHistory(data.regular, regularItems, 'REGULAR').map((group) => ({ ...group, source: 'Reguler', key: 'regular:' + group.key })),
    ...groupRejectStorageHistory(data.arkline, data.arklineItems, 'ARKLINE').map((group) => ({ ...group, source: 'Arkline', key: 'arkline:' + group.key })),
  ].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [data, regularItems])
  const sizes = useMemo(() => Array.from(new Set(allGroups.flatMap((group) => group.sizes.map((entry) => entry.size)))).sort(compareRejectSizes), [allGroups])
  const groups = useMemo(() => [
    ...groupRejectStorageHistory(data.regular, regularItems, 'REGULAR', { search, size }).map((group) => ({ ...group, source: 'Reguler', key: 'regular:' + group.key })),
    ...groupRejectStorageHistory(data.arkline, data.arklineItems, 'ARKLINE', { search, size }).map((group) => ({ ...group, source: 'Arkline', key: 'arkline:' + group.key })),
  ].filter((group) => !source || group.source === source).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), [data, regularItems, search, size, source])

  return (
    <section>
      <div className={styles.releaseHistoryFilters}>
        <label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Product, SKU, koli, reason..." /></label>
        <label>Source<select value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="">All sources</option>
          {allowRegular ? <option value="Reguler">Reguler</option> : null}
          <option value="Arkline">Arkline</option>
        </select></label>
        <label>Size<select value={size} onChange={(event) => setSize(event.target.value)}>
          <option value="">All sizes</option>{sizes.map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <button type="button" title="Clear filters" aria-label="Clear filters" onClick={() => { setSearch(''); setSource(''); setSize('') }}><RotateCcw size={16} /></button>
      </div>
      {data.errors.map((error) => <p key={error} role="alert">{error}</p>)}
      {data.errors.length ? <button type="button" onClick={() => { setLoading(true); setAttempt((value) => value + 1) }}>Retry</button> : null}
      {loading ? <p className={styles.emptyHistory}>Loading release history...</p> : !groups.length ? (
        <p className={styles.emptyHistory}>No release history matches this search.</p>
      ) : (
        <div className={tableStyles.tableWrap}>
          <table className={`${tableStyles.table} ${tableStyles.storageTable}`}>
            <thead><tr><th>SKU / Product</th><th className={tableStyles.centerNumberCell}>Released Qty</th><th>Source</th><th className={tableStyles.centerNumberCell}>Sizes</th><th className={tableStyles.centerNumberCell}>Release Details</th></tr></thead>
            <tbody>{groups.map((group) => {
              const expanded = openProducts.has(group.key)
              return <Fragment key={group.key}>
                <tr className={tableStyles.storageParentRow}>
                  <td><ExpandButton expanded={expanded} label={group.name} onClick={() => toggle(setOpenProducts, group.key)}>
                    <strong>{group.name}{group.sku ? ' · ' + group.sku : ''}</strong>
                  </ExpandButton></td>
                  <td className={tableStyles.centerNumberCell}><strong>{group.qty}</strong></td><td>{group.source}</td>
                  <td className={tableStyles.centerNumberCell}>{group.sizes.length}</td>
                  <td className={tableStyles.centerNumberCell}>{group.sizes.reduce((sum, entry) => sum + entry.entries.length, 0)}</td>
                </tr>
                {expanded ? <tr className={tableStyles.storageExpandedRow}><td colSpan={5}>
                  <div className={tableStyles.storageNestedPanel}>
                    <table className={`${tableStyles.table} ${tableStyles.storageSizeTable}`}>
                      <thead><tr><th>Size</th><th className={tableStyles.centerNumberCell}>Released Qty</th><th className={tableStyles.centerNumberCell}>Release Details</th></tr></thead>
                      <tbody>{group.sizes.map((sizeGroup) => {
                        const key = JSON.stringify([group.key, sizeGroup.size])
                        const sizeExpanded = openSizes.has(key)
                        return <Fragment key={key}>
                          <tr>
                            <td><ExpandButton expanded={sizeExpanded} label={group.name + ' ' + sizeGroup.size} onClick={() => toggle(setOpenSizes, key)}><strong>{sizeGroup.size}</strong></ExpandButton></td>
                            <td className={tableStyles.centerNumberCell}>{sizeGroup.qty}</td>
                            <td className={tableStyles.centerNumberCell}>{sizeGroup.entries.length}</td>
                          </tr>
                          {sizeExpanded ? <tr className={tableStyles.storageNestedRow}><td colSpan={3}>
                            <table className={`${tableStyles.table} ${tableStyles.storageDetailTable}`}>
                              <thead><tr><th>Koli</th><th className={tableStyles.centerNumberCell}>Qty</th><th>Destination</th><th>Reason</th><th>By</th><th>Released</th></tr></thead>
                              <tbody>{sizeGroup.entries.map((entry) => <tr key={entry.id}>
                                <td>{entry.koli}</td><td className={tableStyles.centerNumberCell}>{entry.qty}</td>
                                <td>{entry.destination || '-'}</td><td>{entry.reason || '-'}</td>
                                <td>{getReleasedBy ? getReleasedBy(entry.released_by) : entry.released_by || '-'}</td>
                                <td>{entry.released_at ? new Date(entry.released_at).toLocaleString('id-ID') : '-'}</td>
                              </tr>)}</tbody>
                            </table>
                          </td></tr> : null}
                        </Fragment>
                      })}</tbody>
                    </table>
                  </div>
                </td></tr> : null}
              </Fragment>
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
