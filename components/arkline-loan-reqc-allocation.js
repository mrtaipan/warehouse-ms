'use client'

import { useEffect, useState } from 'react'
import { getRolesForPermissionCode } from '@/utils/role-permissions'
import styles from './regular-reqc-workflow.module.css'

export default function ArklineLoanReqcAllocation({ supabase, loanId, saveRef, onAllocated }) {
  const [items, setItems] = useState([])
  const [inspectors, setInspectors] = useState([])
  const [drafts, setDrafts] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      if (!loanId) { setItems([]); setLoading(false); return }
      const [itemResult, profileResult, roleResult] = await Promise.all([
        supabase.rpc('list_arkline_loan_outstanding_items', { p_loan_id: loanId }),
        supabase.from('dir_user_profiles').select('email, display_name, role, is_qc_active, qc_active_date'),
        getRolesForPermissionCode(supabase, 'qc.grading_task.view'),
      ])
      if (!active) return
      const failure = itemResult.error || profileResult.error || roleResult.error
      if (failure) setError(failure.message)
      setItems(itemResult.data || [])
      const roles = new Set((roleResult.data || []).map((r) => r.role))
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
      const date = Object.fromEntries(today.map((p) => [p.type, p.value]))
      const workDate = date.year + '-' + date.month + '-' + date.day
      setInspectors((profileResult.data || []).filter((p) =>
        (roles.has(p.role) || String(p.role).toLowerCase() === 'admin') &&
        p.is_qc_active && String(p.qc_active_date || '').slice(0, 10) === workDate))
      setLoading(false)
    }
    load().catch((err) => { if (active) { setError(err.message); setLoading(false) } })
    return () => { active = false }
  }, [supabase, loanId, revision])

  function update(id, field, value) {
    setSuccess('')
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [field]: value } }))
  }

  async function savePlan() {
    if (busy) return
    const selected = items.filter((item) => {
      const draft = drafts[item.request_item_id] || {}
      return draft.inspector || draft.qty
    })
    if (!selected.length) {
      setError('Enter an inspector and qty for at least one item.')
      return
    }
    const allocations = selected.map((item) => {
      const draft = drafts[item.request_item_id]
      return { request_item_id: item.request_item_id, inspector: draft.inspector, qty: Number(draft.qty) }
    })
    if (allocations.some((row, index) =>
      !row.inspector || !Number.isInteger(row.qty) || row.qty < 1 ||
      row.qty > Number(selected[index].available_qty))) {
      setError('Each selected item needs an inspector and qty within its outstanding balance.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { error: saveError } = await supabase.rpc('save_arkline_loan_reqc_plan', { p_allocations: allocations })
      if (saveError) { setError(saveError.message); return }
      setDrafts({})
      setSuccess('QC plan saved.')
      setRevision((n) => n + 1)
      onAllocated?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    saveRef.current = savePlan
    return () => { if (saveRef.current === savePlan) saveRef.current = null }
  })

  if (!loanId) return null
  return <section className={styles.page + ' ' + styles.queuePage}>
    <div className={styles.sectionHeader}>
      <h2>Outstanding Loan Items</h2>
    </div>
    {error && <p className={styles.messageError} role="alert">{error}</p>}
    {success && <p className={styles.messageSuccess} role="status">{success}</p>}
    {loading && <p className={styles.empty}>Loading loan items...</p>}
    {!loading && !items.length && !error && <p className={styles.empty}>No outstanding loan items.</p>}
    <div className={styles.allocationList}>
      {items.map((item) => <div key={item.request_item_id} className={styles.allocationCard}>
        <div className={styles.allocationItemHeader}>
          <div><strong>{item.item_name}</strong><span>{item.sku_id || 'No SKU'}</span></div>
          <span className={styles.allocationSize}>{item.size || 'No size'}</span>
        </div>
        <div className={styles.allocationStats}>
          <div><span>Outstanding</span><strong>{item.available_qty}</strong></div>
        </div>
        <div className={styles.allocationForm}>
          <label className={styles.queueField}><span>Inspector</span>
            <select className={styles.queueSelect} value={drafts[item.request_item_id]?.inspector || ''} onChange={(e) => update(item.request_item_id, 'inspector', e.target.value)}>
              <option value="">Choose inspector</option>
              {inspectors.map((p) => <option key={p.email} value={p.email}>{p.display_name || p.email}</option>)}
            </select>
          </label>
          <label className={styles.queueField}><span>Qty</span>
            <input className={styles.queueQtyInput} type="number" min="1" max={item.available_qty} step="1"
              value={drafts[item.request_item_id]?.qty || ''} onChange={(e) => update(item.request_item_id, 'qty', e.target.value)} />
          </label>
        </div>
      </div>)}
    </div>
  </section>
}
