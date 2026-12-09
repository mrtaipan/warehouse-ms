import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/server'
import ReturReportClient from './retur-report-client'
import ArklineReturReportClient from './arkline-retur-report-client'
import DeliveryReturReportClient from './delivery-retur-report-client'
import reportStyles from './retur-report.module.css'
import { loadAccessContext } from '@/utils/access-control'
import { hasPermission } from '@/utils/permissions'
import { isArklineDeliveryProduct, normalizeDeliverySku } from '@/utils/delivery-return-routing.mjs'

function ReturModeTabs({ activeMode }) {
  return (
    <nav className={reportStyles.modeTabs} aria-label="Return report type">
      <Link
        href="/dashboard/qc/retur-report?mode=regular"
        className={`${reportStyles.modeTab} ${activeMode === 'regular' ? reportStyles.modeTabActive : ''}`}
      >
        Reguler
      </Link>
      <Link
        href="/dashboard/qc/retur-report?mode=arkline"
        className={`${reportStyles.modeTab} ${activeMode === 'arkline' ? reportStyles.modeTabActive : ''}`}
      >
        Arkline
      </Link>
      <Link
        href="/dashboard/qc/retur-report?mode=delivery"
        className={`${reportStyles.modeTab} ${activeMode === 'delivery' ? reportStyles.modeTabActive : ''}`}
      >
        Delivery
      </Link>
    </nav>
  )
}

function ReturnReportShell({ activeMode, children }) {
  return (
    <section className={reportStyles.returnReportShell}>
      <div className={reportStyles.returnReportHeader}>
        <div className={reportStyles.returnReportTitleWrap}>
          <div>
            <p className={reportStyles.returnReportEyebrow}>Quality Control</p>
            <h1 className={reportStyles.returnReportTitle}>Return Report</h1>
          </div>
          <ReturModeTabs activeMode={activeMode} />
        </div>
      </div>
      <div className={reportStyles.returnReportBody}>{children}</div>
    </section>
  )
}

async function loadAllRegularReturnRows(supabase) {
  const pageSize = 500
  const rows = []

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('warehouse_returns').select(`
      *,
      inbound:inbound_id (
        id,
        grn_number,
        inbound_date,
        payment_on_site,
        suppliers:dir_suppliers!supplier_id (
          supplier_name
        )
      ),
      brands:dir_brands!brand_id (
        brand_name
      ),
      categories:dir_categories!category_id (
        category_name,
        full_name
      )
    `).order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) return { data: null, error }
    rows.push(...(data || []))
    if ((data || []).length < pageSize) return { data: rows, error: null }
  }
}

async function loadAllArklineBalanceRows(supabase, table, sortBy = 'id') {
  const pageSize = 500
  const rows = []

  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from(table).select('*')
    if (sortBy !== 'id') query = query.order(sortBy, { ascending: false })
    const { data, error } = await query.order('id', { ascending: sortBy === 'id' }).range(offset, offset + pageSize - 1)

    if (error) return { data: null, error }
    rows.push(...(data || []))
    if ((data || []).length < pageSize) return { data: rows, error: null }
  }
}

