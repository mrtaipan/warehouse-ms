'use client'

import { useRef, useState } from 'react'
import { Plus, History } from 'lucide-react'
import { buildContentDeliverableReport, buildEndorsementReport, endorsementDate, filterFeaturedCategories, endorsementPayments, endorsementPaymentSummary } from '@/lib/arkline-endorsement-report.mjs'
import { startForPeriod, periodKey, periodBoundary, PeriodDateField } from './snapshot-period-controls'
import shared from './progress-overview.module.css'
import sales from './sales-snapshot.module.css'
import styles from './endorsement-snapshot.module.css'

const money = value => 'Rp ' + Number(value || 0).toLocaleString('id-ID')

function PaymentEntries({ record }) {
  const payments = endorsementPayments(record)
  return payments.length ? <div className={styles.paymentEntries}>{payments.map(payment => <div key={payment.id || payment.invoice_number}><strong>{payment.invoice_number}</strong><small>{payment.status}{payment.amount != null ? ` / ${money(payment.amount)}` : ''}</small></div>)}</div> : 'No payment request'
}

function PaymentSummary({ record }) {
  const summary = endorsementPaymentSummary(record)
  const status = summary.fee === 0 ? 'No fee payable' : summary.paid >= summary.fee ? 'Paid in full' : summary.remaining === 0 ? 'Fully submitted - awaiting payment' : 'Not fully submitted'
  return <section className={styles.detailPaymentSummary} aria-label="Endorsement payment summary">
    <div className={styles.head}><h4>Payment Summary</h4><span className={summary.remaining > 0 ? styles.paymentIncomplete : styles.paymentComplete}>{status}</span></div>
    <div className={styles.paymentSummaryMetrics}>
      <div><span>Total Endorsement Fee</span><strong>{money(summary.fee)}</strong></div>
      <div><span>Submitted / Approved</span><strong>{money(summary.submitted)}</strong></div>
      <div><span>Paid</span><strong>{money(summary.paid)}</strong></div>
      <div><span>Remaining to Submit</span><strong>{money(summary.remaining)}</strong></div>
    </div>
  </section>
}

