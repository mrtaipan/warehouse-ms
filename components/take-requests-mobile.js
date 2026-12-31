'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/browser'
import { useRealtimeRefresh } from '@/utils/supabase/use-realtime-refresh'
import { fetchStorageMatches, mapWithConcurrency } from '@/utils/restock-storage-search.mjs'
import { selectStockRowsForSize } from '@/app/dashboard/storage/stock-sizes'
import { buildLoanRejectOptions, buildOpenLoanTasks, normalizeLoanSku, prioritizeLoanSources } from '@/utils/loan-take-requests.mjs'
import { availableLoanStorageRows } from '@/utils/loan-source-availability.mjs'

const supabase = createClient()
const TAKE_REQUESTS_TABLE = 'restock_request'
const STORAGE_MATCH_COLUMNS = 'id,rack_location_id,sku_id,source_pl_packing_item_id,source_variant_code,item_name,size,qty'
const DEFAULT_SOURCE_TYPE = 'MOB'
const REQUEST_FILTER_OPTIONS = [
  { value: 'MOB', label: 'MOB' },
  { value: 'OI', label: 'OI' },
  { value: 'ARKLINE', label: 'ARKLINE' },
]

async function fetchOpenRequests() {
  let result = await supabase
    .from(TAKE_REQUESTS_TABLE)
    .select('id, requester_name, item_name, size, qty, take_from, storage_id, search_term, source_type, note, created_at, destination_area, return_case_id, birthday_gift_request_id')
    .eq('request_status', 'open')
    .order('created_at', { ascending: false })

  if (result.error && ['42703', 'PGRST204'].includes(result.error.code) && /birthday_gift_request_id/i.test(result.error.message)) {
    result = await supabase.from(TAKE_REQUESTS_TABLE)
      .select('id, requester_name, item_name, size, qty, take_from, storage_id, search_term, source_type, note, created_at, destination_area, return_case_id')
      .eq('request_status', 'open')
      .order('created_at', { ascending: false })
  }

  if (result.error) throw result.error
  return result.data || []
}

async function fetchOpenLoanTasks(currentUserId, isAdmin) {
  const { data: canManage, error: accessError } = await supabase.rpc('warehouse_loan_can_manage')
  if (accessError) throw accessError
  if (!canManage) return []

  const loans = []
  for (let offset = 0; ; offset += 50) {
    const { data, error } = await supabase.from('warehouse_loans')
      .select('id,loan_number,purpose,request_note,requester_id,requester_email,group_code,status,created_at,loan_items:warehouse_loan_items!warehouse_loan_items_loan_id_fkey(id,event_type,request_item_id,sku_id,item_name,size,qty,created_at)')
      .in('status', ['REQUESTED', 'IN_LOAN', 'RETURN_PENDING'])
      .order('created_at', { ascending: false })
      .range(offset, offset + 49)
    if (error) throw error
    loans.push(...(data || []))
    if (!data || data.length < 50) break
  }
  const emails = [...new Set(loans.map((loan) => String(loan.requester_email || '').trim().toLowerCase()).filter(Boolean))]
  const namesByEmail = new Map()
  for (let offset = 0; offset < emails.length; offset += 100) {
    const { data, error } = await supabase.from('dir_user_profiles')
      .select('email,display_name').in('email', emails.slice(offset, offset + 100))
    if (error) break
    for (const profile of data || []) namesByEmail.set(String(profile.email).toLowerCase(), profile.display_name)
  }
  return buildOpenLoanTasks(loans.map((loan) => ({
    ...loan,
    requester_name: namesByEmail.get(String(loan.requester_email || '').toLowerCase()) || String(loan.requester_email || '').split('@')[0] || loan.loan_number,
  }))).filter((task) => isAdmin || task.requesterId !== currentUserId)
}

function normalizeText(value) {
  return String(value || '').trim().toUpperCase()
}

function normalizeRequestSource(value) {
  const normalizedValue = normalizeText(value)
  if (normalizedValue === 'ARKLINE' || normalizedValue === 'OI') return normalizedValue
  return DEFAULT_SOURCE_TYPE
}

function requestedQtyForDisplay(row) {
  return Number(row?.qty || 0)
}

function getRequestForLabel(row) {
  if (row?.requestKind === 'ENDORSEMENT') return row.requester_name || '-'
  if (row?.destination_area !== 'RETUR_KEEPING') return row?.requester_name || '-'
  const picFirstName = String(row?.requester_name || '').trim().split(/\s+/)[0]
  return `Temp. Retur Keeping${picFirstName ? ` (PIC: ${picFirstName})` : ''}`
}

function getRequestSourceCounts(rows = []) {
  return rows.reduce(
    (counts, row) => {
      const sourceType = normalizeRequestSource(row.source_type)
      counts.all += 1
      counts[sourceType] = Number(counts[sourceType] || 0) + 1
      return counts
    },
    { all: 0, MOB: 0, OI: 0, ARKLINE: 0 }
  )
}

function getLocationLabel(location) {
  if (!location) {
    return 'Location is not found'
  }

  return [
    location.location_type,
    location.location_id,
    location.location_code,
    location.sub_location,
  ]
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .join(' / ') || 'Location is not found'
}

function buildLocationSummary(options = []) {
  const uniqueLocations = Array.from(
    new Set(
      options
        .map((option) => String(option?.label || '').trim())
        .filter((label) => label && label !== 'Location is not found')
    )
  )

  if (uniqueLocations.length === 0) {
    return null
  }

  return `${uniqueLocations.length} Registered Location${uniqueLocations.length === 1 ? '' : 's'} - ${uniqueLocations.join(', ')}`
}

function formatTakeFromLabel(value) {
  const label = String(value || '').trim()

  if (!label) {
    return 'Location is not found'
  }

  const registeredLocationMatch = label.match(/^(\d+)\s+lokasi\s+(tercatat|terdata)(.*)$/i)

  if (registeredLocationMatch) {
    const count = Number(registeredLocationMatch[1] || 0)
    const suffix = registeredLocationMatch[3] || ''

    return `${count} Registered Location${count === 1 ? '' : 's'}${suffix}`
  }

  if (/^lokasi\s+(belum|tidak)\s+terdata$/i.test(label) || /^location\s+(is\s+)?(not\s+recorded|not\s+found)$/i.test(label)) {
    return 'Location is not found'
  }

  return label
}

function normalizeSizeValue(value) {
  return normalizeText(value).replace(/\s+/g, '')
}

async function fetchSourceOptions(row) {
  if (row.requestKind === 'ENDORSEMENT') {
    const { data, error } = await supabase.rpc('list_arkline_endorsement_pick_sources', { p_task_id: row.id })
    if (error) throw error
    return (data || []).map(source => ({ storageId: source.storage_id, label: source.label, qty: Number(source.qty) }))
  }
  const searchTerm = row.search_term || row.item_name
  const data = await fetchStorageMatches(supabase, searchTerm, normalizeRequestSource(row.source_type), STORAGE_MATCH_COLUMNS)

  const matchedRows = selectStockRowsForSize(data || [], row.size)

  const rawOptions = matchedRows
    .filter((entry) => Number(entry.qty || 0) > 0)
    .map((entry) => ({
      storageId: entry.id,
      label: getLocationLabel(entry.rack_location),
      qty: Number(entry.qty || 0),
      skuId: entry.sku_id || null,
      sourcePlPackingItemId: entry.source_pl_packing_item_id || null,
      sourceVariantCode: entry.source_variant_code || entry.sku_id || null,
      itemName: entry.item_name || row.item_name || null,
      size: entry.size || row.size || null,
    }))

  const wmsOptions = Array.from(new Map(rawOptions.map((item) => [String(item.storageId), item])).values())
  if (row.destination_area === 'SHELVING_REFILL') return wmsOptions
  if (row.birthday_gift_request_id || normalizeRequestSource(row.source_type) !== 'ARKLINE' || wmsOptions.length > 0) return wmsOptions

  const { data: rejectRows, error: rejectError } = await supabase.rpc('list_arkline_restock_reject_sources', { p_request_id: row.id })
  if (rejectError) throw rejectError
  return (rejectRows || []).map((entry) => {
    const sourceIds = Array.isArray(entry.source_ids) ? entry.source_ids.map(String) : []
    const koli = String(entry.koli_number || '').trim()
    return {
      value: `REJECT_KOLI:${sourceIds[0] || koli}`,
      sourceType: 'REJECT_KOLI',
      sourceIds,
      label: `Reject Storage / ${/^koli\b/i.test(koli) ? koli : `Koli ${koli}`}`,
      qty: Number(entry.available_qty || 0),
    }
  }).filter((entry) => entry.sourceIds.length && entry.qty > 0)
}

