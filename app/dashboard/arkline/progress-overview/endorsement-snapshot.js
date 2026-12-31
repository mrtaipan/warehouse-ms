'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/browser'
import { Plus, X } from 'lucide-react'
import EndorsementReport from './endorsement-report'
import EndorsementDeliverables from './endorsement-deliverables'
import { normalizeEndorsementField, phoneSuffix, endorsementUsernameSuggestions, buildDeliverableQuantities } from '@/lib/arkline-endorsement-input.mjs'
import shared from './progress-overview.module.css'
import styles from './endorsement-snapshot.module.css'

const fields = [
  ['recipient', 'Recipient name'], ['username', 'Account / username'], ['phone', 'Phone number'],
  ['address', 'Delivery address'], ['courier', 'Courier name'], ['service', 'Courier service'],
  ['invoice', 'Invoice number'], ['paymentAmount', 'Amount to Pay (Rp)'],
  ['category', 'Payment category'], ['bank', 'Bank name'],
  ['account', 'Account name'], ['accountNumber', 'Account number'], ['notes', 'Notes'],
]

const steps = ['Profile & Deliverables', 'Products & Delivery', 'Payment']
function formatProductValue(value = '') {
  if (!value) return ''
  const [integer, decimal] = value.split('.')
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (decimal !== undefined ? `,${decimal}` : '')
}

function parseProductValue(value) {
  const normalized = value.replace(/\./g, '').replace(/[^\d,]/g, '')
  if (!normalized) return ''
  const [integer, ...decimal] = normalized.split(',')
  return (integer.replace(/^0+(?=\d)/, '') || '0') + (decimal.length ? `.${decimal.join('').slice(0, 2)}` : '')
}
const stepFields = [
  ['recipient', 'username', 'phone', 'address', 'notes'], ['courier', 'service'],
  ['invoice', 'paymentAmount', 'category', 'account', 'bank', 'accountNumber'],
]