export default function EndorsementReport({ records, catalog = [], catalogLoading = false, catalogError = '', search = '', onRegister }) {
  const [view, setView] = useState('products')
  const [productMetric, setProductMetric] = useState('qty')
  const [deliverableMetric, setDeliverableMetric] = useState('frequency')
  const deliverableLabels = { frequency: 'Frequency', allocatedFee: 'Endorsement Fee' }
  const [productCategory, setProductCategory] = useState('')
  const productLabels = { qty: 'Quantity', productValue: 'Product Value', allocatedFee: 'Endorsement Fee', totalValue: 'Total Value' }
  const [partnerMetric, setPartnerMetric] = useState('frequency')
  const [valueType, setValueType] = useState('totalValue')
  const [historyPartner, setHistoryPartner] = useState('')
  const today = endorsementDate(new Date())
  const [range, setRange] = useState(() => ({ period: 'monthly', fromKey: periodKey(startForPeriod(today, 'monthly'), 'monthly'), toKey: periodKey(today, 'monthly') }))
  const { period, fromKey, toKey } = range
  const from = periodBoundary(fromKey, period, false, today)
  const to = periodBoundary(toKey, period, true, today)
  const [historyFrom, setHistoryFrom] = useState(today)
  const [historyTo, setHistoryTo] = useState(today)
  const [query, setQuery] = useState('')
  const [sku, setSku] = useState('')
  const [selectedDetail, setDetail] = useState(null)
  const detail = records.find(record => record.id === selectedDetail?.id) || selectedDetail
  const history = useRef(null)
  const dialog = useRef(null)
  const report = buildEndorsementReport(records, from, to)
  const deliverables = buildContentDeliverableReport(report.records, search)
    .sort((a, b) => b[deliverableMetric] - a[deliverableMetric] || a.code.localeCompare(b.code))
  const deliverableMaximum = Math.max(1, ...deliverables.map(item => item[deliverableMetric]))
  const deliverableTotal = deliverables.reduce((sum, item) => sum + item[deliverableMetric], 0)
  const categoryFilters = filterFeaturedCategories(report.products, catalog, productCategory)
  const products = categoryFilters.products.filter(product => `${product.name} ${product.sku}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => b[productMetric] - a[productMetric] || a.name.localeCompare(b.name))
  const maximum = Math.max(0, ...products.map(product => product[productMetric])) || 1
  const productTotal = products.reduce((sum, product) => sum + product[productMetric], 0)
  const partners = report.partners.filter(partner => [partner.username, ...partner.names].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const valueLabels = { fee: 'Endorsement Fee', productValue: 'Product Value', totalValue: 'Total Value' }
  const partnerValue = partner => partnerMetric === 'frequency' ? partner.frequency : partner[valueType]
  const rankedPartners = [...partners].sort((a, b) => partnerValue(b) - partnerValue(a) || a.username.localeCompare(b.username))
  const partnerMaximum = Math.max(1, ...partners.map(partnerValue))
  const partnerTotal = partners.reduce((sum, partner) => sum + partnerValue(partner), 0)
  const historyRecords = buildEndorsementReport(records, historyFrom, historyTo).records.filter(row =>
    (!historyPartner || (String(row.username || '').trim().replace(/^@+/, '').toLowerCase() || `unassigned:${row.id}`) === historyPartner) &&
    (!sku || row.items?.some(item => item.sku === sku)) &&
    (!query || [row.recipient_name, row.username, row.waybill?.resi_manual, ...endorsementPayments(row).map(payment => payment.invoice_number), ...(row.items || []).map(item => item.product_name + ' ' + item.sku)].join(' ').toLowerCase().includes(query.toLowerCase())))
  const productOptions = buildEndorsementReport(records).products
  function openPartnerHistory(partner) {
    setHistoryPartner(partner.key)
    setQuery('')
    setSku('')
    setHistoryFrom(from)
    setHistoryTo(to)
    history.current.showModal()
  }
  return <>
    <section className={sales.chartCard} aria-label="Endorsement Hub">
      <div className={sales.viewHeader}>
        <div className={sales.viewPicker}><h3>Endorsement Hub</h3><select aria-label="Endorsement view" value={view} onChange={event => setView(event.target.value)}><option value="products">Featured Products</option><option value="partners">KOL Partners</option><option value="deliverables">Content Deliverables</option></select></div>
        <div className={sales.chartControls}>
          {view === 'products' && <div className={styles.compactCategory}><select aria-label="Product Category" disabled={catalogLoading || Boolean(catalogError)} value={productCategory} onChange={event => setProductCategory(event.target.value)}><option value="">{catalogLoading ? 'Loading...' : 'All categories'}</option>{categoryFilters.categories.map(category => <option key={category} value={category}>{category}</option>)}</select></div>}
          <div className={`${sales.metricToggle} ${styles.periodToggle}`} role="group" aria-label="Endorsement interval">
            {['daily', 'monthly', 'annually'].map(option => <button type="button" key={option} className={period === option ? sales.metricActive : ''} aria-pressed={period === option} onClick={() => setRange({ period: option, fromKey: option === 'daily' ? today : periodKey(startForPeriod(today, option), option), toKey: periodKey(today, option) })}>{option === 'daily' ? 'Day' : option === 'monthly' ? 'Month' : 'Year'}</button>)}
          </div>
          <div className={styles.chartActions}>
            {onRegister && <button type="button" className={styles.registerIcon} aria-label="Register endorsement" title="Register endorsement" onClick={onRegister}><Plus size={17} /></button>}
            <button type="button" className={styles.historyIcon} aria-label="View History" title="View History" onClick={() => { setHistoryPartner(''); setQuery(''); setSku(''); setHistoryFrom(from); setHistoryTo(to); history.current.showModal() }}><History size={17} /></button>
          </div>
          <div className={sales.chartDates}>
            <PeriodDateField label="From" period={period} value={fromKey} today={today} onChange={value => setRange(current => ({ ...current, fromKey: value }))} />
            <span className={sales.dateSeparator} aria-hidden="true">–</span>
            <PeriodDateField label="To" period={period} value={toKey} today={today} onChange={value => setRange(current => ({ ...current, toKey: value }))} />
          </div>
        </div>
      </div>
      {view === 'products' && catalogError && <p role="alert">Category filter unavailable: {catalogError}</p>}
      {from > to ? <p role="alert">From must not be later than To.</p> : view === 'deliverables' ? <div className={styles.depthChart} aria-label={`Content deliverable ${deliverableLabels[deliverableMetric]}`}>
        <div className={styles.chartAxis}><span>Content Deliverable</span><div className={styles.valueHeader}><select className={styles.valueSelect} aria-label="Content deliverable metric" value={deliverableMetric} onChange={event => setDeliverableMetric(event.target.value)} title="Frequency counts registered content quantity. Fee is allocated by deliverable quantity within each registration.">{Object.entries(deliverableLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><span>/ %</span></div></div>
        {deliverables.length ? deliverables.map(item => <div className={deliverableMetric === 'frequency' ? styles.depthRow : styles.partnerChartRow} key={item.code}>
          <div className={styles.barName}><strong title={item.name}>{item.code}</strong><small>{item.name}</small></div>
          <div className={styles.depthTrack} title={`${item.name}: ${deliverableMetric === 'frequency' ? `${item.frequency.toLocaleString('id-ID')} content units` : money(item.allocatedFee)}`}><div className={styles.depthBar} style={{ width: `${item[deliverableMetric] / deliverableMaximum * 100}%`, minWidth: item[deliverableMetric] > 0 ? '2px' : 0 }} /></div>
          <span className={styles.chartQuantity}><strong>{deliverableMetric === 'frequency' ? item.frequency.toLocaleString('id-ID') : money(item.allocatedFee)}</strong><small title="Share of displayed deliverables for the selected metric">{deliverableTotal ? (item[deliverableMetric] / deliverableTotal * 100).toFixed(1) : '0.0'}%</small></span>
        </div>) : <div className={styles.empty}><strong>No content deliverables match this period or search</strong><p>Choose another date range or search by content code or name.</p></div>}
      </div> : view === 'partners' ? <>
        <div className={styles.partnerMetrics}>
          <div><span>Partnerships</span><strong>{partners.reduce((sum, partner) => sum + partner.frequency, 0).toLocaleString('id-ID')}</strong></div>
          <div><span>Endorsement Fee</span><strong>{money(partners.reduce((sum, partner) => sum + partner.fee, 0))}</strong></div>
          <div><span>Product Value</span><strong>{money(partners.reduce((sum, partner) => sum + partner.productValue, 0))}</strong></div>
          <div><span>Total Value</span><strong>{money(partners.reduce((sum, partner) => sum + partner.totalValue, 0))}</strong></div>
        </div>
        {rankedPartners.length ? <div className={styles.partnerChart} aria-label={partnerMetric === 'frequency' ? 'KOL partnership frequency' : `KOL ${valueLabels[valueType]}`}>
          <div className={styles.chartAxis}><span>Username</span><div className={styles.valueHeader}><select className={styles.valueSelect} aria-label="KOL partner metric" value={partnerMetric === 'frequency' ? 'frequency' : valueType} onChange={event => {
            const metric = event.target.value
            setPartnerMetric(metric === 'frequency' ? 'frequency' : 'value')
            if (metric !== 'frequency') setValueType(metric)
          }}><option value="frequency">Frequency</option>{Object.entries(valueLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><span>/ %</span></div></div>
          {rankedPartners.map(partner => <div className={styles.partnerChartRow} key={partner.key}>
            <div className={styles.barName}><button type="button" className={styles.partnerLink} onClick={() => openPartnerHistory(partner)}>{partner.username}</button><small>{[...partner.names].filter(Boolean).join(' / ')}</small></div>
            <div className={styles.depthTrack} title={partnerMetric === 'frequency' ? `${partner.frequency} registrations` : `${valueLabels[valueType]}: ${money(partnerValue(partner))}`}><div className={styles.depthBar} style={{ width: `${partnerValue(partner) / partnerMaximum * 100}%` }} /></div>
            <span className={styles.chartQuantity}><strong>{partnerMetric === 'frequency' ? partner.frequency.toLocaleString('id-ID') : money(partnerValue(partner))}</strong><small title="Share of displayed partners">{partnerTotal ? (partnerValue(partner) / partnerTotal * 100).toFixed(1) : '0.0'}%</small></span>
          </div>)}
        </div> : <div className={styles.empty}>No KOL partners match this period or search.</div>}
      </> : products.length ? <div className={styles.depthChart} aria-label={`${productLabels[productMetric]} per product`}>
        <div className={styles.chartAxis}><span>Product</span><div className={styles.valueHeader}><select className={styles.valueSelect} aria-label="Featured product metric" value={productMetric} onChange={event => setProductMetric(event.target.value)} title="Fee allocated by product value within each registration. Total Value = Product Value + Allocated Endorsement Fee.">{Object.entries(productLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><span>/ %</span></div></div>
        {report.unallocatedFee > 0 && ['allocatedFee', 'totalValue'].includes(productMetric) && <p role="status">{money(report.unallocatedFee)} fee cannot be allocated because its registration has no product value.</p>}
        {products.map(product => <div key={product.sku} className={productMetric === 'qty' ? styles.depthRow : styles.partnerChartRow}>
          <div className={styles.barName}><strong>{product.name}</strong><small>{product.sku}</small></div>
          <div className={styles.depthTrack}><div className={styles.depthBar} style={{ width: (product[productMetric] / maximum * 100) + '%', minWidth: product[productMetric] > 0 ? '2px' : 0 }} /></div>
          <span className={styles.chartQuantity}><strong>{productMetric === 'qty' ? product.qty.toLocaleString('id-ID') : money(product[productMetric])}</strong><small title="Share of displayed products for the selected metric">{productTotal ? (product[productMetric] / productTotal * 100).toFixed(1) : '0.0'}%</small></span>
        </div>)}
      </div> : <div className={styles.empty}><strong>No products match this period or filters</strong><p>Choose another date range or category.</p></div>}
    </section>
    <dialog ref={history} className={styles.modal} aria-labelledby="endorsement-history-title">
      <header className={styles.detailHeader}><h3 id="endorsement-history-title">Endorsement History</h3><button type="button" onClick={() => history.current.close()}>Close</button></header>
      <div className={styles.body}>
        <div className={styles.historyFilters}>
          {historyPartner && <button type="button" onClick={() => setHistoryPartner('')}>Clear partner filter</button>}
          <PeriodDateField label="From" period="daily" value={historyFrom} today={today} onChange={setHistoryFrom} />
          <PeriodDateField label="To" period="daily" value={historyTo} today={today} onChange={setHistoryTo} />
          <label className={shared.filterField}><span>Search</span><input className={shared.input} value={query} onChange={event => setQuery(event.target.value)} placeholder="Recipient, account, product..." /></label>
          <label className={shared.filterField}><span>Product</span><select className={shared.select} value={sku} onChange={event => setSku(event.target.value)}><option value="">All products</option>{productOptions.map(product => <option key={product.sku} value={product.sku}>{product.name}</option>)}</select></label>
        </div>
        {historyFrom > historyTo ? <p role="alert">From must not be later than To.</p> : !historyRecords.length ? <div className={styles.empty}>No endorsements match these filters.</div> : <div className={shared.inventoryTableWrap}><table className={shared.inventoryTable}><thead><tr><th>Date</th><th>Recipient / Account</th><th>Qty</th><th>Fee</th><th>Waybill</th><th>Payment</th><th>Detail</th></tr></thead><tbody>{historyRecords.map(row => <tr key={row.id}><td>{endorsementDate(row.created_at)}</td><td><strong>{row.recipient_name}</strong><small>{row.username}</small></td><td>{(row.items || []).reduce((sum, item) => sum + Number(item.qty), 0)}</td><td>{money(row.endorsement_fee)}</td><td>{row.waybill?.resi_manual}</td><td><PaymentEntries record={row} /></td><td><button type="button" onClick={() => { setDetail(row); dialog.current.showModal() }}>View</button></td></tr>)}</tbody></table></div>}
      </div>
    </dialog>
    <dialog ref={dialog} className={styles.modal} aria-labelledby="endorsement-detail-title">
      <header className={styles.detailHeader}><div><p className={shared.eyebrow}>Arkline / Endorsement</p><h3 id="endorsement-detail-title">Endorsement Detail</h3></div><button type="button" onClick={() => dialog.current.close()}>Close</button></header>
      {detail && <div className={styles.body}><PaymentSummary record={detail} /><dl className={styles.detailGrid}><div><dt>Recipient</dt><dd>{detail.recipient_name}</dd></div><div><dt>Account / Username</dt><dd>{detail.username}</dd></div><div><dt>Phone</dt><dd>{detail.phone}</dd></div><div><dt>Registered</dt><dd>{endorsementDate(detail.created_at)}</dd></div><div><dt>Address</dt><dd>{detail.address}</dd></div><div><dt>SoW / Deliverables</dt><dd>{detail.deliverable_entries?.length ? <ul className={styles.deliverableDetailList}>{detail.deliverable_entries.map(entry => <li key={entry.type?.code} title={entry.type?.name}><strong>{entry.type?.code}</strong><span>{entry.qty}</span></li>)}</ul> : 'No deliverables recorded'}</dd></div><div><dt>Waybill</dt><dd>{detail.waybill?.resi_manual}</dd></div><div><dt>Payment Requests</dt><dd><PaymentEntries record={detail} /></dd></div><div><dt>Notes</dt><dd>{detail.notes || '-'}</dd></div></dl>
        <h4 className={styles.detailProductsTitle}>Endorsed Products</h4><div className={shared.inventoryTableWrap}><table className={shared.inventoryTable}><thead><tr><th>Product</th><th>Size</th><th>Qty</th><th>Value / Unit</th></tr></thead><tbody>{detail.items?.map(item => <tr key={item.id}><td><strong>{item.product_name}</strong><small>{item.sku}</small></td><td>{item.size}</td><td>{item.qty}</td><td>{money(item.unit_value)}</td></tr>)}</tbody></table></div>
      </div>}
    </dialog>
  </>
}