async function fetchLoanSourceOptions(row) {
  const sku = normalizeLoanSku(row.search_term)
  if (!sku) return []
  const group = normalizeRequestSource(row.source_type)
  const stockRows = await fetchStorageMatches(supabase, `${row.search_term} ${row.item_name}`, group, STORAGE_MATCH_COLUMNS, { includeArklineShelving: true })
  const matchingStock = selectStockRowsForSize(stockRows, row.size)
    .filter((entry) => [entry.sku_id, entry.source_variant_code].some((value) => normalizeLoanSku(value) === sku))
  const stock = availableLoanStorageRows(matchingStock)
    .map((entry) => ({
      value: `STORAGE:${entry.id}`,
      sourceType: 'STORAGE',
      sourceId: Number(entry.id),
      locationType: entry.rack_location?.location_type,
      label: getLocationLabel(entry.rack_location),
      qty: entry.availableQty,
    }))

  const prefix = String(row.search_term || '').trim().split('-')[0]
  const queueRows = []
  if (prefix) {
    for (let offset = 0; ; offset += 200) {
      const { data, error } = await supabase.from('pl_packing_items')
        .select('id,inbound_id,source_variant_code,size_label,qty,koli_sequence')
        .eq('storage_status', 'queued')
        .eq('storing_type', group)
        .ilike('source_variant_code', `${prefix}%`)
        .order('id')
        .range(offset, offset + 199)
      if (error) throw error
      queueRows.push(...(data || []))
      if (!data || data.length < 200) break
    }
  }
  const matchingQueue = queueRows.filter((entry) => entry.inbound_id && normalizeLoanSku(entry.source_variant_code) === sku && selectStockRowsForSize([{ size: entry.size_label }], row.size).length > 0)
  const issuedByQueue = new Map()
  const queueIds = matchingQueue.map((entry) => entry.id)
  for (let offset = 0; offset < queueIds.length; offset += 100) {
    const { data, error } = await supabase.from('warehouse_loan_items')
      .select('source_pl_packing_item_id,qty')
      .eq('event_type', 'ISSUE')
      .in('source_pl_packing_item_id', queueIds.slice(offset, offset + 100))
    if (error) throw error
    for (const issue of data || []) issuedByQueue.set(String(issue.source_pl_packing_item_id), Number(issuedByQueue.get(String(issue.source_pl_packing_item_id)) || 0) + Number(issue.qty || 0))
  }
  const queue = matchingQueue.map((entry) => ({
    value: `PL_QUEUE:${entry.id}`,
    sourceType: 'PL_QUEUE',
    sourceId: Number(entry.id),
    locationType: 'STORAGE_QUEUE',
    label: `Storage Queue / ${entry.koli_sequence ? `Koli ${entry.koli_sequence}` : 'Koli -'}`,
    qty: Math.max(0, Number(entry.qty || 0) - Number(issuedByQueue.get(String(entry.id)) || 0)),
  })).filter((entry) => entry.qty > 0)
  const wmsOptions = prioritizeLoanSources([...stock, ...queue])
  if (wmsOptions.length > 0) return wmsOptions

  const { data: rejectRows, error: rejectError } = await supabase.rpc('list_warehouse_loan_reject_sources', { p_item_id: row.id })
  if (rejectError) throw rejectError
  return buildLoanRejectOptions(rejectRows || [])
}

async function refreshMissingRequestLocations(rows = []) {
  const staleRows = rows.filter((row) => row.destination_area !== 'RETUR_KEEPING' && String(row?.search_term || row?.item_name || '').trim())

  if (staleRows.length === 0) {
    return rows
  }

  const optionsByRequest = new Map()
  const refreshedRows = await mapWithConcurrency(staleRows, 4, async (row) => {
    try {
      const cacheKey = [normalizeRequestSource(row.source_type), normalizeText(row.search_term || row.item_name), normalizeSizeValue(row.size)].join('|')
      if (!optionsByRequest.has(cacheKey)) optionsByRequest.set(cacheKey, fetchSourceOptions(row))
      const options = await optionsByRequest.get(cacheKey)
      const takeFrom = buildLocationSummary(options) || 'Location is not found'
      if (takeFrom === String(row.take_from || '').trim()) return row

      const { error } = await supabase
        .from(TAKE_REQUESTS_TABLE)
        .update({ take_from: takeFrom })
        .eq('id', row.id)
      if (error) return { ...row, take_from: takeFrom }

      return { ...row, take_from: takeFrom }
    } catch {
      return row
    }
  })

  const refreshedById = new Map(refreshedRows.map((row) => [String(row.id), row]))
  return rows.map((row) => refreshedById.get(String(row.id)) || row)
}

async function getCurrentUserEmail() {
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return user?.email || null
}

