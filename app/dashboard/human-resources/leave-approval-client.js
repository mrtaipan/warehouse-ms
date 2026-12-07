'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { approveLeaveRequest } from './actions'
import styles from '../arkline/arkline.module.css'

export default function LeaveApprovalClient({ requestId }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState(null)
  async function submit(event) {
    event.preventDefault()
    if (pending || feedback?.ok) return
    const form = new FormData(event.currentTarget)
    form.set('next_status', event.nativeEvent.submitter?.value || '')
    setPending(true)
    setFeedback(null)
    try {
      const result = await approveLeaveRequest(form)
      setFeedback(result)
      if (result?.ok) router.refresh()
    } catch {
      setFeedback({ ok: false, message: 'Approval could not be confirmed. Refresh to check the current status before retrying.' })
    } finally {
      setPending(false)
    }
  }
  return <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
    <input type="hidden" name="request_id" value={requestId} />
    <button type="submit" value="APPROVED" disabled={pending || feedback?.ok} className={styles.primaryButton} style={{ minHeight: 30, borderRadius: 999, fontSize: 11 }}>{pending ? 'Saving...' : 'Approve'}</button>
    <button type="submit" value="REJECTED" disabled={pending || feedback?.ok} className={styles.secondaryButton} style={{ minHeight: 30, borderRadius: 999, fontSize: 11 }}>Reject</button>
    {feedback ? <p role={feedback.ok ? 'status' : 'alert'} style={{ flexBasis: '100%', margin: 0, fontSize: 12, color: feedback.ok ? '#166534' : '#b91c1c' }}>{feedback.message}</p> : null}
  </form>
}
