'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/browser'
import styles from './endorsement-snapshot.module.css'

export default function EndorsementDeliverables({ quantities, onChange, children }) {
  const [types, setTypes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [createError, setCreateError] = useState('')
  const dialog = useRef(null)
  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      try {
        const result = await createClient().from('arkline_dir_deliverables').select('id, code, name').eq('is_active', true).order('code')
        if (result.error) throw result.error
        if (!cancelled) { setTypes(result.data || []); setError('') }
      } catch (loadError) { if (!cancelled) setError(loadError.message || 'Unable to load deliverables.') }
      finally { if (!cancelled) setLoading(false) }
    }
    void load()
    return () => { cancelled = true }
  }, [attempt])
  async function create(event) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setCreateError('')
    try {
      if (!/^[A-Z][A-Z0-9]{1,11}$/.test(code) || !name.trim()) throw new Error('Enter a unique 2-12 character code and a full name.')
      const result = await createClient().from('arkline_dir_deliverables').insert({ code, name: name.trim() }).select('id,code,name').single()
      if (result.error) throw new Error(result.error.code === '23505' ? 'This code already exists. Choose another code.' : result.error.message)
      setTypes(current => [...current, result.data].sort((a, b) => a.code.localeCompare(b.code)))
      dialog.current.close()
    } catch (saveError) { setCreateError(saveError.message || 'Unable to add type.') }
    finally { setSaving(false) }
  }
  return <section className={styles.deliverablesSection} aria-label="Deliverable quantities">
    <div className={styles.deliverablesHeading}><h4>SoW / Deliverables</h4><button type="button" title="Add deliverable type" aria-label="Add deliverable type" onClick={() => { setCode(''); setName(''); setCreateError(''); dialog.current.showModal() }}><Plus size={16} /></button></div>
    {children}
    {loading ? <p role="status">Loading deliverables...</p> : error ? <p role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button></p> : <div className={styles.deliverableQuantities}>{types.map(type => <label key={type.id} title={type.name}><span tabIndex={0} title={type.name}>{type.code}</span><input aria-label={`${type.code} / ${type.name} quantity`} title={type.name} type="number" min="0" step="1" placeholder="0" value={quantities[type.id] || ''} onChange={event => onChange({ ...quantities, [type.id]: event.target.value })} /></label>)}</div>}
    <dialog ref={dialog} className={`${styles.modal} ${styles.deliverableTypeModal}`} aria-labelledby="new-deliverable-title" onCancel={event => { if (saving) event.preventDefault() }}>
      <header className={styles.detailHeader}><h3 id="new-deliverable-title">New Deliverable Type</h3><button type="button" className={styles.close} disabled={saving} aria-label="Close deliverable form" onClick={() => dialog.current.close()}><X size={18} /></button></header>
      <form onSubmit={create} className={styles.typeForm}>
        <label>Code<input required maxLength={12} pattern="[A-Z][A-Z0-9]{1,11}" autoFocus value={code} disabled={saving} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="YT" /></label>
        <label>Full name<input required maxLength={120} value={name} disabled={saving} onChange={event => setName(event.target.value)} placeholder="YouTube Video" /></label>
        {createError && <p role="alert" className={styles.itemError}>{createError}</p>}
        <div className={styles.typeActions}><button type="submit" className={styles.primary} disabled={saving}>{saving ? 'Saving...' : 'Add Type'}</button></div>
      </form>
    </dialog>
  </section>
}