export default function TakeRequestsMobile({ currentUserId, isAdmin, canManageReorder }) {
  const [requests, setRequests] = useState([])
  const [loanRecommendations, setLoanRecommendations] = useState({})
  const loanOptionsCache = useRef(new Map())
  const endorsementPickId = useRef(null)
  const loanIssueInFlight = useRef(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [completingId, setCompletingId] = useState('')
  const [selectedRequest, setSelectedRequest] = useState(null)
  const [actualQty, setActualQty] = useState('')
  const [sourceOptions, setSourceOptions] = useState([])
  const [selectedSourceValue, setSelectedSourceValue] = useState('unrecorded')
  const [manualLoanSource, setManualLoanSource] = useState('')
  const [rejectReleaseReason, setRejectReleaseReason] = useState('')
  const [rejectReleaseDestination, setRejectReleaseDestination] = useState('')
  const [loadingSourceOptions, setLoadingSourceOptions] = useState(false)
  const [sourceFilter, setSourceFilter] = useState('all')
  const [reorderSettingsOpen, setReorderSettingsOpen] = useState(false)
  const [reorderSettings, setReorderSettings] = useState([])
  const [reorderSearch, setReorderSearch] = useState('')
  const [reorderLoading, setReorderLoading] = useState(false)
  const [reorderSaving, setReorderSaving] = useState(false)
  const [reorderError, setReorderError] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const requestSourceCounts = useMemo(() => getRequestSourceCounts(requests), [requests])
  const visibleRequests = useMemo(() => {
    if (sourceFilter === 'all') return requests

    return requests.filter((row) => normalizeRequestSource(row.source_type) === sourceFilter)
  }, [requests, sourceFilter])

  useEffect(() => {
    const loans = visibleRequests.filter((row) => row.requestKind === 'LOAN').slice(0, 24)
    let disposed = false
    void mapWithConcurrency(loans, 3, async (row) => {
      try {
        const cached = loanOptionsCache.current.get(row.id)
        const options = cached && cached.expiresAt > Date.now() ? cached.options : await fetchLoanSourceOptions(row)
        if (!cached || cached.expiresAt <= Date.now()) loanOptionsCache.current.set(row.id, { options, expiresAt: Date.now() + 15_000 })
        return [row.id, { option: options[0] || null, error: '' }]
      } catch (loadError) {
        return [row.id, { option: null, error: loadError.message || 'Location lookup failed' }]
      }
    }).then((entries) => { if (!disposed) setLoanRecommendations(Object.fromEntries(entries)) })
    return () => { disposed = true }
  }, [visibleRequests])

  const refreshRequests = useCallback(async (showSpinner = false) => {
    if (showSpinner) {
      setRefreshing(true)
    }

    try {
      const rows = await fetchOpenRequests()
      let loanTasks = []
      let loanLoadError = ''
      try {
        loanTasks = await fetchOpenLoanTasks(currentUserId, isAdmin)
      } catch (loanError) {
        loanLoadError = `Product Loans could not load: ${loanError.message || 'Please refresh.'}`
      }
      const restockRows = await refreshMissingRequestLocations(rows)
      const { data: refillTasks, error: refillError } = await supabase.rpc('list_arkline_shelving_refill_tasks')
      if (refillError) throw refillError
      const mappedRefillTasks = (refillTasks || []).map((task) => ({
        ...task,
        requestKind: 'SHELVING_REFILL',
        requester_name: 'Shelving Refill',
        search_term: task.sku_id,
        source_type: 'ARKLINE',
        destination_area: 'SHELVING_REFILL',
        take_from: 'Choose an Arkline pallet source',
        qty: 0,
      }))
      const { data: endorsementTasks, error: endorsementError } = await supabase.rpc('list_arkline_endorsement_pick_tasks')
      const mappedEndorsements = (endorsementTasks || []).map(task => ({ ...task, requestKind: 'ENDORSEMENT', requester_name: task.recipient_name || task.username, search_term: task.sku_id, source_type: 'ARKLINE', destination_area: 'ENDORSEMENT', take_from: 'Choose Arkline shelving or pallet stock', note: task.username }))
      setRequests([...restockRows.map((row) => ({ ...row, requestKind: 'RESTOCK' })), ...loanTasks, ...mappedRefillTasks, ...mappedEndorsements]
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))))
      setError([loanLoadError, endorsementError ? `Endorsement picks could not load: ${endorsementError.message}` : ''].filter(Boolean).join(' '))
    } catch (loadError) {
      setError(loadError.message || 'Failed to load request list.')
    } finally {
      if (showSpinner) {
        setRefreshing(false)
      }
    }
  }, [currentUserId, isAdmin])

  const openReorderSettings = useCallback(async () => {
    setReorderSettingsOpen(true)
    setReorderLoading(true)
    setReorderError('')
    const { data, error: loadError } = await supabase
      .from('arkline_shelving_reorder_points')
      .select('id,sku_id,size,reorder_point,outbound_30d_qty,calculation_method')
      .order('sku_id')
      .order('size')
    if (loadError) setReorderError(loadError.message || 'Could not load Arkline shelving reorder points.')
    else setReorderSettings((data || []).map((row) => ({ ...row, draftPoint: String(row.reorder_point) })))
    setReorderLoading(false)
  }, [])

  const saveReorderSettings = useCallback(async () => {
    const changedRows = reorderSettings.filter((row) => Number(row.draftPoint) !== Number(row.reorder_point))
    if (changedRows.some((row) => !Number.isInteger(Number(row.draftPoint)) || Number(row.draftPoint) < 1)) {
      setReorderError('Reorder point must be a whole number greater than zero.')
      return
    }
    setReorderSaving(true)
    setReorderError('')
    try {
      const { error: updateError } = await supabase.rpc('save_arkline_shelving_reorder_points', {
        p_points: changedRows.map((row) => ({ id: row.id, reorder_point: Number(row.draftPoint) })),
      })
      if (updateError) throw updateError
      setReorderSettings((rows) => rows.map((row) => ({ ...row, reorder_point: Number(row.draftPoint) })))
      setSuccess(changedRows.length ? `${changedRows.length} reorder point(s) saved.` : 'No reorder point changes to save.')
      setReorderSettingsOpen(false)
    } catch (saveError) {
      setReorderError(saveError.message || 'Could not save reorder points.')
    } finally {
      setReorderSaving(false)
    }
  }, [reorderSettings])

  const filteredReorderSettings = useMemo(() => {
    const term = normalizeText(reorderSearch)
    return reorderSettings.filter((row) => !term || `${row.sku_id} ${row.size}`.includes(term))
  }, [reorderSearch, reorderSettings])

  useEffect(() => {
    async function initializePage() {
      setLoading(true)
      setError('')

      try {
        await refreshRequests(false)
        setLoading(false)
      } catch (loadError) {
        setError(
          loadError.message ||
            'Failed to load take requests. Make sure restock_request exists and can be selected.'
        )
        setLoading(false)
      }
    }

    initializePage()
  }, [refreshRequests])

  useRealtimeRefresh({
    supabase,
    topic: 'warehouse:restock',
    onRefresh: () => refreshRequests(false),
    paused: Boolean(completingId || selectedRequest),
  })

  async function openCompleteModal(row) {
    endorsementPickId.current = crypto.randomUUID()
    setSelectedRequest(row)
    setActualQty(row.requestKind === 'SHELVING_REFILL' ? '' : String(row.qty || ''))
    setSourceOptions([])
    setSelectedSourceValue(row.birthday_gift_request_id || row.requestKind === 'LOAN' || row.destination_area === 'RETUR_KEEPING' || normalizeRequestSource(row.source_type) === 'ARKLINE' ? '' : 'unrecorded')
    setManualLoanSource('')
    setRejectReleaseReason('')
    setRejectReleaseDestination('')
    setLoadingSourceOptions(true)
    setError('')
    setSuccess('')

    try {
      if (row.requestKind === 'LOAN') {
        const options = await fetchLoanSourceOptions(row)
        loanOptionsCache.current.set(row.id, { options, expiresAt: Date.now() + 15_000 })
        setSourceOptions(options)
        setSelectedSourceValue(options[0]?.value || '')
        setActualQty(String(Math.min(Number(row.qty || 0), Number(options[0]?.qty || row.qty || 0))))
        return
      }
      if (row.destination_area === 'RETUR_KEEPING') {
        const { data, error: sourceError } = await supabase.rpc('priority_return_source_options', { p_request_id: row.id })
        if (sourceError) throw sourceError
        const options = Array.isArray(data) ? data.map((item) => ({
          sourceKind: item.source_kind,
          sourceId: Number(item.source_id),
          label: item.label,
          qty: Number(item.qty || 0),
        })) : []
        setSourceOptions(options)
        setSelectedSourceValue(options[0] ? `${options[0].sourceKind}:${options[0].sourceId}` : '')
        return
      }
      const options = await fetchSourceOptions(row)
      setSourceOptions(options)
      setSelectedSourceValue(options[0]?.value || (options[0]?.storageId ? String(options[0].storageId) : row.birthday_gift_request_id || normalizeRequestSource(row.source_type) === 'ARKLINE' ? '' : 'unrecorded'))
      const refreshedTakeFrom = buildLocationSummary(options)
      if (refreshedTakeFrom) {
        setSelectedRequest((currentRequest) =>
          currentRequest?.id === row.id
            ? { ...currentRequest, take_from: refreshedTakeFrom }
            : currentRequest
        )
      }
    } catch (loadError) {
      setError(`Failed to load source locations: ${loadError.message || 'Please try again.'}`)
    } finally {
      setLoadingSourceOptions(false)
    }
  }

  function closeCompleteModal() {
    setSelectedRequest(null)
    setActualQty('')
    setSourceOptions([])
    setSelectedSourceValue('unrecorded')
    setManualLoanSource('')
    setRejectReleaseReason('')
    setRejectReleaseDestination('')
    setLoadingSourceOptions(false)
    setError('')
  }

  async function handleComplete(event) {
    event.preventDefault()

    if (!selectedRequest) {
      return
    }

    setCompletingId(selectedRequest.id)
    setError('')
    setSuccess('')

    const requestedQty = Number(selectedRequest.qty || 0)
    const fulfilledQty = Number(actualQty || 0)
    const excessQty = Math.max(fulfilledQty - requestedQty, 0)

    if (fulfilledQty <= 0) {
      setError('Qty yang diambil harus lebih dari 0.')
      setCompletingId('')
      return
    }

    if (selectedRequest.birthday_gift_request_id) {
      try {
        if (fulfilledQty !== 1) throw new Error('Birthday Gift must be picked as exactly 1 item.')
        const source = sourceOptions.find((option) => String(option.storageId) === selectedSourceValue)
        if (!source || source.qty < 1) throw new Error('Choose a warehouse stock location with this gift in stock.')
        const { error: completeError } = await supabase.rpc('complete_birthday_gift_restock', {
          p_request_id: selectedRequest.id,
          p_source_storage_id: source.storageId,
        })
        if (completeError) throw completeError
        await refreshRequests(false)
        setSuccess('Birthday Gift handed to Warehouse Leader. 1 item deducted from stock.')
        closeCompleteModal()
      } catch (completeError) {
        setError(completeError.message || 'Could not complete the Birthday Gift pick.')
      } finally {
        setCompletingId('')
      }
      return
    }

    if (selectedRequest.requestKind === 'SHELVING_REFILL') {
      const source = sourceOptions.find((option) => String(option.storageId) === selectedSourceValue)
      if (!source || fulfilledQty > source.qty) {
        setError('Choose an Arkline pallet with enough available stock.')
        setCompletingId('')
        return
      }
      try {
        const { error: refillError } = await supabase.rpc('complete_arkline_shelving_refill', {
          p_task_id: selectedRequest.id,
          p_source_storage_id: source.storageId,
          p_qty: fulfilledQty,
        })
        if (refillError) throw refillError
        await refreshRequests(false)
        closeCompleteModal()
        setSuccess(`${fulfilledQty} pcs moved from pallet to Arkline shelving.`)
      } catch (refillError) {
        setError(refillError.message || 'Could not complete the shelving refill.')
      } finally {
        setCompletingId('')
      }
      return
    }

    if (selectedRequest.requestKind === 'ENDORSEMENT') {
      try {
        if (!Number.isInteger(fulfilledQty) || fulfilledQty > requestedQty) throw new Error('Pick a whole quantity no greater than the remaining endorsement request.')
        const source = sourceOptions.find(option => String(option.storageId) === selectedSourceValue)
        if (!source || fulfilledQty > source.qty) throw new Error('Choose shelving or pallet stock with enough quantity.')
        const { error: pickError } = await supabase.rpc('complete_arkline_endorsement_pick', { p_pick_id: endorsementPickId.current, p_task_id: selectedRequest.id, p_source_storage_id: source.storageId, p_qty: fulfilledQty })
        if (pickError) throw pickError
        await refreshRequests(false)
        closeCompleteModal()
        setSuccess(`${fulfilledQty} pcs picked for endorsement. Upload was not changed.`)
      } catch (pickError) {
        setError(pickError.message || 'Could not complete endorsement pick.')
      } finally { setCompletingId('') }
      return
    }

    if (selectedRequest.requestKind === 'LOAN') {
      if (loanIssueInFlight.current) return
      loanIssueInFlight.current = true
      try {
        if (!Number.isInteger(fulfilledQty) || fulfilledQty > requestedQty) throw new Error('Issue qty cannot exceed the remaining loan request.')
        const source = sourceOptions.find((option) => option.value === selectedSourceValue)
        if (selectedSourceValue !== 'OTHER' && (!source || fulfilledQty > source.qty)) throw new Error('Choose a source with enough available stock.')
        if (selectedSourceValue === 'OTHER' && !manualLoanSource.trim()) throw new Error('Enter the location outside WMS.')
        const { error: issueError } = selectedSourceValue === 'OTHER'
          ? await supabase.rpc('issue_warehouse_loan_item_other', { p_item_id: selectedRequest.id, p_qty: fulfilledQty, p_source_label: manualLoanSource.trim() })
          : source.sourceType === 'REJECT_KOLI'
            ? await supabase.rpc('issue_warehouse_loan_item_reject', { p_item_id: selectedRequest.id, p_source_ids: source.sourceIds, p_qty: fulfilledQty })
            : await supabase.rpc('issue_warehouse_loan_item', { p_item_id: selectedRequest.id, p_source_type: source.sourceType, p_source_id: source.sourceId, p_qty: fulfilledQty })
        if (issueError) throw issueError
        loanOptionsCache.current.clear()
        closeCompleteModal()
        await refreshRequests(false)
        setSuccess(`${fulfilledQty} pcs issued for loan ${selectedRequest.loanNumber || ''}.`)
      } catch (issueError) {
        setError(issueError.message || 'Failed to issue loan item.')
      } finally {
        loanIssueInFlight.current = false
        setCompletingId('')
      }
      return
    }

    if (selectedRequest.destination_area === 'RETUR_KEEPING') {
      const source = sourceOptions.find((option) => `${option.sourceKind}:${option.sourceId}` === selectedSourceValue)
      if (!source || fulfilledQty > source.qty) {
        setError('Choose an available Pallet, Shelving, or Temp. Sales source with enough quantity.')
        setCompletingId('')
        return
      }
      try {
        const { error: completeError } = await supabase.rpc('complete_priority_return_restock_request', {
          p_request_id: selectedRequest.id,
          p_source_kind: source.sourceKind,
          p_source_id: source.sourceId,
          p_qty: fulfilledQty,
        })
        if (completeError) throw completeError
        await refreshRequests(false)
        setSuccess(`${fulfilledQty} item(s) moved to Temp. Retur Keeping.`)
        closeCompleteModal()
      } catch (completeError) {
        setError(completeError.message || 'Failed to move replacement stock to Temp. Retur Keeping.')
      } finally {
        setCompletingId('')
      }
      return
    }

    const selectedSourceStorageId =
      selectedSourceValue && selectedSourceValue !== 'unrecorded' ? Number(selectedSourceValue) : null

    if (normalizeRequestSource(selectedRequest.source_type) === 'ARKLINE') {
      const rejectSource = sourceOptions.find((option) => option.sourceType === 'REJECT_KOLI' && option.value === selectedSourceValue)
      if (rejectSource) {
        if (fulfilledQty > rejectSource.qty) {
          setError('Choose a reject koli with enough available quantity.')
          setCompletingId('')
          return
        }
        if (!rejectReleaseReason.trim() || !rejectReleaseDestination.trim()) {
          setError('Reason and Destination are required to issue from Reject Storage.')
          setCompletingId('')
          return
        }
        try {
          const { error: completeError } = await supabase.rpc('complete_arkline_restock_from_reject', {
            p_request_id: selectedRequest.id,
            p_source_ids: rejectSource.sourceIds,
            p_qty: fulfilledQty,
            p_reason: rejectReleaseReason.trim(),
            p_destination: rejectReleaseDestination.trim(),
          })
          if (completeError) throw completeError
          await refreshRequests(false)
          closeCompleteModal()
          setSuccess(`Reject Storage released and request completed for ${selectedRequest.requester_name}.`)
        } catch (completeError) {
          setError(completeError.message || 'Failed to release Arkline reject stock.')
        } finally {
          setCompletingId('')
        }
        return
      }
      if (!selectedSourceStorageId) {
        setError('Choose an Arkline pallet with enough stock.')
        setCompletingId('')
        return
      }
      try {
        const { data, error: completeError } = await supabase.rpc('complete_arkline_restock_request', {
          p_request_id: selectedRequest.id,
          p_source_storage_id: selectedSourceStorageId,
          p_fulfilled_qty: fulfilledQty,
        })
        if (completeError) throw completeError

        await refreshRequests(false)
        setSuccess(
          data?.excess_destination === 'SHELVING'
            ? `Request completed. ${data.excess_qty} excess item(s) stored in Arkline shelving.`
            : data?.excess_destination === 'QUEUE'
              ? `Request completed. ${data.excess_qty} excess item(s) are waiting in Shelving Queue.`
            : `Request for ${selectedRequest.requester_name} has been completed.`
        )
        closeCompleteModal()
      } catch (completeError) {
        setError(completeError.message || 'Failed to complete Arkline request.')
      } finally {
        setCompletingId('')
      }
      return
    }

    let sourceEntrySnapshot = null
    if (selectedSourceStorageId) {
      const { data: currentEntry, error: fetchError } = await supabase
        .from('warehouse_storage')
        .select('id, rack_location_id, sku_id, source_pl_packing_item_id, source_variant_code, item_name, size, qty')
        .eq('id', selectedSourceStorageId)
        .maybeSingle()

      if (fetchError) {
        setError(fetchError.message)
        setCompletingId('')
        return
      }

      if (!currentEntry) {
        setError('Storage item is no longer available. Please review this request before completing it.')
        setCompletingId('')
        return
      }

      const currentQty = Number(currentEntry.qty || 0)

      sourceEntrySnapshot = currentEntry

      if (currentQty < fulfilledQty) {
        setError('The storage qty has changed and is no longer enough for this request.')
        setCompletingId('')
        return
      }

    }

    const pickerEmail = await getCurrentUserEmail()
    const selectedSourceLabel =
      selectedSourceValue === 'unrecorded'
        ? 'Location is not found'
        : sourceOptions.find((item) => String(item.storageId) === selectedSourceValue)?.label || selectedRequest.take_from

    let putawayRowId = null
    if (excessQty > 0) {
      const sourceOption = sourceOptions.find((item) => String(item.storageId) === selectedSourceValue)
      const putawayPayload = {
        restock_request_id: selectedRequest.id,
        source_storage_id: selectedSourceStorageId,
        source_location_label: selectedSourceLabel,
        source_pl_packing_item_id: sourceEntrySnapshot?.source_pl_packing_item_id || sourceOption?.sourcePlPackingItemId || null,
        sku_id: sourceEntrySnapshot?.sku_id || sourceEntrySnapshot?.source_variant_code || sourceOption?.skuId || sourceOption?.sourceVariantCode || selectedRequest.search_term || null,
        item_name: sourceEntrySnapshot?.item_name || sourceOption?.itemName || selectedRequest.item_name,
        size: sourceEntrySnapshot?.size || sourceOption?.size || selectedRequest.size || null,
        group_code: normalizeRequestSource(selectedRequest.source_type),
        qty: excessQty,
        notes: `Excess from restock request ${selectedRequest.id}`,
        created_by: pickerEmail,
      }
      const { data: putawayRow, error: putawayError } = await supabase
        .from('warehouse_shelving_queue')
        .insert(putawayPayload)
        .select('id')
        .single()

      if (putawayError) {
        setError(putawayError.message)
        setCompletingId('')
        return
      }

      putawayRowId = putawayRow?.id || null
    }

    if (selectedSourceStorageId && sourceEntrySnapshot) {
      const currentQty = Number(sourceEntrySnapshot.qty || 0)
      const storageMutation = currentQty === fulfilledQty
        ? await supabase.from('warehouse_storage').delete().eq('id', selectedSourceStorageId)
        : await supabase
          .from('warehouse_storage')
          .update({
            qty: currentQty - fulfilledQty,
            updated_by: pickerEmail,
            updated_at: new Date().toISOString(),
          })
          .eq('id', selectedSourceStorageId)

      if (storageMutation.error) {
        if (putawayRowId) {
          await supabase.from('warehouse_shelving_queue').delete().eq('id', putawayRowId)
        }
        setError(storageMutation.error.message)
        setCompletingId('')
        return
      }
    }

    const { error: requestUpdateError } = await supabase
      .from(TAKE_REQUESTS_TABLE)
      .update({
        take_from: selectedSourceLabel,
        storage_id: selectedSourceStorageId,
        fulfilled_qty: fulfilledQty,
        request_status: 'completed',
        completed_at: new Date().toISOString(),
        completed_by: pickerEmail,
      })
      .eq('id', selectedRequest.id)

    if (requestUpdateError) {
      if (putawayRowId) {
        await supabase.from('warehouse_shelving_queue').delete().eq('id', putawayRowId)
      }
      setError(requestUpdateError.message)
      setCompletingId('')
      return
    }

    await refreshRequests(false)
    setSuccess(`Request for ${selectedRequest.requester_name} has been completed.`)
    setCompletingId('')
    closeCompleteModal()
  }

  if (loading) {
    return <div style={styles.loadingScreen}>Loading take requests...</div>
  }

  return (
    <div style={styles.page}>
      <div style={styles.shell}>
        <div style={styles.topBar}>
          <Link href="/dashboard" style={styles.backIconLink} aria-label="Back to Dashboard" title="Back to Dashboard">
            ←
          </Link>
        </div>

        <div style={styles.hero}>
          <div>
            <p style={styles.eyebrow}>Out of Stock</p>
            <h1 style={styles.title}>Stock Replenishment</h1>
          </div>
        </div>

        <div style={styles.summaryCard}>
          <div style={styles.summaryHeader}>
            <div>
              <span style={styles.summaryLabel}>Open Requests</span>
              <strong style={styles.summaryValue}>{requestSourceCounts[sourceFilter] || 0}</strong>
            </div>

            <div style={styles.summaryActions}>
              <button
                type="button"
                onClick={() => refreshRequests(true)}
                style={styles.secondaryButton}
                disabled={refreshing}
              >
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </button>
              {sourceFilter === 'ARKLINE' && canManageReorder ? (
                <button type="button" onClick={openReorderSettings} style={styles.secondaryButton}>
                  Reorder Points
                </button>
              ) : null}
            </div>
          </div>
          <div style={styles.requestFilterGrid} aria-label="Stock replenishment source filter">
            {REQUEST_FILTER_OPTIONS.map((option) => {
              const isActive = sourceFilter === option.value
              const count = requestSourceCounts[option.value] || 0

              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setSourceFilter(isActive && option.value !== 'all' ? 'all' : option.value)}
                  style={{
                    ...styles.requestFilterButton,
                    ...(isActive ? styles.requestFilterButtonActive : {}),
                  }}
                  aria-pressed={isActive}
                >
                  <span>{option.label}</span>
                  <strong>{count}</strong>
                </button>
              )
            })}
          </div>
        </div>

        {error && !selectedRequest ? <p style={styles.error} role="alert">{error}</p> : null}
        {success ? <p style={styles.success}>{success}</p> : null}

        {visibleRequests.length === 0 ? (
          <div style={styles.emptyState}>
            {requests.length === 0
              ? 'No active requests yet.'
              : 'No requests match these filters.'}
          </div>
        ) : (
          <div style={styles.requestList}>
            {visibleRequests.map((row) => (
              <div key={`${row.requestKind}-${row.id}`} style={styles.requestCard}>
                {row.requestKind === 'LOAN' ? <span style={styles.loanBadge}>Product Loan · {row.loanNumber}</span> : null}
                <div style={styles.ownerCard}>
                  <span style={styles.ownerLabel}>{row.requestKind === 'ENDORSEMENT' ? 'For Endorse:' : 'For'}</span>
                  <strong style={styles.ownerValue}>{row.requestKind === 'SHELVING_REFILL' ? 'Shelving Refill' : getRequestForLabel(row)}</strong>
                  <span style={styles.timeText}>{new Date(row.created_at).toLocaleString('id-ID')}</span>
                </div>

                {row.requestKind === 'LOAN' ? <div style={styles.requestCell}><span style={styles.requestLabel}>Purpose</span><strong style={styles.requestValue}>{row.purpose}</strong></div> : null}

                <div style={styles.requestCell}>
                  <span style={styles.requestLabel}>Item Name</span>
                  <strong style={styles.requestValue}>{row.item_name}</strong>
                  {row.requestKind === 'ENDORSEMENT' ? <span style={styles.timeText}>{row.sku_id}</span> : null}
                </div>

                <div style={styles.requestRow}>
                  <div style={styles.requestCell}>
                    <span style={styles.requestLabel}>Size</span>
                    <strong style={styles.requestValue}>{row.size || '-'}</strong>
                  </div>

                  <div style={styles.requestCell}>
                    <span style={styles.requestLabel}>Qty</span>
                    <strong style={styles.requestValue}>{row.requestKind === 'SHELVING_REFILL' ? `Reorder ${row.reorder_point} pcs · current shelf ${row.current_shelf_qty} pcs` : row.qty}</strong>
                  </div>
                </div>

                <div style={styles.requestCell}>
                  <span style={styles.requestLabel}>Take from</span>
                  <strong style={styles.requestValue}>{row.requestKind === 'LOAN'
                    ? loanRecommendations[row.id]?.error || (loanRecommendations[row.id]?.option
                      ? `${loanRecommendations[row.id].option.label} (${loanRecommendations[row.id].option.qty} pcs) · recommended`
                      : loanRecommendations[row.id] ? 'No matching WMS in stock & reject storage' : 'Open Issue to view sources')
                    : row.requestKind === 'SHELVING_REFILL' ? 'Choose an Arkline pallet source' : formatTakeFromLabel(row.take_from)}</strong>
                </div>

                {row.note ? (
                  <div style={styles.noteBox}>
                    <span style={styles.noteLabel}>Notes</span>
                    <strong style={styles.noteValue}>{row.note}</strong>
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => openCompleteModal(row)}
                  style={styles.completeButton}
                  disabled={completingId === row.id}
                >
                  {completingId === row.id ? 'Processing...' : row.requestKind === 'ENDORSEMENT' ? 'Pick' : row.requestKind === 'LOAN' ? 'Issue' : row.requestKind === 'SHELVING_REFILL' ? 'Refill' : 'Complete'}
                </button>
              </div>
            ))}
          </div>
        )}

        {selectedRequest ? (
          <div style={styles.modalOverlay}>
            <div style={styles.modalCard}>
              <div style={styles.modalHeader}>
                <h2 style={styles.modalTitle}>{selectedRequest.requestKind === 'ENDORSEMENT' ? 'Pick Endorsement' : selectedRequest.requestKind === 'LOAN' ? 'Issue Loan Item' : selectedRequest.requestKind === 'SHELVING_REFILL' ? 'Shelving Refill' : 'Complete Request'}</h2>
                <button type="button" onClick={closeCompleteModal} style={styles.modalCloseButton} aria-label="Close request" title="Close request" disabled={completingId === selectedRequest.id}>
                  ×
                </button>
              </div>

              <form onSubmit={handleComplete} style={styles.modalForm}>
                <div style={styles.modalScrollContent}>
              <p style={styles.modalText}>
                <strong>For:</strong> {getRequestForLabel(selectedRequest)}
              </p>
              {selectedRequest.requestKind === 'LOAN' ? <p style={styles.modalText}><strong>Purpose:</strong> {selectedRequest.purpose}</p> : null}
              <p style={styles.modalText}>
                <strong>Item:</strong> {selectedRequest.item_name}
              </p>
              <p style={styles.modalText}>
                <strong>Size:</strong> {selectedRequest.size || '-'}
              </p>
              {selectedRequest.requestKind === 'SHELVING_REFILL' ? (
                <p style={styles.modalText}><strong>Current shelving qty:</strong> {selectedRequest.current_shelf_qty} pcs · <strong>Reorder point:</strong> {selectedRequest.reorder_point} pcs. Enter the actual quantity to move from this source.</p>
              ) : (
                <p style={styles.modalText}><strong>Request Qty:</strong> {requestedQtyForDisplay(selectedRequest)}</p>
              )}
              <p style={styles.modalText}>
                <strong>Registered Location:</strong> {selectedRequest.requestKind === 'LOAN' ? loanRecommendations[selectedRequest.id]?.option?.label || 'Choose a source below' : selectedRequest.requestKind === 'SHELVING_REFILL' ? 'Choose a Pallet / pallet-treated shelf below' : formatTakeFromLabel(selectedRequest.take_from)}
              </p>
              {selectedRequest.note ? (
                <div style={styles.modalNoteBox}>
                  <span style={styles.noteLabel}>Notes</span>
                  <strong style={styles.noteValue}>{selectedRequest.note}</strong>
                </div>
              ) : null}
              {error && error !== 'Authorized Issue only by QC Coordinator' ? <p style={styles.error} role="alert">{error}</p> : null}

                <div style={styles.requestCell}>
                  <label style={styles.requestLabel}>Take Source</label>
                  <div style={styles.sourceOptionList}>
                    {loadingSourceOptions ? (
                      <div style={styles.sourceLoadingBox}>Loading source options...</div>
                    ) : (
                      <>
                        {sourceOptions.map((option, index) => (
                          <label key={`${option.sourceKind || 'warehouse'}-${option.sourceId || option.storageId}-${index}`} style={styles.sourceOption}>
                            <input
                              type="radio"
                              name="takeSource"
                              value={selectedRequest.requestKind === 'LOAN' || option.sourceType === 'REJECT_KOLI' ? option.value : selectedRequest.destination_area === 'RETUR_KEEPING' ? `${option.sourceKind}:${option.sourceId}` : String(option.storageId)}
                              checked={selectedSourceValue === (selectedRequest.requestKind === 'LOAN' || option.sourceType === 'REJECT_KOLI' ? option.value : selectedRequest.destination_area === 'RETUR_KEEPING' ? `${option.sourceKind}:${option.sourceId}` : String(option.storageId))}
                              onChange={(event) => setSelectedSourceValue(event.target.value)}
                            />
                            <span style={styles.sourceOptionText}>
                              {option.label} ({option.qty} pcs)
                            </span>
                          </label>
                        ))}

                        {selectedRequest.destination_area === 'RETUR_KEEPING' && sourceOptions.length === 0 && !error ? (
                          <div style={styles.sourceLoadingBox}>No matching stock in Pallet, Shelving, or Temp. Sales Area.</div>
                        ) : null}

                        {selectedRequest.requestKind === 'LOAN' ? <label style={styles.sourceOption}>
                          <input type="radio" name="takeSource" value="OTHER" checked={selectedSourceValue === 'OTHER'} onChange={(event) => setSelectedSourceValue(event.target.value)} />
                          <span style={styles.sourceOptionText}>Other location (outside WMS)</span>
                        </label> : null}
                        {selectedRequest.requestKind !== 'LOAN' && !selectedRequest.birthday_gift_request_id && selectedRequest.destination_area !== 'RETUR_KEEPING' && normalizeRequestSource(selectedRequest.source_type) !== 'ARKLINE' ? <label style={styles.sourceOption}>
                          <input
                            type="radio"
                            name="takeSource"
                            value="unrecorded"
                            checked={selectedSourceValue === 'unrecorded'}
                            onChange={(event) => setSelectedSourceValue(event.target.value)}
                          />
                          <span style={styles.sourceOptionText}>Location is not found</span>
                        </label> : null}
                        {selectedRequest.requestKind !== 'LOAN' && selectedRequest.destination_area !== 'RETUR_KEEPING' && sourceOptions.length === 0 && (selectedRequest.birthday_gift_request_id || normalizeRequestSource(selectedRequest.source_type) === 'ARKLINE') ? (
                          <div style={styles.sourceLoadingBox}>{selectedRequest.birthday_gift_request_id ? 'No matching gift stock at this group and size yet.' : 'No matching WMS in stock & reject storage.'}</div>
                        ) : null}
                      </>
                    )}
                  </div>
                  {selectedRequest.requestKind === 'LOAN' && selectedSourceValue === 'OTHER' ? <input aria-label="Other source location" value={manualLoanSource} onChange={(event) => setManualLoanSource(event.target.value)} maxLength={160} placeholder="Type source location" style={styles.modalInput} /> : null}
                  {selectedRequest.requestKind !== 'LOAN' && sourceOptions.some((option) => option.sourceType === 'REJECT_KOLI' && option.value === selectedSourceValue) ? <>
                    <label style={styles.requestLabel} htmlFor="reject-release-reason">Reason</label>
                    <input id="reject-release-reason" aria-label="Reason for reject release" value={rejectReleaseReason} onChange={(event) => setRejectReleaseReason(event.target.value)} maxLength={500} required placeholder="Reason for release" style={styles.modalInput} />
                    <label style={styles.requestLabel} htmlFor="reject-release-destination">Destination</label>
                    <input id="reject-release-destination" aria-label="Reject release destination" value={rejectReleaseDestination} onChange={(event) => setRejectReleaseDestination(event.target.value)} maxLength={200} required placeholder="Destination or recipient" style={styles.modalInput} />
                  </> : null}
                </div>

                <div style={styles.requestCell}>
                  <label style={styles.requestLabel}>{selectedRequest.requestKind === 'LOAN' ? 'Issue Qty' : selectedRequest.requestKind === 'SHELVING_REFILL' ? 'Refill Qty' : 'Actual Take Qty'}</label>
                  <input
                    value={actualQty}
                    onChange={(event) => setActualQty(event.target.value.replace(/\D/g, ''))}
                    style={styles.modalInput}
                    inputMode="numeric"
                    required
                  />
                  {selectedRequest.requestKind !== 'LOAN' && !selectedRequest.birthday_gift_request_id && selectedRequest.destination_area !== 'RETUR_KEEPING' && Number(actualQty || 0) > requestedQtyForDisplay(selectedRequest) ? (
                    <span style={styles.helperText}>
                      Excess for shelving: {Number(actualQty || 0) - requestedQtyForDisplay(selectedRequest)}
                    </span>
                  ) : null}
                </div>

                </div>
                <div style={styles.modalActions}>
                  <button type="button" onClick={closeCompleteModal} style={styles.modalSecondaryButton} aria-label="Cancel completion" title="Cancel" disabled={completingId === selectedRequest.id}>
                    ×
                  </button>
                  {error === 'Authorized Issue only by QC Coordinator' ? <span style={styles.authorizationError} role="alert">{error}</span> : null}
                  <button
                    type="submit"
                    style={styles.modalCompleteButton}
                    disabled={completingId === selectedRequest.id || ((selectedRequest.birthday_gift_request_id || selectedRequest.requestKind === 'LOAN' || selectedRequest.destination_area === 'RETUR_KEEPING' || normalizeRequestSource(selectedRequest.source_type) === 'ARKLINE') && (loadingSourceOptions || !selectedSourceValue)) || (sourceOptions.some((option) => option.sourceType === 'REJECT_KOLI' && option.value === selectedSourceValue) && (!rejectReleaseReason.trim() || !rejectReleaseDestination.trim()))}
                    aria-label={completingId === selectedRequest.id ? 'Processing request' : selectedRequest.requestKind === 'LOAN' ? 'Issue loan item' : 'Complete request'}
                    title={selectedRequest.requestKind === 'LOAN' ? 'Issue loan item' : 'Complete request'}
                  >
                    {completingId === selectedRequest.id ? '…' : '✓'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}
        {reorderSettingsOpen ? (
          <div style={styles.modalOverlay} onMouseDown={(event) => { if (event.target === event.currentTarget && !reorderSaving) setReorderSettingsOpen(false) }}>
            <section style={styles.reorderModal} role="dialog" aria-modal="true" aria-labelledby="reorder-settings-title">
              <header style={styles.modalHeader}>
                <div>
                  <p style={styles.reorderEyebrow}>ARKLINE · SHELVING REFILL</p>
                  <h2 id="reorder-settings-title" style={styles.modalTitle}>Shelving Reorder Points</h2>
                </div>
                <button type="button" onClick={() => setReorderSettingsOpen(false)} style={styles.modalCloseButton} aria-label="Close reorder point settings" disabled={reorderSaving}>×</button>
              </header>
              <input value={reorderSearch} onChange={(event) => setReorderSearch(event.target.value)} placeholder="Search SKU or size" aria-label="Search SKU or size" style={styles.reorderSearch} />
              {reorderError ? <p style={styles.reorderError} role="alert">{reorderError}</p> : null}
              <div style={styles.reorderTableWrap}>
                {reorderLoading ? <p style={styles.reorderEmpty}>Loading reorder points...</p> : filteredReorderSettings.length ? (
                  <table style={styles.reorderTable}>
                    <thead><tr>{['SKU', 'Size', 'Sales 30d', 'Reorder at'].map((label) => <th key={label} style={styles.reorderTh}>{label}</th>)}</tr></thead>
                    <tbody>{filteredReorderSettings.map((row) => (
                      <tr key={row.id}>
                        <td style={styles.reorderTd}>{row.sku_id}</td><td style={styles.reorderTd}>{row.size || '-'}</td><td style={styles.reorderTd}>{row.outbound_30d_qty}</td>
                        <td style={styles.reorderTd}><input type="number" min="1" step="1" inputMode="numeric" value={row.draftPoint} onChange={(event) => setReorderSettings((rows) => rows.map((item) => item.id === row.id ? { ...item, draftPoint: event.target.value } : item))} aria-label={`Reorder point for ${row.sku_id} size ${row.size || 'blank'}`} style={styles.reorderPointInput} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                ) : <p style={styles.reorderEmpty}>No matching SKU or size.</p>}
              </div>
              <footer style={styles.reorderActions}>
                <span>{filteredReorderSettings.length} SKU-size rows</span>
                <div style={styles.reorderActionButtons}><button type="button" onClick={() => setReorderSettingsOpen(false)} style={styles.reorderCancelButton} disabled={reorderSaving}>Cancel</button><button type="button" onClick={saveReorderSettings} style={styles.reorderSaveButton} disabled={reorderSaving || reorderLoading}>{reorderSaving ? 'Saving...' : 'Save changes'}</button></div>
              </footer>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  )
}

const styles = {
  page: {
    minHeight: '100vh',
    background: 'linear-gradient(180deg, #fef7ed 0%, #ffffff 28%, #f8fafc 100%)',
    padding: '18px 14px 32px',
  },
  shell: {
    width: '100%',
    maxWidth: '560px',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
  },
  backIconLink: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '38px',
    height: '38px',
    borderRadius: '999px',
    border: '1px solid #d1d5db',
    background: 'rgba(255, 255, 255, 0.92)',
    color: '#111827',
    textDecoration: 'none',
    fontSize: '20px',
    fontWeight: '700',
  },
  hero: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  eyebrow: {
    margin: 0,
    color: '#c2410c',
    fontSize: '11px',
    fontWeight: '700',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
  },
  title: {
    margin: '6px 0 0',
    fontSize: '26px',
    lineHeight: 1.1,
    color: '#111827',
  },
  secondaryButton: {
    height: '38px',
    padding: '0 14px',
    borderRadius: '999px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    fontSize: '12px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  summaryCard: {
    padding: '14px 16px',
    borderRadius: '18px',
    background: '#fff',
    border: '1px solid #fdba74',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    boxShadow: '0 18px 40px rgba(15, 23, 42, 0.08)',
  },
  summaryHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  summaryActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  summaryLabel: {
    fontSize: '11px',
    fontWeight: '700',
    color: '#c2410c',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    display: 'block',
    marginBottom: '6px',
  },
  summaryValue: {
    fontSize: '22px',
    lineHeight: 1,
    color: '#111827',
    display: 'block',
  },
  requestFilterGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))',
    gap: '8px',
    marginTop: '10px',
  },
  requestFilterButton: {
    minHeight: '42px',
    borderRadius: '12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#fed7aa',
    background: '#fff',
    color: '#7c2d12',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '0 10px',
    fontSize: '11px',
    fontWeight: '800',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  requestFilterButtonActive: {
    borderColor: '#111827',
    background: '#111827',
    color: '#fff',
  },
  requestList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  requestCard: {
    background: 'rgba(255, 255, 255, 0.96)',
    border: '1px solid #fed7aa',
    borderRadius: '24px',
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    boxShadow: '0 18px 40px rgba(15, 23, 42, 0.08)',
  },
  loanBadge: {
    alignSelf: 'flex-start',
    color: '#111827',
    background: '#eef2f7',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    padding: '5px 8px',
    fontSize: '11px',
    fontWeight: '800',
  },
  ownerCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 14px',
    borderRadius: '18px',
    background: '#fff7ed',
    border: '1px solid #fdba74',
  },
  ownerLabel: {
    fontSize: '11px',
    fontWeight: '700',
    color: '#9a3412',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  ownerValue: {
    color: '#7c2d12',
    fontSize: '18px',
  },
  timeText: {
    color: '#6b7280',
    fontSize: '12px',
    lineHeight: 1.4,
  },
  requestRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '12px',
  },
  requestCell: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  requestLabel: {
    fontSize: '11px',
    fontWeight: '700',
    color: '#9a3412',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  helperText: {
    display: 'block',
    marginTop: 6,
    color: '#9a3412',
    fontSize: 12,
    fontWeight: 700,
  },
  requestValue: {
    color: '#111827',
    fontSize: '15px',
    lineHeight: 1.45,
  },
  noteBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 14px',
    borderRadius: '16px',
    background: '#fff7ed',
    border: '1px solid #fdba74',
  },
  noteLabel: {
    fontSize: '11px',
    fontWeight: '700',
    color: '#9a3412',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  noteValue: {
    color: '#7c2d12',
    fontSize: '14px',
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
  },
  sourceOptionList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px',
    borderRadius: '14px',
    border: '1px solid #fed7aa',
    background: '#fffaf5',
  },
  sourceLoadingBox: {
    color: '#6b7280',
    fontSize: '13px',
    lineHeight: 1.5,
  },
  sourceOption: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    color: '#111827',
    fontSize: '14px',
    lineHeight: 1.5,
  },
  sourceOptionText: {
    display: 'inline-flex',
    flexWrap: 'wrap',
  },
  completeButton: {
    height: '46px',
    border: 'none',
    borderRadius: '16px',
    background: '#111827',
    color: '#fff',
    fontSize: '14px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  emptyState: {
    border: '1px dashed #fdba74',
    borderRadius: '20px',
    padding: '18px',
    color: '#6b7280',
    fontSize: '14px',
    lineHeight: 1.6,
    background: '#fffaf5',
  },
  error: {
    margin: 0,
    color: '#dc2626',
    fontSize: '14px',
    lineHeight: 1.5,
  },
  success: {
    margin: 0,
    color: '#16a34a',
    fontSize: '14px',
    lineHeight: 1.5,
  },
  loadingScreen: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#fff7ed',
    color: '#9a3412',
    fontSize: '15px',
    fontWeight: '700',
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(17, 24, 39, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
    zIndex: 50,
  },
  modalCard: {
    width: '100%',
    maxWidth: '520px',
    maxHeight: 'calc(100dvh - 40px)',
    boxSizing: 'border-box',
    background: '#fff',
    borderRadius: '20px',
    padding: '20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    overflow: 'hidden',
    boxShadow: '0 20px 50px rgba(0,0,0,0.15)',
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
  },
  modalTitle: {
    margin: 0,
    fontSize: '22px',
    color: '#111827',
  },
  modalCloseButton: {
    width: '42px',
    height: '42px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    borderRadius: '8px',
    padding: 0,
    cursor: 'pointer',
    fontSize: '24px',
    lineHeight: 1,
  },
  modalText: {
    margin: 0,
    color: '#374151',
    lineHeight: 1.5,
  },
  modalNoteBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 14px',
    borderRadius: '14px',
    background: '#fff7ed',
    border: '1px solid #fdba74',
  },
  modalForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    minHeight: 0,
    overflow: 'hidden',
  },
  modalScrollContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    paddingRight: '4px',
  },
  modalInput: {
    height: '46px',
    borderRadius: '14px',
    border: '1px solid #fdba74',
    background: '#fff',
    padding: '0 14px',
    fontSize: '14px',
    color: '#111827',
    outline: 'none',
  },
  modalActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '12px',
    flexWrap: 'wrap',
    flexShrink: 0,
    borderTop: '1px solid #e5e7eb',
    paddingTop: '12px',
  },
  authorizationError: {
    flex: '1 1 140px',
    color: '#b42318',
    fontSize: '12px',
    lineHeight: 1.35,
    textAlign: 'right',
  },
  modalSecondaryButton: {
    width: '46px',
    height: '46px',
    padding: 0,
    borderRadius: '8px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    fontSize: '25px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  modalCompleteButton: {
    width: '46px',
    height: '46px',
    padding: 0,
    border: 'none',
    borderRadius: '8px',
    background: '#111827',
    color: '#fff',
    fontSize: '24px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  reorderModal: {
    width: 'min(100%, 760px)',
    maxHeight: 'min(88dvh, 820px)',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    padding: '22px',
    borderRadius: '12px',
    background: '#fff',
    boxShadow: '0 24px 70px rgba(15, 23, 42, 0.24)',
    overflow: 'hidden',
  },
  reorderEyebrow: {
    margin: '0 0 5px',
    color: '#667085',
    fontSize: '11px',
    fontWeight: '700',
    letterSpacing: '0.08em',
  },
  reorderHelp: {
    margin: 0,
    color: '#667085',
    fontSize: '14px',
    lineHeight: 1.5,
  },
  reorderSearch: {
    width: '100%',
    height: '48px',
    boxSizing: 'border-box',
    border: '1px solid #d0d5dd',
    borderRadius: '8px',
    padding: '0 14px',
    color: '#101828',
    fontSize: '15px',
    outline: 'none',
  },
  reorderTableWrap: {
    minHeight: '150px',
    overflow: 'auto',
    border: '1px solid #eaecf0',
    borderRadius: '8px',
  },
  reorderTable: {
    width: '100%',
    minWidth: '520px',
    borderCollapse: 'collapse',
    textAlign: 'left',
    fontSize: '13px',
    color: '#101828',
  },
  reorderPointInput: {
    width: '92px',
    height: '36px',
    boxSizing: 'border-box',
    border: '1px solid #d0d5dd',
    borderRadius: '7px',
    padding: '0 9px',
    color: '#101828',
    fontSize: '14px',
  },
  reorderTh: {
    position: 'sticky',
    top: 0,
    padding: '11px 12px',
    borderBottom: '1px solid #d0d5dd',
    background: '#f2f4f7',
    color: '#344054',
    fontSize: '12px',
    fontWeight: '700',
    textAlign: 'left',
    whiteSpace: 'nowrap',
  },
  reorderTd: {
    padding: '8px 12px',
    borderBottom: '1px solid #eaecf0',
    whiteSpace: 'nowrap',
  },
  reorderEmpty: {
    margin: 0,
    padding: '22px',
    color: '#667085',
    fontSize: '14px',
  },
  reorderError: {
    margin: 0,
    color: '#b42318',
    fontSize: '13px',
    lineHeight: 1.45,
  },
  reorderActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    color: '#667085',
    fontSize: '12px',
  },
  reorderActionButtons: {
    display: 'flex',
    gap: '8px',
  },
  reorderCancelButton: {
    height: '40px',
    padding: '0 14px',
    border: '1px solid #d0d5dd',
    borderRadius: '8px',
    background: '#fff',
    color: '#344054',
    fontSize: '14px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  reorderSaveButton: {
    height: '40px',
    padding: '0 16px',
    border: '1px solid #111827',
    borderRadius: '8px',
    background: '#111827',
    color: '#fff',
    fontSize: '14px',
    fontWeight: '600',
    cursor: 'pointer',
  },
}
