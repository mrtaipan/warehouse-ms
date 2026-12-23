'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { approveBirthdayGiftRequest } from './actions'
import styles from '../arkline/arkline.module.css'

export default function BirthdayGiftApprovalClient({ requestId }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (pending || feedback?.ok) return
    const data = new FormData(event.currentTarget)
    data.set('next_status', event.nativeEvent.submitter?.value || '')
    setPending(true)
    setFeedback(null)
    try {
      const result = await approveBirthdayGiftRequest(data)
      setFeedback(result)
      if (result?.ok) router.refresh()
    } catch {
      setFeedback({ ok: false, message: 'Could not confirm this decision. Refresh before retrying.' })
    } finally {
      setPending(false)
    }
  }

  return <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
    <input type="hidden" name="request_id" value={requestId} />
    <label htmlFor={`gift-stock-group-${requestId}`} style={{ fontSize: 11, color: '#475569' }}>Stock group</label>
    <select id={`gift-stock-group-${requestId}`} name="source_type" defaultValue="" disabled={pending || feedback?.ok} style={{ minHeight: 30, border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 8px', fontSize: 11, color: '#0f172a', background: '#fff' }}>
      <option value="">Choose group</option>
      <option value="MOB">MOB</option>
      <option value="OI">OI</option>
      <option value="ARKLINE">Arkline</option>
    </select>
    <button type="submit" value="APPROVED" disabled={pending || feedback?.ok} className={styles.primaryButton} style={{ minHeight: 30, borderRadius: 999, fontSize: 11 }}>{pending ? 'Saving...' : 'Approve'}</button>
    <button type="submit" value="REJECTED" disabled={pending || feedback?.ok} className={styles.secondaryButton} style={{ minHeight: 30, borderRadius: 999, fontSize: 11 }}>Reject</button>
    {feedback ? <p role={feedback.ok ? 'status' : 'alert'} style={{ flexBasis: '100%', margin: 0, fontSize: 12, color: feedback.ok ? '#166534' : '#b91c1c' }}>{feedback.message}</p> : null}
  </form>
}
