'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { mergeRejectReasons, setRejectReasonRepairability, updateRejectReasonDetails } from './actions'
import styles from './reject-reasons.module.css'

const STATUS = [
  { value: 'all', label: 'All' },
  { value: 'unassigned', label: 'Not classified' },
  { value: 'repairable', label: 'Repairable' },
  { value: 'unrepairable', label: 'Unrepairable' },
]

function statusOf(reason) {
  return reason.is_repairable == null ? 'unassigned' : reason.is_repairable ? 'repairable' : 'unrepairable'
}

export default function RejectReasonsClient({ reasons, loadError }) {
  const router = useRouter()
  const [items, setItems] = useState(reasons)
  const [filter, setFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [targetBySource, setTargetBySource] = useState({})
  const [targetQueryBySource, setTargetQueryBySource] = useState({})
  const [activeTargetSourceId, setActiveTargetSourceId] = useState(null)
  const [confirmSource, setConfirmSource] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [nameDraft, setNameDraft] = useState('')
  const [categoryDraft, setCategoryDraft] = useState('')
  const [editError, setEditError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, startTransition] = useTransition()

  const categories = [...new Set(items.map((item) => item.category?.trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
  const filtered = items.filter((item) =>
    (filter === 'all' || statusOf(item) === filter) &&
    (categoryFilter === 'all' || item.category === categoryFilter) &&
    [item.reason_name, item.category || ''].some((value) => value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  )
  const source = items.find((item) => item.id === confirmSource)
  const target = items.find((item) => item.id === targetBySource[confirmSource])
  const editingReason = items.find((item) => item.id === editingId)

  function changeStatus(item, value) {
    setNotice('')
    startTransition(async () => {
      const result = await setRejectReasonRepairability(item.id, value)
      if (!result.ok) return setNotice(result.message)
      setItems((current) => current.map((row) => row.id === item.id
        ? { ...row, is_repairable: value === 'unassigned' ? null : value === 'repairable' }
        : row))
      setNotice(`${item.reason_name} updated.`)
      router.refresh()
    })
  }

  function changeTarget(sourceId, value) {
    const normalized = value.trim().toLocaleLowerCase()
    const match = items.find((candidate) =>
      candidate.id !== sourceId && candidate.is_active &&
      candidate.reason_name.toLocaleLowerCase() === normalized
    )
    setTargetQueryBySource((current) => ({ ...current, [sourceId]: value }))
    setTargetBySource((current) => ({ ...current, [sourceId]: match?.id || '' }))
  }

  function openEdit(item) {
    setEditingId(item.id)
    setNameDraft(item.reason_name)
    setCategoryDraft(item.category || '')
    setEditError('')
  }

  function saveEdit(event) {
    event.preventDefault()
    if (!editingReason) return
    setEditError('')
    startTransition(async () => {
      const result = await updateRejectReasonDetails(editingReason.id, nameDraft, categoryDraft)
      if (!result.ok) return setEditError(result.message)
      setItems((current) => current.map((row) => row.id === editingReason.id
        ? { ...row, reason_name: result.reason_name, category: result.category }
        : row).sort((left, right) => left.reason_name.localeCompare(right.reason_name)))
      setTargetQueryBySource((current) => Object.fromEntries(
        Object.entries(current).map(([sourceId, value]) => [sourceId,
          targetBySource[sourceId] === editingReason.id ? result.reason_name : value])
      ))
      setEditingId(null)
      setNotice(`${editingReason.reason_name} updated.`)
      router.refresh()
    })
  }

  function confirmMerge() {
    if (!source || !target) return
    setNotice('')
    startTransition(async () => {
      const result = await mergeRejectReasons(source.id, target.id)
      if (!result.ok) return setNotice(result.message)
      setItems((current) => current.filter((row) => row.id !== source.id))
      setTargetBySource((current) => ({ ...current, [source.id]: '' }))
      setTargetQueryBySource((current) => ({ ...current, [source.id]: '' }))
      setConfirmSource(null)
      setNotice(`${source.reason_name} merged into ${target.reason_name}.`)
      router.refresh()
    })
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>SETTINGS / ARKLINE</p>
          <h1>Reject Reasons</h1>
          <p>Classify reasons and consolidate duplicates without losing their QC links.</p>
        </div>
        <span className={styles.total}>{items.length} reasons</span>
      </header>

      <section className={styles.panel}>
        <div className={styles.controls}>
          <div className={styles.tabs} role="group" aria-label="Filter repairability">
            {STATUS.map((option) => (
              <button key={option.value} type="button" className={filter === option.value ? styles.activeTab : styles.tab} onClick={() => setFilter(option.value)}>
                {option.label} <span>{option.value === 'all' ? items.length : items.filter((item) => statusOf(item) === option.value).length}</span>
              </button>
            ))}
          </div>
          <select className={styles.categoryFilter} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter reject category">
            <option value="all">All categories</option>
            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
          <input className={styles.search} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search reject reason" aria-label="Search reject reason" />
        </div>

        {loadError ? <p className={styles.error} role="alert">{loadError}</p> : null}
        {notice ? <p className={styles.notice} role="status">{notice}</p> : null}
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Reject reason</th><th>Category</th><th>Repairability</th><th>Consolidate into</th><th>Action</th></tr></thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td><strong>{item.reason_name}</strong>{!item.is_active ? <small>Inactive</small> : null}</td>
                  <td>{item.category || <span className={styles.muted}>Not set</span>}</td>
                  <td><select value={statusOf(item)} onChange={(event) => changeStatus(item, event.target.value)} disabled={pending} aria-label={`Repairability of ${item.reason_name}`}>
                    {STATUS.slice(1).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select></td>
                  <td><input
                    className={styles.targetInput}
                    type="text"
                    list="reject-reason-targets"
                    value={targetQueryBySource[item.id] || ''}
                    onFocus={() => setActiveTargetSourceId(item.id)}
                    onChange={(event) => changeTarget(item.id, event.target.value)}
                    disabled={pending}
                    placeholder="Type to find a reason"
                    autoComplete="off"
                    aria-label={`Merge ${item.reason_name} into`}
                  /></td>
                  <td><div className={styles.rowActions}>
                    <button type="button" className={styles.mergeButton} disabled={pending} onClick={() => openEdit(item)}>Edit</button>
                    <button type="button" className={styles.mergeButton} disabled={pending || !targetBySource[item.id]} onClick={() => setConfirmSource(item.id)}>Merge</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="reject-reason-targets">
            {items.filter((candidate) => candidate.is_active && candidate.id !== activeTargetSourceId).map((candidate) => (
              <option key={candidate.id} value={candidate.reason_name} />
            ))}
          </datalist>
          {!filtered.length && !loadError ? <p className={styles.empty}>No reject reasons match this filter.</p> : null}
        </div>
      </section>

      {editingReason ? <div className={styles.overlay} role="presentation" onMouseDown={() => !pending && setEditingId(null)}>
        <form className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="edit-title" onMouseDown={(event) => event.stopPropagation()} onSubmit={saveEdit}>
          <p className={styles.eyebrow}>ARKLINE REJECT REASON</p>
          <h2 id="edit-title">Edit reject reason</h2>
          <label className={styles.field}>Reason name
            <input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} required maxLength={160} disabled={pending} />
          </label>
          <label className={styles.field}>Category
            <input value={categoryDraft} onChange={(event) => setCategoryDraft(event.target.value)} list="reject-reason-categories" maxLength={80} placeholder="e.g. Jahitan, Noda" disabled={pending} />
          </label>
          <datalist id="reject-reason-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist>
          {editError ? <p className={styles.error} role="alert">{editError}</p> : null}
          <div className={styles.dialogActions}>
            <button type="button" onClick={() => setEditingId(null)} disabled={pending}>Cancel</button>
            <button type="submit" className={styles.confirmButton} disabled={pending || !nameDraft.trim()}>{pending ? 'Saving...' : 'Save changes'}</button>
          </div>
        </form>
      </div> : null}

      {source && target ? <div className={styles.overlay} role="presentation" onMouseDown={() => !pending && setConfirmSource(null)}>
        <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="merge-title" onMouseDown={(event) => event.stopPropagation()}>
          <p className={styles.eyebrow}>CONFIRM MERGE</p>
          <h2 id="merge-title">Merge reject reasons?</h2>
          <p><strong>{source.reason_name}</strong> will be replaced by <strong>{target.reason_name}</strong> in linked Arkline QC and return records. The old name remains in the merge audit log.</p>
          {notice ? <p className={styles.error} role="alert">{notice}</p> : null}
          <div className={styles.dialogActions}>
            <button type="button" onClick={() => setConfirmSource(null)} disabled={pending}>Cancel</button>
            <button type="button" className={styles.confirmButton} onClick={confirmMerge} disabled={pending}>{pending ? 'Merging...' : 'Confirm merge'}</button>
          </div>
        </section>
      </div> : null}
    </main>
  )
}
