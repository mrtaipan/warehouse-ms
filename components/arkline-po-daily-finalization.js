'use client'

import { useEffect, useState } from 'react'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta',
})

function formatDate(value) {
  return value ? dateFormat.format(new Date(value + 'T12:00:00+07:00')) : '-'
}

const rowStyle = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 16px' }
const buttonStyle = { border: '1px solid #cbd5e1', borderRadius: 8, padding: '8px 12px', cursor: 'pointer', background: '#fff', color: '#172033' }

export default function ArklinePoDailyFinalization({ supabase, itemId }) {
  const [days, setDays] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      if (!itemId) {
        if (active) { setDays([]); setLoading(false) }
        return
      }
      const { data, error: listError } = await supabase.rpc('list_arkline_po_daily_grade_a', { p_item_id: itemId })
      if (!active) return
      if (listError) {
        setError(listError.message)
        setLoading(false)
        return
      }
      const rows = await Promise.all((data || []).map(async (day) => {
        if (!day.task_ids?.length) return day
        const { data: preview, error: previewError } = await supabase.rpc('preview_arkline_po_daily_grade_a', { p_task_ids: day.task_ids })
        return { ...day, preview, error: previewError?.message }
      }))
      if (active) { setDays(rows); setLoading(false) }
    }
    load().catch((err) => {
      if (active) { setError(err.message); setLoading(false) }
    })
    return () => { active = false }
  }, [supabase, itemId, revision])

  async function finalize(day) {
    if (busy || !day.preview?.ready) return
    setBusy(true)
    setError('')
    try {
      const allocation = (day.preview.sizes || []).map((s) => ({ size: s.size, qty: s.qty_a }))
      const { error: saveError } = await supabase.rpc('finalize_arkline_po_daily_grade_a', {
        p_task_ids: day.task_ids, p_size_allocation: allocation,
      })
      if (saveError) { setError(saveError.message); return }
      setConfirm('')
      setRevision((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p>Loading Grade A finalization...</p>
  const groups = Map.groupBy ? Map.groupBy(days, (day) => day.receive_date) : days.reduce((map, day) => {
    if (!map.has(day.receive_date)) map.set(day.receive_date, [])
    map.get(day.receive_date).push(day)
    return map
  }, new Map())
  return <div style={{ display: 'grid', gap: 12 }}>
    {error && <div role="alert" style={{ color: '#b91c1c' }}>{error}</div>}
    {!days.length && !error && <p>No completed PO QC tasks are available for finalization.</p>}
    {Array.from(groups, ([date, entries]) => <details key={date} style={{ border: '1px solid #dbe4ef', borderRadius: 10, padding: 12 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Received {formatDate(date)}</summary>
      <div style={{ display: 'grid', gap: 12, paddingTop: 12 }}>
        {entries.map((day) => <div key={day.qc_date} style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12, display: 'grid', gap: 8 }}>
          <div style={rowStyle}>
            <strong>QC {formatDate(day.qc_date)}</strong>
            {day.finalized_qty > 0 && <span style={{ color: '#047857' }}>Finalized QC {day.finalized_qty} pcs</span>}
            {day.preview && <span>Checked {day.preview.received_qty} / Grade A {day.preview.grade_a_qty} / Reject B-C {day.preview.reject_detail_qty}</span>}
          </div>
          {day.finalized_sizes?.length > 0 && <div style={{ display: 'grid', gap: 6, color: '#047857' }}>
            <strong>Grade A Finalized: {day.finalized_sizes.reduce((sum, s) => sum + Number(s.qty || 0), 0)} pcs</strong>
            <div style={rowStyle}>{day.finalized_sizes.map((s) => <span key={s.size}>{s.size}: <strong>{s.qty}</strong></span>)}</div>
          </div>}
          {day.error || (day.preview && !day.preview.ready) ? <span role="alert" style={{ color: '#b45309' }}>{day.error || day.preview.reason}</span> : null}
          {day.preview && <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: 13 }}>
            <thead><tr style={{ background: '#f1f5f9' }}><th>Size</th><th>Checked</th><th>Reject</th><th>Grade A</th></tr></thead>
            <tbody>{day.preview.sizes.map((s) => <tr key={s.size} style={{ borderBottom: '1px solid #e2e8f0' }}>
              <td>{s.size}</td><td>{s.received_qty}</td><td>{s.rejected_qty}</td><td>{s.qty_a}</td>
            </tr>)}</tbody>
          </table></div>}
          {day.task_ids?.length ? <div style={rowStyle}>
            {confirm === day.qc_date + date ? <>
              <span>Move Grade A to Storage Queue?</span>
              <button type="button" style={buttonStyle} onClick={() => setConfirm('')} disabled={busy}>Cancel</button>
              <button type="button" style={buttonStyle} onClick={() => finalize(day)} disabled={busy}>{busy ? 'Finalizing...' : 'Confirm'}</button>
            </> : <button type="button" style={buttonStyle} disabled={busy || !day.preview?.ready} onClick={() => setConfirm(day.qc_date + date)}>Finalize Grade A</button>}
          </div> : <strong style={{ color: '#047857' }}>Grade A Finalized</strong>}
        </div>)}
      </div>
    </details>)}
  </div>
}