async function loadArklineReturnData(supabase) {
  const [
    detailResult,
    qcResult,
    reasonResult,
    batchResult,
    lineResult,
    receiptResult,
    correctionResult,
    storageBatchResult,
    storageLineResult,
    poResult,
    directoryProductResult,
    poSizeResult,
  ] = await Promise.all([
    loadAllArklineBalanceRows(supabase, 'arkline_qc_reject_details', 'created_at'),
    supabase
      .from('arkline_qc')
      .select('id, qc_cycle_id, qc_round_number, qc_type, source_return_batch_id, source_receipt_group_id, po_id, arkline_po_item_id, sku_induk, model_name'),
    supabase.from('arkline_qc_reject_reasons').select('id, reason_name, is_repairable'),
    supabase.from('arkline_qc_return_batches').select('*').order('created_at', { ascending: false }),
    loadAllArklineBalanceRows(supabase, 'arkline_qc_return_batch_lines'),
    supabase
      .from('arkline_po_item_receipts')
      .select('id, source_return_batch_id, source_return_batch_line_id, receipt_group_id, size, received_qty, receive_date, notes')
      .eq('receipt_type', 'REWORK_RETURN'),
    supabase
      .from('arkline_qc_return_size_corrections')
      .select('id, return_batch_id, from_return_batch_line_id, from_size, to_size, qty, notes, created_by, created_at, updated_at')
      .order('created_at', { ascending: false }),
    supabase.from('arkline_qc_rejection_storage_batches').select('*').order('created_at', { ascending: false }),
    loadAllArklineBalanceRows(supabase, 'arkline_qc_rejection_storage_lines'),
    supabase.from('arkline_pos').select('po_id, supplier_name'),
    supabase.from('arkline_dir_products').select('sku_induk, kategori_produk, nama_produk, is_active').order('nama_produk', { ascending: true }),
    supabase.from('arkline_po_item_sizes').select('arkline_po_item_id, size, qty'),
  ])

  const firstError = [
    detailResult,
    qcResult,
    reasonResult,
    batchResult,
    lineResult,
    receiptResult,
    correctionResult,
    storageBatchResult,
    storageLineResult,
    poResult,
    directoryProductResult,
    poSizeResult,
  ].find(
    (result) => result.error
  )?.error
  if (firstError) {
    throw new Error(firstError.message)
  }

  const qcById = new Map((qcResult.data || []).map((row) => [String(row.id), row]))
  const reasonById = new Map((reasonResult.data || []).map((row) => [String(row.id), row]))
  const supplierByPo = new Map((poResult.data || []).map((row) => [String(row.po_id), row.supplier_name || '']))
  const returnedByDetail = new Map()
  ;(lineResult.data || []).forEach((line) => {
    const key = String(line.reject_detail_id)
    returnedByDetail.set(key, Number(returnedByDetail.get(key) || 0) + Number(line.qty || 0))
  })
  const storedByDetail = new Map()
  ;(storageLineResult.data || []).forEach((line) => {
    const key = String(line.reject_detail_id)
    storedByDetail.set(key, Number(storedByDetail.get(key) || 0) + Number(line.qty || 0))
  })

  const eligibleRows = (detailResult.data || [])
    .map((detail) => {
      const availableQty = Math.max(
        0,
        Number(detail.qty || 0) -
          Number(returnedByDetail.get(String(detail.id)) || 0) -
          Number(storedByDetail.get(String(detail.id)) || 0)
      )
      const qc = qcById.get(String(detail.arkline_qc_id)) || {}
      const reason = reasonById.get(String(detail.reject_reason_id)) || {}
      const poId = detail.po_id || qc.po_id || ''
      return {
        id: detail.id,
        qcId: detail.arkline_qc_id,
        qcCycleId: qc.qc_cycle_id || detail.arkline_qc_id,
        qcRoundNumber: Number(qc.qc_round_number || 1),
        qcType: qc.qc_type || 'INITIAL',
        sourceReturnBatchId: qc.source_return_batch_id || null,
        sourceReceiptGroupId: qc.source_receipt_group_id || null,
        poId,
        poItemId: detail.arkline_po_item_id || qc.arkline_po_item_id || '',
        skuInduk: detail.sku_induk || qc.sku_induk || '',
        modelName: detail.model_name || qc.model_name || 'Arkline Product',
        grade: detail.grade,
        size: detail.size,
        reasonId: detail.reject_reason_id,
        reasonName: reason.reason_name || 'Reject reason',
        isRepairable: reason.is_repairable === true,
        availableQty,
        supplierName: supplierByPo.get(String(poId)) || '',
      }
    })
    .filter((row) => row.availableQty > 0 && ((row.poId && row.poItemId) || (row.skuInduk && row.qcCycleId)))

  const receiptsByLine = new Map()
  const receiptsByLineSize = new Map()
  const receiptSizesByLine = new Map()
  ;(receiptResult.data || []).forEach((receipt) => {
    const lineKey = String(receipt.source_return_batch_line_id || '')
    const size = String(receipt.size || 'No size').trim().toUpperCase()
    const sizeKey = `${lineKey}|||${size}`
    receiptsByLine.set(lineKey, Number(receiptsByLine.get(lineKey) || 0) + Number(receipt.received_qty || 0))
    receiptsByLineSize.set(sizeKey, Number(receiptsByLineSize.get(sizeKey) || 0) + Number(receipt.received_qty || 0))
    receiptSizesByLine.set(lineKey, Array.from(new Set([...(receiptSizesByLine.get(lineKey) || []), size])))
  })
  const correctionsByLine = new Map()
  ;(correctionResult.data || []).forEach((correction) => {
    const key = String(correction.from_return_batch_line_id || '')
    const normalized = {
      id: correction.id,
      returnBatchId: correction.return_batch_id,
      fromLineId: correction.from_return_batch_line_id,
      fromSize: correction.from_size,
      toSize: correction.to_size,
      qty: Number(correction.qty || 0),
      notes: correction.notes || '',
      createdBy: correction.created_by || '',
      createdAt: correction.created_at,
      updatedAt: correction.updated_at,
    }
    correctionsByLine.set(key, [...(correctionsByLine.get(key) || []), normalized])
  })
  const sizeOptionsByPoItem = new Map()
  ;(poSizeResult.data || []).forEach((sizeRow) => {
    const poItemKey = String(sizeRow.arkline_po_item_id || '')
    const size = String(sizeRow.size || '').trim().toUpperCase()
    if (!poItemKey || !size) return
    sizeOptionsByPoItem.set(poItemKey, Array.from(new Set([...(sizeOptionsByPoItem.get(poItemKey) || []), size])))
  })

  const registrationProducts = (directoryProductResult.data || [])
    .map((product) => ({
      id: String(product.sku_induk || '').trim(),
      skuInduk: String(product.sku_induk || '').trim(),
      productName: String(product.nama_produk || 'Arkline Product').trim(),
      categoryName: product.kategori_produk || '',
      isActive: product.is_active !== false,
      poId: '',
      supplierName: '',
    }))
    .filter((product) => product.skuInduk)
    .sort((a, b) => a.productName.localeCompare(b.productName, undefined, { numeric: true }))

  const rejectReasons = (reasonResult.data || [])
    .filter((reason) => reason.is_active !== false)
    .map((reason) => ({
      id: reason.id,
      name: reason.reason_name || 'Reject reason',
      isRepairable: reason.is_repairable === true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const linesByBatch = new Map()
  ;(lineResult.data || []).forEach((line) => {
    const reason = reasonById.get(String(line.reject_reason_id)) || {}
    const lineId = String(line.id)
    const size = String(line.size || 'No size').trim().toUpperCase()
    const normalized = {
      id: line.id,
      reasonId: line.reject_reason_id,
      reasonName: reason.reason_name || 'Not recorded',
      grade: line.grade,
      size,
      qty: Number(line.qty || 0),
      receivedQty: Number(receiptsByLine.get(lineId) || 0),
      receivedQtyBySize: Object.fromEntries((receiptSizesByLine.get(lineId) || [size]).map((receiptSize) => [
        receiptSize,
        Number(receiptsByLineSize.get(`${lineId}|||${receiptSize}`) || 0),
      ])),
      corrections: correctionsByLine.get(lineId) || [],
    }
    const key = String(line.return_batch_id)
    linesByBatch.set(key, [...(linesByBatch.get(key) || []), normalized])
  })

  const correctionSizeOptionsByBatch = new Map()
  ;(correctionResult.data || []).forEach((correction) => {
    const batchKey = String(correction.return_batch_id || '')
    const fromSize = String(correction.from_size || '').trim().toUpperCase()
    const toSize = String(correction.to_size || '').trim().toUpperCase()
    correctionSizeOptionsByBatch.set(batchKey, Array.from(new Set([
      ...(correctionSizeOptionsByBatch.get(batchKey) || []),
      fromSize,
      toSize,
    ].filter(Boolean))))
  })

  const receiptGroupsByBatch = new Map()
  const receiptRowsByGroup = new Map()
  ;(receiptResult.data || []).forEach((receipt) => {
    const batchId = String(receipt.source_return_batch_id || '')
    const groupId = String(receipt.receipt_group_id || '')
    if (!batchId || !groupId) return
    const group = receiptRowsByGroup.get(groupId) || {
      id: groupId,
      batchId,
      receiveDate: receipt.receive_date,
      totalQty: 0,
      notes: receipt.notes || '',
      rows: [],
    }
    const correction = (correctionResult.data || []).find((item) => String(item.return_batch_id) === batchId && String(item.from_size || '').trim().toUpperCase() === String(receipt.size || '').trim().toUpperCase())
    group.totalQty += Number(receipt.received_qty || 0)
    group.rows.push({
      id: receipt.source_return_batch_line_id || receipt.id,
      fromSize: correction?.from_size || receipt.size || 'No size',
      toSize: receipt.size || 'No size',
      isCorrection: Boolean(correction && String(correction.from_size || '').trim().toUpperCase() !== String(receipt.size || '').trim().toUpperCase()),
      receivedQty: Number(receipt.received_qty || 0),
      correctionNotes: correction?.notes || '',
    })
    receiptRowsByGroup.set(groupId, group)
  })
  receiptRowsByGroup.forEach((group) => {
    receiptGroupsByBatch.set(group.batchId, [...(receiptGroupsByBatch.get(group.batchId) || []), group])
  })

  const batches = (batchResult.data || []).map((batch) => ({
    id: batch.id,
    returnNumber: batch.return_number,
    poId: batch.po_id || 'No PO',
    poItemId: batch.arkline_po_item_id,
    skuInduk: batch.sku_induk,
    modelName: batch.model_name_snapshot,
    supplierName: batch.supplier_name_snapshot,
    roundNumber: Number(batch.round_number || 1),
    returnDate: batch.return_date,
    sentQty: Number(batch.sent_qty || 0),
    returnedQty: Number(batch.returned_qty || 0),
    shortQty: Number(batch.short_qty || 0),
    status: batch.status,
    lines: linesByBatch.get(String(batch.id)) || [],
    receiptGroups: (receiptGroupsByBatch.get(String(batch.id)) || []).sort((a, b) => String(a.receiveDate).localeCompare(String(b.receiveDate))),
    sizeOptions: Array.from(new Set([
      ...(sizeOptionsByPoItem.get(String(batch.arkline_po_item_id)) || []),
      ...((linesByBatch.get(String(batch.id)) || []).map((line) => line.size).filter(Boolean)),
      ...(correctionSizeOptionsByBatch.get(String(batch.id)) || []),
    ])).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })),
  }))

  const storageLinesByBatch = new Map()
  ;(storageLineResult.data || []).forEach((line) => {
    const reason = reasonById.get(String(line.reject_reason_id)) || {}
    const normalized = {
      id: line.id,
      reasonId: line.reject_reason_id,
      reasonName: reason.reason_name || line.reason_snapshot || 'Reject reason',
      grade: line.grade,
      size: String(line.size || 'No size').trim().toUpperCase(),
      qty: Number(line.qty || 0),
      sourceType: line.delivery_return_item_id ? 'DELIVERY_REJECT' : line.reject_detail_id ? 'QC_REJECT' : 'PACKING_REJECT',
    }
    const key = String(line.storage_batch_id)
    storageLinesByBatch.set(key, [...(storageLinesByBatch.get(key) || []), normalized])
  })

  const storages = (storageBatchResult.data || []).map((batch) => ({
    id: batch.id,
    storageNumber: batch.storage_number,
    poId: batch.po_id,
    poItemId: batch.arkline_po_item_id,
    skuInduk: batch.sku_induk,
    modelName: batch.model_name_snapshot,
    supplierName: batch.supplier_name_snapshot,
    roundNumber: Number(batch.round_number || 1),
    storageDate: batch.storage_date,
    updatedAt: batch.updated_at,
    storedQty: Number(batch.stored_qty || 0),
    status: batch.status,
    sourceType: batch.source_type || 'QC_REJECT',
    inventorySource: batch.inventory_source || null,
    stockAppliedAt: batch.stock_applied_at || null,
    sourceLocationLabel: batch.source_location_label || null,
    notes: batch.notes || '',
    createdBy: batch.created_by || '',
    lines: storageLinesByBatch.get(String(batch.id)) || [],
  }))

  return { eligibleRows, batches, storages, registrationProducts, rejectReasons }
}