export default function EndorsementSnapshot({ canRegister = false, search = '', refreshVersion = 0, onUpdated }) {
  const [masters, setMasters] = useState({ products: [], couriers: [], services: [], categories: [] })
  const [masterLoading, setMasterLoading] = useState(true)
  const [masterError, setMasterError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [records, setRecords] = useState([])
  const [recordsError, setRecordsError] = useState('')
  const [recordsVersion, setRecordsVersion] = useState(0)
  const [recordsLoading, setRecordsLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [success, setSuccess] = useState('')
  const [files, setFiles] = useState([])
  const [deliverableQuantities, setDeliverableQuantities] = useState({})
  const requestRef = useRef(null)
  const fileInput = useRef(null)
  useEffect(() => {
    let cancelled = false
    async function loadRecords() {
      setRecordsLoading(true)
      const rows = []
      let failure = null
      for (let start = 0; !cancelled; start += 500) {
        const result = await createClient().from('arkline_endorsements').select('id, recipient_name, username, phone, address, notes, deliverable_entries:arkline_endorsement_deliverables(qty,type:arkline_dir_deliverables(code,name)), endorsement_fee, created_at, waybill:delivery_resi_manual(resi_manual), payment:arkline_payment!arkline_endorsements_payment_id_fkey(id,invoice_number,status,amount), payments:arkline_payment!arkline_payment_endorsement_id_fkey(id,invoice_number,status,amount), items:arkline_endorsement_items(id,sku,product_name,size,qty,unit_value)').order('created_at', { ascending: false }).order('id').range(start, start + 499)
        if (result.error) { failure = result.error; break }
        rows.push(...(result.data || []))
        if ((result.data || []).length < 500) break
      }
      if (cancelled) return
      setRecordsLoading(false)
      setRecordsError(failure?.message || '')
      if (!failure) { setRecords(rows); onUpdated?.(new Date()) }
    }
    void loadRecords()
    return () => { cancelled = true }
  }, [recordsVersion, refreshVersion, onUpdated])
  useEffect(() => {
    let cancelled = false
    async function load() {
      setMasterLoading(true)
      setMasterError('')
      const client = createClient()
      try {
        async function catalog() {
          const rows = []
          for (let from = 0; ; from += 1000) {
            const result = await client.from('arkline_dir_products').select('sku_induk, nama_produk, is_active, kategori_produk, kategori_pengadaan').order('sku_induk').range(from, from + 999)
            if (result.error) throw result.error
            rows.push(...result.data)
            if (result.data.length < 1000) break
          }
          return rows.filter(row => row.sku_induk).map(row => ({ sku: row.sku_induk, name: row.nama_produk || row.sku_induk, active: row.is_active !== false, category: row.kategori_produk || '', procurementCategory: row.kategori_pengadaan || '' }))
        }
        if (!canRegister) {
          const products = await catalog()
          if (!cancelled) setMasters({ products, couriers: [], services: [], categories: [] })
          return
        }
        const [products, couriers, services, categories] = await Promise.all([
          catalog(),
          client.from('delivery_courier').select('id, nama').neq('is_active', false).order('nama'),
          client.from('delivery_courier_subclass').select('id, courier_name, courier_service').neq('is_active', false).order('courier_service'),
          client.from('dir_reimbursement_categories').select('id, name').eq('is_active', true).order('id'),
        ])
        for (const result of [couriers, services, categories]) if (result.error) throw result.error
        if (!cancelled) setMasters({ products, couriers: couriers.data, services: services.data, categories: categories.data })
      } catch (error) {
        if (!cancelled) setMasterError(error.message || 'Unable to load registration options.')
      } finally {
        if (!cancelled) setMasterLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [loadAttempt, canRegister])
  const products = masters.products.filter(product => product.active)
  const usernameSuggestions = endorsementUsernameSuggestions(records)
  const dialog = useRef(null)
  const [step, setStep] = useState(0)
  const [draft, setDraft] = useState({ createPayment: false })
  const createPayment = draft.createPayment === true
  const stepCount = createPayment ? 3 : 2
  const [items, setItems] = useState([])
  const [productDraft, setProductDraft] = useState({ sku: '', name: '', size: '', qty: '', productValue: '' })
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [itemError, setItemError] = useState('')
  const endorsementCategory = masters.categories.find(category => ['KOL/ENDORSE', 'KOL/ENDORSED'].includes(String(category.name || '').replace(/\s+/g, '').toUpperCase()))
  async function submit() {
    if (!canRegister) return
    if (saving) return
    setSaveError('')
    if (!requestRef.current) {
      if (['recipient', 'username', 'phone', 'address'].some(key => !String(draft[key] || '').trim())) { setStep(0); setSaveError('Complete recipient, username, phone, and address.'); return }
      let structuredDeliverables
      try { structuredDeliverables = buildDeliverableQuantities(deliverableQuantities) }
      catch (error) { setStep(0); setSaveError(error.message); return }
      if (!items.length || !draft.courier) { setStep(1); setSaveError('Add products and select a courier.'); return }
      if (draft.fee === undefined || draft.fee === '' || !Number.isFinite(Number(draft.fee)) || Number(draft.fee) < 0) { setStep(0); setSaveError('Enter the agreed endorsement fee in Profile & Deliverables (zero is allowed for an unpaid collaboration).'); return }
      if (createPayment && (Number(draft.paymentAmount ?? draft.fee) <= 0 || Number(draft.paymentAmount ?? draft.fee) > Number(draft.fee))) { setStep(2); setSaveError('Payment amount must be positive and not exceed the agreed endorsement fee.'); return }
      if (createPayment && (!endorsementCategory || ['account', 'bank', 'accountNumber'].some(key => !String(draft[key] || '').trim()) || (!draft.autoInvoice && !draft.invoice?.trim()))) { setStep(2); setSaveError('Complete invoice, bank details, and payment category.'); return }
      if (items.some(item => item.productValue === '' || !Number.isFinite(Number(item.productValue)) || Number(item.productValue) < 0)) { setStep(1); setSaveError('Enter product value for every item.'); return }
      const normalizedDraft = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, typeof value === 'string' ? normalizeEndorsementField(key, value) : value]))
      normalizedDraft.phone = `+62${phoneSuffix(draft.phone)}`
      normalizedDraft.deliverableQuantities = structuredDeliverables
      normalizedDraft.createPayment = createPayment
      if (createPayment) normalizedDraft.paymentAmount = draft.paymentAmount ?? draft.fee
      requestRef.current = { id: crypto.randomUUID(), draft: normalizedDraft, items: [...items], files: createPayment ? [...files] : [], uploaded: [] }
    }
    setSaving(true)
    const request = requestRef.current
    try {
      const client = createClient()
      const { data: { user }, error: authError } = await client.auth.getUser()
      if (authError || !user) throw new Error('Please sign in again.')
      for (let index = request.uploaded.length; index < request.files.length; index += 1) {
        const file = request.files[index]
        const path = `endorsements/${user.id}/${request.id}/${index}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
        const upload = await client.storage.from('arkline-payments').upload(path, file, { upsert: true })
        if (upload.error) throw upload.error
        request.uploaded.push({ path, name: file.name, size: file.size, type: file.type })
      }
      const result = await client.rpc('submit_arkline_endorsement', { p_id: request.id, p_draft: request.draft, p_items: request.items, p_files: request.uploaded })
      if (result.error) throw result.error
      setSuccess(request.draft.createPayment ? 'Endorsement saved. Manual waybill and Submitted payment created.' : 'Endorsement and manual waybill saved. No payment request created.')
      setRecordsVersion(value => value + 1)
      requestRef.current = null
      setDraft({ createPayment: false }); setItems([]); setFiles([]); setDeliverableQuantities({})
      dialog.current.close()
    } catch (error) {
      if (error.code === 'P0001' || /^(22|23)/.test(error.code || '')) {
        // Database errors roll back the whole registration; allow corrections.
        if (request.uploaded.length) await createClient().storage.from('arkline-payments').remove(request.uploaded.map(file => file.path))
        requestRef.current = null
        setSaveError(error.message || 'Please correct the registration details.')
      } else {
        setSaveError(`${error.message || 'Unable to save.'} Retry will use the same registration to prevent duplicates.`)
      }
    } finally { setSaving(false) }
  }
  function addItem() {
    if (!productDraft.sku || !productDraft.size || !Number.isInteger(Number(productDraft.qty)) || Number(productDraft.qty) <= 0) {
      setItemError('Select a product and size, then enter a whole quantity greater than zero.')
      return
    }
    setItems(current => [...current, { ...productDraft }])
    setProductDraft({ sku: '', name: '', size: '', qty: '', productValue: '' })
    setItemError('')
    setSuggestionsOpen(false)
  }
  return <section className={styles.panel}>
    {success && <p role="status">{success}</p>}
    {recordsError && <p role="alert">{recordsError}</p>}
    {recordsLoading && <p role="status">Loading endorsements...</p>}
    <EndorsementReport records={records} catalog={masters.products} catalogLoading={masterLoading} catalogError={masterError} search={search} onRegister={canRegister ? () => { setStep(requestRef.current ? stepCount - 1 : 0); dialog.current.showModal() } : undefined} />
    <dialog ref={dialog} className={styles.modal} aria-labelledby="endorsement-title" onCancel={event => { if (saving) event.preventDefault() }}>
        <div className={styles.modalHeader}><div className={styles.identity}><p>ARKLINE ENDORSEMENT</p><h3 id="endorsement-title">Registration</h3></div>
        <div className={styles.wizardProgress}>
        <div className={styles.progress}><strong>Step {step + 1} of {stepCount}</strong><div className={styles.track}><span style={{ width: `${((step + 1) / stepCount) * 100}%` }} /></div></div>
        <nav className={styles.steps} aria-label="Registration steps">{steps.slice(0, 2).map((label, index) => <button key={label} type="button" disabled={saving || Boolean(requestRef.current)} aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}><span>{String(index + 1).padStart(2, '0')}</span>{label}</button>)}
          <div className={styles.paymentStep}><input id="endorsement-create-payment" type="checkbox" checked={createPayment} disabled={saving || Boolean(requestRef.current)} onChange={event => { setDraft(current => ({ ...current, createPayment: event.target.checked })); if (!event.target.checked && step === 2) setStep(1) }} />{createPayment ? <button type="button" disabled={saving || Boolean(requestRef.current)} aria-current={step === 2 ? 'step' : undefined} onClick={() => setStep(2)}><span>03</span>Payment</button> : <label htmlFor="endorsement-create-payment">Create Payment Request</label>}</div>
        </nav>
        </div><button type="button" disabled={saving} className={styles.close} aria-label="Close registration" onClick={() => dialog.current.close()}><X size={24} /></button></div>
        {saveError && <p role="alert" className={styles.itemError}>{saveError}</p>}
        <div className={styles.body} inert={saving || Boolean(requestRef.current) ? true : undefined}>
        {masterLoading && <p className={styles.hint} role="status">Loading directory options...</p>}
        {masterError && <div role="alert" className={styles.itemError}>{masterError} <button type="button" onClick={() => setLoadAttempt(value => value + 1)}>Retry</button></div>}
        {step === 1 && <p className={styles.hint}>Manual waybill: ARKLINE. Recipient and items are taken from this registration.</p>}
        <div className={styles.grid}>{fields.filter(([key]) => stepFields[step].includes(key) && (createPayment || !['invoice', 'category', 'account', 'bank', 'accountNumber'].includes(key))).map(([key, label]) => key === 'invoice' ? <div key={key} className={styles.invoiceField}>
          <div className={styles.invoiceHeading}><label htmlFor="endorsement-invoice">{label}</label><label className={styles.autoInvoice}><input type="checkbox" checked={Boolean(draft.autoInvoice)} onChange={e => setDraft(current => ({ ...current, autoInvoice: e.target.checked }))} /> No invoice number</label></div>
          <input id="endorsement-invoice" readOnly={Boolean(draft.autoInvoice)} value={draft.autoInvoice ? 'Auto' : draft.invoice || ''} onChange={e => setDraft(current => ({ ...current, invoice: e.target.value }))} />
        </div> : <label key={key} className={['address', 'sow', 'notes'].includes(key) ? styles.full : ''}><span>{key === 'fee' && !createPayment ? 'Endorsement fee (Rp) - Optional' : label}</span>
          {key === 'category' ? <input readOnly value={endorsementCategory?.name || (masterLoading ? 'Loading...' : 'KOL/ENDORSE (not found in category master)')} /> : ['courier', 'service'].includes(key) ? <select disabled={masterLoading || Boolean(masterError) || (key === 'service' && !draft.courier)} value={draft[key] || ''} onChange={e => setDraft(current => ({ ...current, [key]: e.target.value, ...(key === 'courier' ? { service: '' } : {}) }))}>
            <option value="">{masterLoading ? 'Loading...' : `Select ${label.toLowerCase()}`}</option>
            {(key === 'courier' ? masters.couriers.map(row => ({ id: row.id, value: row.nama, label: row.nama })) : key === 'service' ? masters.services.filter(row => row.courier_name === draft.courier).map(row => ({ id: row.id, value: row.courier_service, label: row.courier_service })) : masters.categories.map(row => ({ id: row.id, value: String(row.id), label: row.name }))).map(option => <option key={option.id} value={option.value}>{option.label}</option>)}
          </select> : key === 'username' ? <input type="text" list="endorsement-usernames" autoComplete="off" placeholder="@username" value={draft.username || ''} onChange={e => setDraft({ ...draft, username: normalizeEndorsementField('username', e.target.value) })} /> : key === 'phone' ? <span className={styles.phoneField}><span aria-hidden="true">+62</span><input type="tel" inputMode="numeric" aria-label="Phone number after +62" placeholder="81234567890" value={draft.phone || ''} onChange={e => setDraft({ ...draft, phone: phoneSuffix(e.target.value) })} /></span> : ['address', 'sow', 'notes'].includes(key) ? <textarea value={draft[key] || ''} onChange={e => setDraft({ ...draft, [key]: normalizeEndorsementField(key, e.target.value) })} /> : <input type="text" inputMode={key === 'paymentAmount' ? 'decimal' : key === 'accountNumber' ? 'numeric' : undefined} value={key === 'paymentAmount' ? formatProductValue(draft.paymentAmount ?? draft.fee) : draft[key] || ''} onChange={e => setDraft({ ...draft, [key]: key === 'paymentAmount' ? parseProductValue(e.target.value) : normalizeEndorsementField(key, e.target.value) })} />}
        </label>)}</div>
        <datalist id="endorsement-usernames">{usernameSuggestions.map(username => <option key={username} value={username} />)}</datalist>
        {step === 0 && <EndorsementDeliverables quantities={deliverableQuantities} onChange={setDeliverableQuantities}>
          <label className={styles.deliverableFee}><span>Endorsement Fee (Rp) *</span><input type="text" inputMode="decimal" required placeholder="0" value={formatProductValue(draft.fee)} onChange={event => setDraft(current => ({ ...current, fee: parseProductValue(event.target.value) }))} /></label>
        </EndorsementDeliverables>}
        {step === 1 && <section className={styles.productSection}><h4>Endorsed Products</h4><div className={styles.item}>
          <label>SKU / product<div className={styles.autocomplete}><input autoComplete="off" placeholder="Type SKU or product name" value={productDraft.name} onFocus={() => setSuggestionsOpen(true)} onKeyDown={event => { if (event.key === 'Escape') setSuggestionsOpen(false) }} onChange={e => { setProductDraft({ ...productDraft, name: e.target.value, sku: '' }); setSuggestionsOpen(true) }} />
          {suggestionsOpen && productDraft.name && !productDraft.sku && <div className={styles.suggestions}>{products.filter(product => `${product.sku} ${product.name}`.toUpperCase().includes(productDraft.name.toUpperCase())).map(product => <button type="button" key={product.sku} onClick={() => { setProductDraft({ ...productDraft, sku: product.sku, name: product.name }); setSuggestionsOpen(false) }}><strong>{product.sku}</strong><span>{product.name}</span></button>)}</div>}</div></label>
          <label>Size<select value={productDraft.size} onChange={e => setProductDraft({ ...productDraft, size: e.target.value })}><option value="">Select</option>{['XS', 'S', 'M', 'L', 'XL', 'XXL', 'One Size'].map(size => <option key={size}>{size}</option>)}</select></label>
          <label>Qty<input type="number" min="1" step="1" value={productDraft.qty} onChange={e => setProductDraft({ ...productDraft, qty: e.target.value })} /></label>
          <label>Product value / unit (Rp)<input type="text" inputMode="decimal" placeholder="0" value={formatProductValue(productDraft.productValue)} onChange={e => setProductDraft({ ...productDraft, productValue: parseProductValue(e.target.value) })} /></label>
          <button type="button" className={styles.primary} onClick={addItem}>Add</button>
        </div>
        {itemError && <p role="alert" className={styles.itemError}>{itemError}</p>}
        {items.length ? <div className={styles.productList}>{items.map((item, index) => <div className={styles.productRow} key={index}><div><strong>{item.sku} | {item.name}</strong><span>Size {item.size} · Qty {item.qty} · Value / unit Rp {Number(item.productValue || 0).toLocaleString('id-ID')} · Total Rp {(Number(item.productValue || 0) * Number(item.qty)).toLocaleString('id-ID')}</span></div><button type="button" className={styles.close} aria-label={`Remove ${item.name}`} onClick={() => setItems(current => current.filter((_, i) => i !== index))}><X size={16} /></button></div>)}</div> : <p className={styles.hint}>Add one or more products to the endorsement.</p>}
        </section>}
        {step === 2 && createPayment && <section className={styles.attachments} aria-label="Supporting documents">
          <div className={styles.head}><h4>Supporting Documents</h4><button type="button" className={styles.addFile} onClick={() => fileInput.current.click()}><Plus size={16} /> Add files</button></div>
          <input ref={fileInput} className={styles.hiddenFile} type="file" multiple accept="image/*,.pdf" onChange={event => {
            const selected = Array.from(event.target.files || [])
            setFiles(current => [...current, ...selected.filter(file => !current.some(existing => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified))])
            event.target.value = ''
          }} />
          {files.length ? <div className={styles.fileList}>{files.map((file, index) => <div className={styles.fileChip} key={`${file.name}-${file.lastModified}-${index}`}><div><strong>{file.name}</strong><small>{(file.size / 1024).toLocaleString('en-US', { maximumFractionDigits: 0 })} KB</small></div><button type="button" className={styles.close} aria-label={`Remove ${file.name}`} onClick={() => setFiles(current => current.filter((_, i) => i !== index))}><X size={14} /></button></div>)}</div> : <p>Add invoice or supporting documents (PDF / images).</p>}
        </section>}
        </div>
        <footer className={styles.footer}><div className={styles.footerMeta}><strong>STEP {step + 1} OF {stepCount}</strong><small>{createPayment ? 'Creates endorsement, waybill, and Submitted payment.' : 'Creates endorsement and waybill only.'}</small></div><div><button type="button" disabled={saving || Boolean(requestRef.current)} onClick={() => { if (step) setStep(step - 1); else { setDraft({ createPayment: false }); setItems([]); setFiles([]); setDeliverableQuantities({}); setSaveError(''); setProductDraft({ sku: '', name: '', size: '', qty: '' }); setItemError(''); setSuggestionsOpen(false) } }}>{step ? 'Back' : 'Reset Form'}</button>{step < stepCount - 1 ? <button type="button" className={styles.primary} onClick={() => setStep(step + 1)}>Next</button> : <button type="button" className={styles.primary} disabled={saving || masterLoading || Boolean(masterError)} onClick={() => void submit()}>{saving ? 'Saving...' : requestRef.current ? 'Retry submit' : 'Submit endorsement'}</button>}</div></footer>
    </dialog>
  </section>
}