export default async function QcReturReportPage({ searchParams }) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { permissions, isAdmin } = await loadAccessContext(supabase, user, 'role')
  const canAdd = hasPermission(permissions, 'qc.retur_report.add', isAdmin)
  const canEdit = hasPermission(permissions, 'qc.retur_report.edit', isAdmin)

  const params = await searchParams
  const activeMode = ['arkline', 'delivery'].includes(params?.mode) ? params.mode : 'regular'

  if (activeMode === 'arkline') {
    let arklineData = null
    let arklineError = null
    try {
      arklineData = await loadArklineReturnData(supabase)
    } catch (loadError) {
      arklineError = loadError
    }

    return (
      <div className={reportStyles.page}>
        <ReturnReportShell activeMode={activeMode}>
          {arklineError ? (
            <div className={reportStyles.card}>
              <p className={reportStyles.error}>Arkline return data could not be loaded: {arklineError.message}</p>
              <p className={reportStyles.notice}>Run `supabase/arkline_qc_return_rework.sql`, `supabase/arkline_qc_rejection_storage.sql`, and `supabase/arkline_rejection_storage_item_registration.sql` in Supabase before using this flow.</p>
            </div>
          ) : (
            <ArklineReturReportClient
              eligibleRows={arklineData?.eligibleRows || []}
              batches={arklineData?.batches || []}
              storages={arklineData?.storages || []}
              registrationProducts={arklineData?.registrationProducts || []}
              rejectReasons={arklineData?.rejectReasons || []}
              userEmail={user.email || ''}
              canAdd={canAdd}
              canEdit={canEdit}
              isAdmin={isAdmin}
            />
          )}
        </ReturnReportShell>
      </div>
    )
  }

  if (activeMode === 'delivery') {
    const [deliveryRejectResult, rejectKoliResult, arklineKoliResult, directoryResult, reasonResult] = await Promise.all([
      supabase.from('delivery_return_items')
        .select('id, case_id, group_code, sku, product_name, size, qty, reason, created_at, return_case:delivery_error_retur_cases!case_id(kode_kejadian)')
        .eq('outcome', 'REJECT')
        .eq('route_status', 'PENDING_ARRANGEMENT')
        .order('created_at', { ascending: true })
        .limit(500),
      supabase.from('warehouse_reject_storage')
        .select('koli_number, status')
        .order('created_at', { ascending: false })
        .limit(5000),
      supabase.from('arkline_qc_rejection_storage_batches')
        .select('storage_number')
        .eq('status', 'STORED')
        .order('created_at', { ascending: false })
        .limit(5000),
      supabase.from('arkline_dir_products').select('sku_induk').limit(5000),
      supabase.from('arkline_qc_reject_reasons')
        .select('id, reason_name')
        .eq('is_active', true)
        .order('reason_name', { ascending: true }),
    ])
    const deliveryError = deliveryRejectResult.error || rejectKoliResult.error || arklineKoliResult.error || directoryResult.error || reasonResult.error
    const directorySkus = new Set((directoryResult.data || []).map((row) => normalizeDeliverySku(row.sku_induk)).filter(Boolean))
    const deliveryRows = (deliveryRejectResult.data || []).map((row) => ({
      ...row,
      isArklineProduct: isArklineDeliveryProduct(row, directorySkus),
    }))
    const koliStatusByNumber = new Map()
    ;(rejectKoliResult.data || []).forEach((row) => {
      const number = String(row.koli_number || '').trim()
      if (!number) return
      const statuses = koliStatusByNumber.get(number) || new Set()
      statuses.add(String(row.status || '').trim().toUpperCase())
      koliStatusByNumber.set(number, statuses)
    })
    const draftRejectKoliNumbers = Array.from(koliStatusByNumber.entries())
      .filter(([number, statuses]) => /^R-\d+$/.test(number) && statuses.size === 1 && statuses.has('DRAFT'))
      .map(([number]) => number)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const arklineStorageNumbers = Array.from(new Set((arklineKoliResult.data || [])
      .map((row) => String(row.storage_number || '').trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

    return (
      <div className={reportStyles.page}>
        <ReturnReportShell activeMode={activeMode}>
          {deliveryError ? (
            <section className={reportStyles.regularArrangementPanel}>
              <p className={reportStyles.error}>Delivery return data could not be loaded: {deliveryError.message}</p>
            </section>
          ) : (
            <DeliveryReturReportClient rows={deliveryRows} draftRejectKoliNumbers={draftRejectKoliNumbers} arklineStorageNumbers={arklineStorageNumbers} rejectReasons={reasonResult.data || []} canAdd={canAdd} canEdit={canEdit} />
          )}
        </ReturnReportShell>
      </div>
    )
  }

  const { data: rows, error } = await loadAllRegularReturnRows(supabase)

  return (
    <div className={reportStyles.page}>
      <ReturnReportShell activeMode={activeMode}>
        {error ? (
          <section className={reportStyles.regularArrangementPanel}>
            <p className={reportStyles.error}>Error: {error.message}</p>
          </section>
        ) : (
          <ReturReportClient
            rows={rows || []}
            canAdd={canAdd}
            canEdit={canEdit}
          />
        )}
      </ReturnReportShell>
    </div>
  )
}
