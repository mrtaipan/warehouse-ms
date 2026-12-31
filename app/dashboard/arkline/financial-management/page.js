'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createClient } from '@/utils/supabase/browser'
import { getProfileByAuthenticatedUser } from '@/utils/user-profiles'
import { useRealtimeRefresh } from '@/utils/supabase/use-realtime-refresh'

import useArklineAccess from '../use-arkline-access'
import shellStyles from '../arkline.module.css'
import styles from './financial-management.module.css'

const supabase = createClient()
const PAYMENT_REQUEST_BUCKET = 'arkline-payments'
const ARKLINE_PAYMENT_DETAIL_SELECT = `
  id,
  endorsement_id,
  payment_basis,
  po_source_type,
  po_number,
  supplier_name_snapshot,
  invoice_number,
  category_id,
  amount,
  notes,
  account_name,
  bank_name,
  account_number,
  status,
  created_by,
  approved_by,
  approved_at,
  paid_by,
  paid_at,
  created_at,
  updated_at,
  category:dir_reimbursement_categories(id, name),
  attachments:arkline_payment_attachments(
    id,
    storage_bucket,
    storage_path,
    file_name,
    mime_type,
    file_size,
    uploaded_by,
    created_at
  )
`

async function getCurrentUserSafely() {
  try {
    const userResult = await supabase.auth.getUser()
    if (!userResult.error) {
      return userResult
    }

    if (!String(userResult.error.message || '').includes('was released because another request stole it')) {
      return userResult
    }

    const sessionResult = await supabase.auth.getSession()
    if (sessionResult.error) {
      return userResult
    }

    return {
      data: { user: sessionResult.data.session?.user ?? null },
      error: null,
    }
  } catch (error) {
    if (!String(error?.message || '').includes('was released because another request stole it')) {
      throw error
    }

    const sessionResult = await supabase.auth.getSession()
    if (sessionResult.error) {
      return {
        data: { user: null },
        error,
      }
    }

    return {
      data: { user: sessionResult.data.session?.user ?? null },
      error: null,
    }
  }
}

function createDraft() {
  return {
    payment_basis: 'NON_PO_BASED',
    po_source_type: 'GARMENT',
    linked_po_number: '',
    endorsement_id: '',
    invoice_number: '',
    no_invoice_number: false,
    category_id: '',
    amount: '',
    notes: '',
    account_name: '',
    bank_name: '',
    account_number: '',
    attachments: [],
  }
}

function formatCurrency(value) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0))
}

function formatDateTime(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function getRequestDateForFilter(item) {
  const source = item?.status === 'PAID' ? item?.paid_at || item?.created_at : item?.created_at
  const date = source ? new Date(source) : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

function sanitizeFileName(value) {
  return String(value || 'file')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
}

function normalizeUppercase(value) {
  return String(value || '').toUpperCase()
}

function normalizeLettersUppercase(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trimStart()
}

function normalizeDigits(value) {
  return String(value || '').replace(/\D/g, '')
}

function formatNumberInput(value) {
  const digits = normalizeDigits(value)
  if (!digits) return ''
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(digits))
}

function getPoSortNumber(value) {
  const text = String(value || '').trim().toUpperCase()
  const match = text.match(/PO-(\d+)/)
  if (match) return Number(match[1])
  const fallback = text.match(/(\d+)/)
  return fallback ? Number(fallback[1]) : Number.MAX_SAFE_INTEGER
}

function normalizeRequest(row) {
  return {
    id: row?.id || '',
    endorsement_id: row?.endorsement_id || '',
    payment_basis: row?.payment_basis || 'NON_PO_BASED',
    po_source_type: row?.po_source_type || 'GARMENT',
    po_number: row?.po_number || '',
    supplier_name_snapshot: row?.supplier_name_snapshot || '',
    invoice_number: row?.invoice_number || '',
    category_id: row?.category_id ? String(row.category_id) : '',
    category_name: row?.category?.name || '',
    amount: Number(row?.amount || 0),
    notes: row?.notes || '',
    account_name: row?.account_name || '',
    bank_name: row?.bank_name || '',
    account_number: row?.account_number || '',
    status: row?.status || 'SUBMITTED',
    created_by: row?.created_by || '',
    created_by_display_name: row?.created_by_display_name || '',
    approved_by: row?.approved_by || '',
    approved_by_display_name: row?.approved_by_display_name || '',
    approved_at: row?.approved_at || '',
    paid_by: row?.paid_by || '',
    paid_by_display_name: row?.paid_by_display_name || '',
    paid_at: row?.paid_at || '',
    created_at: row?.created_at || '',
    updated_at: row?.updated_at || '',
    attachments: Array.isArray(row?.attachments) ? row.attachments : [],
  }
}

function getAttachmentKind(attachment) {
  return String(attachment?.storage_path || '').includes('/payment-proof/') ? 'PAYMENT_PROOF' : 'SUBMISSION_ATTACHMENT'
}

function getAttachmentsByKind(request, kind) {
  return (request?.attachments || []).filter((attachment) => getAttachmentKind(attachment) === kind)
}

function fallbackDisplayName(value) {
  const text = String(value || '').trim()
  if (!text) return '-'
  if (!text.includes('@')) return text
  return text.split('@')[0]
}

function buildRequestFolder(request) {
  const invoiceFolder = sanitizeFileName(request?.invoice_number || '').replace(/\.+/g, '-')
  return invoiceFolder || String(request?.id || 'request')
}

function isImageAttachment(attachment) {
  return String(attachment?.mime_type || '').toLowerCase().startsWith('image/')
}

async function uploadRequestFiles({ request, files, uploadedBy, folder = 'submission' }) {
  const uploadedPaths = []
  const attachmentRows = []
  const year = new Date().getFullYear()
  const requestFolder = buildRequestFolder(request)

  for (const file of files) {
    const extension = String(file?.name || '').split('.').pop()?.toLowerCase() || 'bin'
    const safeName = sanitizeFileName(file?.name || `attachment.${extension}`)
    const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safeName}`
    const storagePath = `${year}/${requestFolder}/${folder}/${fileName}`

    const { error: uploadError } = await supabase.storage.from(PAYMENT_REQUEST_BUCKET).upload(storagePath, file, { upsert: false })
    if (uploadError) throw new Error(uploadError.message)

    uploadedPaths.push(storagePath)
    attachmentRows.push({
      payment_id: request.id,
      storage_bucket: PAYMENT_REQUEST_BUCKET,
      storage_path: storagePath,
      file_name: file.name,
      mime_type: file.type || null,
      file_size: file.size || null,
      uploaded_by: uploadedBy || null,
    })
  }

  return { uploadedPaths, attachmentRows }
}

export default function ArklineFinancialManagementPage({
  embedded = false,
  showHeader = true,
  headerEyebrow = 'Arkline',
  headerTitle = 'Payment Submission',
  allowCreateOverride = null,
  hrgaView = false,
  selfService = false,
  hidePaymentBasisSelector = false,
} = {}) {
  const { loading: accessLoading, access, role } = useArklineAccess()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [actionLoading, setActionLoading] = useState(false)
  const [profile, setProfile] = useState(null)
  const [requests, setRequests] = useState([])
  const [poOptions, setPoOptions] = useState([])
  const [materialPoOptions, setMaterialPoOptions] = useState([])
  const [categories, setCategories] = useState([])
  const [endorsementOptions, setEndorsementOptions] = useState([])
  const [endorsementLoading, setEndorsementLoading] = useState(false)
  const [endorsementError, setEndorsementError] = useState('')
  const [endorsementReload, setEndorsementReload] = useState(0)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [requesterFilter, setRequesterFilter] = useState('ALL')
  const [selectedRequestIds, setSelectedRequestIds] = useState([])
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [draft, setDraft] = useState(createDraft())
  const [editingRequest, setEditingRequest] = useState(null)
  const isKolPayment = draft.payment_basis === 'NON_PO_BASED' && ['KOL/ENDORSE', 'KOL/ENDORSED'].includes(String(categories.find(category => String(category.id) === String(draft.category_id))?.name || '').replace(/\s+/g, '').toUpperCase())
  useEffect(() => {
    if (!showCreateModal || !isKolPayment) return
    let cancelled = false
    async function loadEndorsements() {
      setEndorsementLoading(true)
      setEndorsementError('')
      try {
        const result = await supabase.rpc('list_arkline_endorsement_payment_options', { p_exclude_payment_id: editingRequest?.id || null })
        if (result.error) throw result.error
        if (!cancelled) setEndorsementOptions(result.data || [])
      } catch (error) {
        if (!cancelled) { setEndorsementOptions([]); setEndorsementError(error.message || 'Unable to load endorsements.') }
      } finally { if (!cancelled) setEndorsementLoading(false) }
    }
    void loadEndorsements()
    return () => { cancelled = true }
  }, [showCreateModal, isKolPayment, editingRequest?.id, endorsementReload])
  const [existingDraftAttachments, setExistingDraftAttachments] = useState([])
  const [removedDraftAttachmentIds, setRemovedDraftAttachmentIds] = useState([])
  const [selectedRequest, setSelectedRequest] = useState(null)
  const [imagePreview, setImagePreview] = useState(null)
  const [imagePreviewZoom, setImagePreviewZoom] = useState(1)
  const [imagePreviewTool, setImagePreviewTool] = useState('zoom-in')
  const [imagePreviewOrigin, setImagePreviewOrigin] = useState({ x: 50, y: 50 })
  const [imagePreviewOffset, setImagePreviewOffset] = useState({ x: 0, y: 0 })
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [detailError, setDetailError] = useState('')
  const [paymentProofFiles, setPaymentProofFiles] = useState([])
  const attachmentInputRef = useRef(null)
  const paymentProofInputRef = useRef(null)
  const imagePreviewDragRef = useRef(null)

  const canView = selfService || hrgaView ? true : access.financialManagement || access.financialManagementPaymentSubmissionView
  const canSubmitBase =
    access.financialManagementPaymentSubmissionView ||
    access.financialManagementPaymentSubmissionAdd ||
    access.financialManagementPaymentSubmissionEdit
  const canSubmit = allowCreateOverride === null ? (hrgaView ? false : canSubmitBase) : Boolean(allowCreateOverride)
  const canReviewAllRequests = !selfService && (hrgaView || role === 'admin' || role === 'hrga' || role === 'leader')
  const canPay = !selfService && (hrgaView ? role === 'admin' || role === 'hrga' || role === 'leader' : role === 'admin')
  const canApprove = !selfService && (hrgaView ? role === 'admin' || role === 'hrga' || role === 'leader' : role === 'admin')

  const hydrateRequestDisplayNames = useCallback(
    (row) => {
      const normalized = normalizeRequest(row)
      const cachedMatch = requests.find((item) => item.id === normalized.id)
      const currentEmail = String(profile?.email || '').trim().toLowerCase()
      const currentName = String(profile?.display_name || '').trim()

      return {
        ...normalized,
        created_by_display_name:
          cachedMatch?.created_by_display_name ||
          (String(normalized.created_by || '').trim().toLowerCase() === currentEmail ? currentName : '') ||
          fallbackDisplayName(normalized.created_by),
        approved_by_display_name:
          cachedMatch?.approved_by_display_name ||
          (String(normalized.approved_by || '').trim().toLowerCase() === currentEmail ? currentName : '') ||
          fallbackDisplayName(normalized.approved_by),
        paid_by_display_name:
          cachedMatch?.paid_by_display_name ||
          (String(normalized.paid_by || '').trim().toLowerCase() === currentEmail ? currentName : '') ||
          fallbackDisplayName(normalized.paid_by),
      }
    },
    [profile?.display_name, profile?.email, requests]
  )

  const refreshSelectedRequestDetail = useCallback(
    async (requestId) => {
      if (!requestId) return

      const { data, error } = await supabase.from('arkline_payment').select(ARKLINE_PAYMENT_DETAIL_SELECT).eq('id', requestId).maybeSingle()
      if (error) {
        throw new Error(error.message)
      }

      if (data) {
        setSelectedRequest(hydrateRequestDisplayNames(data))
      }
    },
    [hydrateRequestDisplayNames]
  )

  const loadWorkspace = useCallback(async (options = {}) => {
    const { silent = false } = options

    if (!silent) {
      setLoading(true)
      setError('')
    }

    const {
      data: { user },
      error: authError,
    } = await getCurrentUserSafely()

    if (authError) {
      setError(authError.message)
      if (!silent) setLoading(false)
      return
    }

    if (!user) {
      setError('You need to sign in again to open financial management.')
      if (!silent) setLoading(false)
      return
    }

    const { data: profileRow, error: profileError } = await getProfileByAuthenticatedUser(
      supabase,
      user,
      'id, email, display_name, role'
    )

    if (profileError) {
      setError(profileError.message)
      if (!silent) setLoading(false)
      return
    }

    const [
      { data: paymentRows, error: paymentError },
      { data: poRows, error: poError },
      { data: materialPoRows, error: materialPoError },
      { data: categoryRows, error: categoryError },
    ] = await Promise.all([
      (() => {
        let paymentQuery = supabase
          .from('arkline_payment')
          .select(ARKLINE_PAYMENT_DETAIL_SELECT)
          .order('created_at', { ascending: true })

        if (selfService || !canReviewAllRequests) {
          paymentQuery = paymentQuery.eq('created_by', String(profileRow?.email || user.email || '').trim().toLowerCase())
        }

        return paymentQuery
      })(),
      supabase.from('arkline_pos').select('id, po_id, supplier_name, created_at').order('created_at', { ascending: false }),
      supabase
        .from('arkline_po_material_ordered')
        .select('id, material_po_number, created_at')
        .order('created_at', { ascending: false }),
      supabase.from('dir_reimbursement_categories').select('id, name, is_active').eq('is_active', true).order('id', { ascending: true }),
    ])

    if (paymentError || poError || materialPoError || categoryError) {
      setError(paymentError?.message || poError?.message || materialPoError?.message || categoryError?.message || 'Failed to load payment request workspace.')
      if (!silent) setLoading(false)
      return
    }

    let displayNameMap = new Map()
    const { data: profileRows } = await supabase.from('dir_user_profiles').select('email, display_name')

    displayNameMap = new Map(
      (profileRows || [])
        .filter((item) => String(item.email || '').trim())
        .map((item) => [String(item.email || '').trim().toLowerCase(), String(item.display_name || '').trim()])
    )

    setProfile({
      id: profileRow?.id || '',
      email: user.email?.toLowerCase() || '',
      display_name:
        profileRow?.display_name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || '',
    })
    setRequests(
      (paymentRows || []).map((item) => {
        const normalized = normalizeRequest(item)
        return {
          ...normalized,
          created_by_display_name:
            displayNameMap.get(String(normalized.created_by || '').trim().toLowerCase()) ||
            (String(normalized.created_by || '').trim().toLowerCase() === String(user.email || '').trim().toLowerCase()
              ? String(profileRow?.display_name || '').trim()
              : '') ||
            fallbackDisplayName(normalized.created_by),
          paid_by_display_name:
            displayNameMap.get(String(normalized.paid_by || '').trim().toLowerCase()) ||
            (String(normalized.paid_by || '').trim().toLowerCase() === String(user.email || '').trim().toLowerCase()
              ? String(profileRow?.display_name || '').trim()
              : '') ||
            fallbackDisplayName(normalized.paid_by),
          approved_by_display_name:
            displayNameMap.get(String(normalized.approved_by || '').trim().toLowerCase()) ||
            (String(normalized.approved_by || '').trim().toLowerCase() === String(user.email || '').trim().toLowerCase()
              ? String(profileRow?.display_name || '').trim()
              : '') ||
            fallbackDisplayName(normalized.approved_by),
        }
      })
    )
    setPoOptions(
      (poRows || [])
        .map((item) => ({
          id: String(item.id),
          poNumber: String(item.po_id || '').trim().toUpperCase(),
          supplierName: String(item.supplier_name || '').trim().toUpperCase(),
        }))
        .sort((left, right) => {
          const leftNumber = getPoSortNumber(left.poNumber)
          const rightNumber = getPoSortNumber(right.poNumber)
          if (leftNumber !== rightNumber) return leftNumber - rightNumber
          return left.poNumber.localeCompare(right.poNumber, undefined, { sensitivity: 'base' })
        })
    )
    setMaterialPoOptions(
      (materialPoRows || []).map((item) => ({
        id: String(item.id),
        poNumber: String(item.material_po_number || '').trim().toUpperCase(),
      }))
    )
    setCategories((categoryRows || []).map((item) => ({ id: String(item.id), name: item.name })))
    if (!silent) setLoading(false)
  }, [canReviewAllRequests, selfService])

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])

  useRealtimeRefresh({
    supabase,
    topic: 'finance:arkline-payment',
    onRefresh: () => loadWorkspace({ silent: true }),
    paused: Boolean((!selfService && accessLoading) || showCreateModal || editingRequest || selectedRequest),
    enabled: canView,
  })

  const searchableRequests = useMemo(() => {
    const keyword = search.trim().toUpperCase()
    const today = new Date()
    const paidWindowStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    paidWindowStart.setMonth(paidWindowStart.getMonth() - 1)

    return requests.filter((item) => {
      const matchesKeyword =
        !keyword ||
        [
          item.invoice_number,
          item.po_number,
          item.supplier_name_snapshot,
          item.category_name,
          item.account_name,
          item.bank_name,
          item.account_number,
          item.notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toUpperCase()
          .includes(keyword)

      const filterDate = getRequestDateForFilter(item)
      const withinDefaultPaidWindow =
        !hrgaView ||
        item.status !== 'PAID' ||
        (filterDate ? filterDate >= paidWindowStart : false)

      return matchesKeyword && withinDefaultPaidWindow
    })
  }, [hrgaView, requests, search])

  const filteredRequests = useMemo(
    () => searchableRequests.filter((item) =>
      (statusFilter === 'ALL' || item.status === statusFilter) &&
      (requesterFilter === 'ALL' || item.created_by === requesterFilter)
    ),
    [searchableRequests, statusFilter, requesterFilter]
  )

  const statusOptions = useMemo(() => {
    const available = new Set(
      searchableRequests
        .filter((item) => requesterFilter === 'ALL' || item.created_by === requesterFilter)
        .map((item) => item.status)
    )
    if (statusFilter !== 'ALL') available.add(statusFilter)
    return ['SUBMITTED', 'APPROVED', 'PAID'].filter((status) => available.has(status))
  }, [searchableRequests, requesterFilter, statusFilter])

  const requesterOptions = useMemo(
    () =>
      Array.from(
        searchableRequests.reduce((map, item) => {
          if (statusFilter !== 'ALL' && item.status !== statusFilter) return map
          const requesterKey = String(item.created_by || '').trim().toLowerCase()
          if (!requesterKey) return map
          if (!map.has(requesterKey)) {
            map.set(requesterKey, {
              value: item.created_by,
              label: item.created_by_display_name || fallbackDisplayName(item.created_by),
            })
          }
          return map
        }, new Map(
          requesterFilter === 'ALL' ? [] : requests
            .filter((item) => item.created_by === requesterFilter)
            .slice(0, 1)
            .map((item) => [String(item.created_by || '').trim().toLowerCase(), {
              value: item.created_by,
              label: item.created_by_display_name || fallbackDisplayName(item.created_by),
            }])
        )).values()
      ).sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: 'base' })),
    [requests, searchableRequests, statusFilter, requesterFilter]
  )

  const selectableRequests = useMemo(
    () => filteredRequests.filter((item) => item.status === 'SUBMITTED'),
    [filteredRequests]
  )
  const payableRequests = useMemo(() => filteredRequests.filter((item) => item.status === 'APPROVED'), [filteredRequests])
  const actionableRequests = useMemo(
    () => filteredRequests.filter((item) => item.status === 'SUBMITTED' || item.status === 'APPROVED'),
    [filteredRequests]
  )
  const allSelectableChecked = actionableRequests.length > 0 && actionableRequests.every((item) => selectedRequestIds.includes(item.id))
  const selectedSubmittedCount = selectableRequests.filter((item) => selectedRequestIds.includes(item.id)).length
  const selectedApprovedCount = payableRequests.filter((item) => selectedRequestIds.includes(item.id)).length

  useEffect(() => {
    setSelectedRequestIds((prev) =>
      prev.filter((id) =>
        filteredRequests.some((item) => item.id === id && (item.status === 'SUBMITTED' || item.status === 'APPROVED'))
      )
    )
  }, [filteredRequests])

  const summary = useMemo(
    () => ({
      outstanding: requests
        .filter((item) => item.status !== 'PAID')
        .reduce((sum, item) => sum + Number(item.amount || 0), 0),
    }),
    [requests]
  )

  function closeCreateModal() {
    if (saving) return
    setShowCreateModal(false)
    setDraft(createDraft())
    setEditingRequest(null)
    setExistingDraftAttachments([])
    setRemovedDraftAttachmentIds([])
  }

  function openRequestDetail(item) {
    setSelectedRequest(item)
    setDetailError('')
    setPaymentProofFiles([])
  }

  function closeRequestDetail() {
    if (actionLoading) return
    setSelectedRequest(null)
    setDetailError('')
    setPaymentProofFiles([])
  }

  function openEditRequest(item) {
    setEditingRequest(item)
    setDraft({
      payment_basis: item.payment_basis || 'NON_PO_BASED',
      po_source_type: item.po_source_type || 'GARMENT',
      linked_po_number: String(item.po_number || '').trim().toUpperCase(),
      endorsement_id: item.endorsement_id || '',
      invoice_number: item.invoice_number || '',
      no_invoice_number: false,
      category_id: item.category_id || '',
      amount: formatNumberInput(item.amount || ''),
      notes: item.notes || '',
      account_name: item.account_name || '',
      bank_name: item.bank_name || '',
      account_number: item.account_number || '',
      attachments: [],
    })
    setExistingDraftAttachments(getAttachmentsByKind(item, 'SUBMISSION_ATTACHMENT'))
    setRemovedDraftAttachmentIds([])
    setShowCreateModal(true)
    setSelectedRequest(null)
    setDetailError('')
  }

  function appendDraftFiles(files) {
    setDraft((prev) => ({ ...prev, attachments: [...prev.attachments, ...files] }))
  }

  function removeDraftFile(targetIndex) {
    setDraft((prev) => ({ ...prev, attachments: prev.attachments.filter((_, index) => index !== targetIndex) }))
  }

  function removeExistingDraftAttachment(attachmentId) {
    setExistingDraftAttachments((prev) => prev.filter((item) => item.id !== attachmentId))
    setRemovedDraftAttachmentIds((prev) => [...prev, attachmentId])
  }

  function appendPaymentProofFiles(files) {
    setPaymentProofFiles((prev) => [...prev, ...files])
  }

  function removePaymentProofFile(targetIndex) {
    setPaymentProofFiles((prev) => prev.filter((_, index) => index !== targetIndex))
  }

  async function handleDeletePaymentProofAttachment(attachment) {
    if (!selectedRequest || !canManagePaymentProofOnDetail || !attachment?.id) return

    setActionLoading(true)
    setDetailError('')
    setSuccess('')

    try {
      if (attachment.storage_path) {
        const { error: storageDeleteError } = await supabase.storage
          .from(attachment.storage_bucket || PAYMENT_REQUEST_BUCKET)
          .remove([attachment.storage_path])
        if (storageDeleteError) throw new Error(storageDeleteError.message)
      }

      const { error: attachmentDeleteError } = await supabase.from('arkline_payment_attachments').delete().eq('id', attachment.id)
      if (attachmentDeleteError) throw new Error(attachmentDeleteError.message)

      setSuccess(`Payment proof removed from ${selectedRequest.invoice_number}.`)
      await loadWorkspace({ silent: true })
      await refreshSelectedRequestDetail(selectedRequest.id)
    } catch (deleteError) {
      setDetailError(deleteError.message || 'Failed to delete payment proof.')
    } finally {
      setActionLoading(false)
    }
  }

  function handleNoInvoiceNumberChange(checked) {
    setDraft((prev) => ({ ...prev, no_invoice_number: checked, invoice_number: '' }))
  }

  async function handleCreateRequest() {
    setError('')
    setSuccess('')
    if (saving) return
    if (isKolPayment) {
      if (endorsementLoading || endorsementError) { setError(endorsementError || 'Please wait for endorsement options.'); return }
      if (!draft.endorsement_id) { setError('Choose the endorsement for this KOL/ENDORSE request.'); return }
      const option = endorsementOptions.find(item => item.id === draft.endorsement_id)
      if (!option && !(editingRequest?.endorsement_id === draft.endorsement_id)) { setError('This endorsement is already fully submitted. Refresh the endorsement list.'); return }
      if (option && Number(normalizeDigits(draft.amount)) > Number(option.remaining_amount)) { setError('Amount exceeds the remaining endorsement fee available to submit.'); return }
    }

    if (!profile?.email) {
      setError('Your profile is not ready yet. Please refresh and try again.')
      return
    }

    if (draft.payment_basis === 'PO_BASED' && !draft.linked_po_number) {
      setError(`Choose a ${draft.po_source_type === 'MATERIAL' ? 'material' : 'garment'} PO first for PO based payment.`)
      return
    }

    if ((!draft.no_invoice_number && !String(draft.invoice_number || '').trim()) || !String(draft.amount || '').trim()) {
      setError('Invoice number and payment amount are required.')
      return
    }

    if (!String(draft.category_id || '').trim()) {
      setError('Category is required.')
      return
    }

    if (Number(normalizeDigits(draft.amount)) <= 0) {
      setError('Payment amount must be above zero.')
      return
    }

    if (!String(draft.account_name || '').trim() || !String(draft.bank_name || '').trim() || !String(draft.account_number || '').trim()) {
      setError('Account name, bank name, and account number are required.')
      return
    }

    const selectedPo =
      draft.payment_basis === 'PO_BASED'
        ? draft.po_source_type === 'MATERIAL'
          ? materialPoOptions.find((item) => item.poNumber === draft.linked_po_number)
          : poOptions.find((item) => item.poNumber === draft.linked_po_number)
        : null
    const savedPo = editingRequest?.payment_basis === 'PO_BASED' &&
      editingRequest.po_source_type === draft.po_source_type &&
      String(editingRequest.po_number || '').trim().toUpperCase() === draft.linked_po_number
      ? {
          poNumber: draft.linked_po_number,
          supplierName: editingRequest.supplier_name_snapshot || '',
        }
      : null
    const resolvedPo = selectedPo || savedPo

    if (draft.payment_basis === 'PO_BASED' && !resolvedPo) {
      setError('Selected PO is no longer available. Please choose a PO from the list.')
      return
    }

    setSaving(true)
    const uploadedPaths = []

    try {
        const resolvedInvoiceNumber = !editingRequest && draft.payment_basis === 'NON_PO_BASED' && draft.no_invoice_number ? null : normalizeUppercase(draft.invoice_number).trim()
        const payload = {
        endorsement_id: isKolPayment ? draft.endorsement_id : null,
        payment_basis: draft.payment_basis,
        po_source_type: draft.payment_basis === 'PO_BASED' ? draft.po_source_type : null,
        po_number: draft.payment_basis === 'PO_BASED' ? resolvedPo?.poNumber || null : null,
        supplier_name_snapshot:
          draft.payment_basis === 'PO_BASED'
            ? draft.po_source_type === 'MATERIAL'
              ? resolvedPo?.poNumber || null
              : resolvedPo?.supplierName || null
            : null,
        invoice_number: resolvedInvoiceNumber,
        category_id: Number(draft.category_id),
        amount: Number(normalizeDigits(draft.amount)),
        notes: String(draft.notes || '').trim() || null,
        account_name: normalizeUppercase(draft.account_name).trim(),
        bank_name: normalizeUppercase(draft.bank_name).trim(),
        account_number: normalizeDigits(draft.account_number).trim(),
        status: 'SUBMITTED',
        created_by: profile.email,
      }

      let targetRequest = editingRequest

      if (editingRequest) {
        const { error: updateError } = await supabase.from('arkline_payment').update(payload).eq('id', editingRequest.id)
        if (updateError) throw new Error(updateError.message)

        if (removedDraftAttachmentIds.length) {
          const attachmentsToDelete = (editingRequest.attachments || []).filter((item) => removedDraftAttachmentIds.includes(item.id))
          const storagePathsToDelete = attachmentsToDelete.map((item) => item.storage_path).filter(Boolean)

          if (storagePathsToDelete.length) {
            const { error: storageDeleteError } = await supabase.storage.from(PAYMENT_REQUEST_BUCKET).remove(storagePathsToDelete)
            if (storageDeleteError) throw new Error(storageDeleteError.message)
          }

          const { error: attachmentDeleteError } = await supabase.from('arkline_payment_attachments').delete().in('id', removedDraftAttachmentIds)
          if (attachmentDeleteError) throw new Error(attachmentDeleteError.message)
        }
      } else {
        const { data: insertedRequest, error: insertError } = await supabase
          .from('arkline_payment')
          .insert(payload)
          .select(ARKLINE_PAYMENT_DETAIL_SELECT)
          .single()

        if (insertError) throw new Error(insertError.message)
        targetRequest = insertedRequest
      }

      if (draft.attachments.length && targetRequest) {
        const uploadResult = await uploadRequestFiles({
          request: targetRequest,
          files: draft.attachments,
          uploadedBy: profile.email,
          folder: 'submission',
        })

        uploadedPaths.push(...uploadResult.uploadedPaths)

        const { error: attachmentInsertError } = await supabase.from('arkline_payment_attachments').insert(uploadResult.attachmentRows)
        if (attachmentInsertError) throw new Error(attachmentInsertError.message)
      }

      setSuccess(
        editingRequest
          ? `Payment request ${payload.invoice_number} updated.`
          : `Payment request ${targetRequest?.invoice_number || payload.invoice_number} submitted.`
      )
      setShowCreateModal(false)
      setDraft(createDraft())
      setEditingRequest(null)
      setExistingDraftAttachments([])
      setRemovedDraftAttachmentIds([])
      await loadWorkspace()
    } catch (saveError) {
      if (uploadedPaths.length) {
        await supabase.storage.from(PAYMENT_REQUEST_BUCKET).remove(uploadedPaths)
      }
      setError(saveError.message || 'Failed to submit payment request.')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteRequest(request) {
    if (!request || request.status !== 'SUBMITTED') return

    setActionLoading(true)
    setDetailError('')
    setSuccess('')

    const storagePaths = (request.attachments || []).map((item) => item.storage_path).filter(Boolean)

    try {
      if (storagePaths.length) {
        const { error: storageError } = await supabase.storage.from(PAYMENT_REQUEST_BUCKET).remove(storagePaths)
        if (storageError) throw new Error(storageError.message)
      }

      const { error: deleteError } = await supabase.from('arkline_payment').delete().eq('id', request.id)
      if (deleteError) throw new Error(deleteError.message)

      setSuccess(`Payment request ${request.invoice_number} deleted.`)
      closeRequestDetail()
      await loadWorkspace()
    } catch (deleteError) {
      setDetailError(deleteError.message || 'Failed to delete payment request.')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleApproveRequest(request) {
    if (!canApprove || !request || request.status !== 'SUBMITTED') return

    setActionLoading(true)
    setDetailError('')
    setSuccess('')

    try {
      const { error: updateError } = await supabase
        .from('arkline_payment')
        .update({
          status: 'APPROVED',
          approved_at: new Date().toISOString(),
          approved_by: profile?.email || null,
        })
        .eq('id', request.id)

      if (updateError) throw new Error(updateError.message)

      setSuccess(`Payment request ${request.invoice_number} approved.`)
      closeRequestDetail()
      await loadWorkspace()
    } catch (approveError) {
      setDetailError(approveError.message || 'Failed to approve payment request.')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleApproveSelected() {
    if (!canApprove || !selectedRequestIds.length) return

    setActionLoading(true)
    setError('')
    setSuccess('')

    try {
      const selectedSubmittedIds = filteredRequests
        .filter((item) => item.status === 'SUBMITTED' && selectedRequestIds.includes(item.id))
        .map((item) => item.id)

      if (!selectedSubmittedIds.length) {
        setSelectedRequestIds([])
        return
      }

      const { error: updateError } = await supabase
        .from('arkline_payment')
        .update({
          status: 'APPROVED',
          approved_at: new Date().toISOString(),
          approved_by: profile?.email || null,
        })
        .in('id', selectedSubmittedIds)

      if (updateError) throw new Error(updateError.message)

      setSelectedRequestIds([])
      setSuccess(`${selectedSubmittedIds.length} payment request${selectedSubmittedIds.length > 1 ? 's' : ''} approved.`)
      await loadWorkspace({ silent: true })
    } catch (approveError) {
      setError(approveError.message || 'Failed to approve selected payment requests.')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleMarkPaidSelected() {
    if (!canPay || !selectedRequestIds.length) return

    setActionLoading(true)
    setError('')
    setSuccess('')

    try {
      const selectedApprovedIds = filteredRequests
        .filter((item) => item.status === 'APPROVED' && selectedRequestIds.includes(item.id))
        .map((item) => item.id)

      if (!selectedApprovedIds.length) {
        setSelectedRequestIds([])
        return
      }

      const { error: updateError } = await supabase
        .from('arkline_payment')
        .update({
          status: 'PAID',
          paid_at: new Date().toISOString(),
          paid_by: profile?.email || null,
        })
        .in('id', selectedApprovedIds)

      if (updateError) throw new Error(updateError.message)

      setSelectedRequestIds([])
      setSuccess(`${selectedApprovedIds.length} payment request${selectedApprovedIds.length > 1 ? 's' : ''} marked as paid.`)
      await loadWorkspace({ silent: true })
    } catch (paidError) {
      setError(paidError.message || 'Failed to mark selected payment requests as paid.')
    } finally {
      setActionLoading(false)
    }
  }

  function toggleRequestSelection(requestId) {
    setSelectedRequestIds((prev) => (prev.includes(requestId) ? prev.filter((id) => id !== requestId) : [...prev, requestId]))
  }

  function toggleSelectAll() {
    if (!actionableRequests.length) return
    setSelectedRequestIds((prev) => {
      if (allSelectableChecked) {
        return prev.filter((id) => !actionableRequests.some((item) => item.id === id))
      }

      const next = new Set(prev)
      actionableRequests.forEach((item) => next.add(item.id))
      return Array.from(next)
    })
  }

  const isRequestOwner = useCallback(
    (request) => {
      const currentEmail = String(profile?.email || '').trim().toLowerCase()
      if (!currentEmail) return false
      return String(request?.created_by || '').trim().toLowerCase() === currentEmail
    },
    [profile]
  )

  async function handleUploadPaymentProof(request) {
    if (!request || !paymentProofFiles.length) return

    setActionLoading(true)
    setDetailError('')
    setSuccess('')
    const uploadedPaths = []

    try {
      const uploadResult = await uploadRequestFiles({
        request,
        files: paymentProofFiles,
        uploadedBy: profile?.email || null,
        folder: 'payment-proof',
      })

      uploadedPaths.push(...uploadResult.uploadedPaths)

      const { error: attachmentInsertError } = await supabase.from('arkline_payment_attachments').insert(uploadResult.attachmentRows)
      if (attachmentInsertError) throw new Error(attachmentInsertError.message)

      setPaymentProofFiles([])
      setSuccess(`Payment proof uploaded for ${request.invoice_number}.`)
      await loadWorkspace({ silent: true })
      await refreshSelectedRequestDetail(request.id)
    } catch (uploadError) {
      if (uploadedPaths.length) {
        await supabase.storage.from(PAYMENT_REQUEST_BUCKET).remove(uploadedPaths)
      }
      setDetailError(uploadError.message || 'Failed to upload payment proof.')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleMarkPaid(request) {
    if (!request || request.status !== 'APPROVED') return

    setActionLoading(true)
    setDetailError('')
    setSuccess('')

    const uploadedPaths = []

    try {
      if (paymentProofFiles.length) {
        const uploadResult = await uploadRequestFiles({
          request,
          files: paymentProofFiles,
          uploadedBy: profile?.email || null,
          folder: 'payment-proof',
        })

        uploadedPaths.push(...uploadResult.uploadedPaths)

        const { error: attachmentInsertError } = await supabase.from('arkline_payment_attachments').insert(uploadResult.attachmentRows)
        if (attachmentInsertError) throw new Error(attachmentInsertError.message)
      }

      const { error: updateError } = await supabase
        .from('arkline_payment')
        .update({
          status: 'PAID',
          paid_at: new Date().toISOString(),
          paid_by: profile?.email || null,
        })
        .eq('id', request.id)

      if (updateError) throw new Error(updateError.message)

      setSuccess(`Payment request ${request.invoice_number} marked as paid.`)
      closeRequestDetail()
      await loadWorkspace()
    } catch (paymentError) {
      if (uploadedPaths.length) {
        await supabase.storage.from(PAYMENT_REQUEST_BUCKET).remove(uploadedPaths)
        await supabase.from('arkline_payment_attachments').delete().in('storage_path', uploadedPaths)
      }
      setDetailError(paymentError.message || 'Failed to mark payment request as paid.')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleOpenAttachment(attachment) {
    setDetailError('')

    const { data, error: signedUrlError } = await supabase.storage
      .from(attachment.storage_bucket)
      .createSignedUrl(attachment.storage_path, 300)

    if (signedUrlError) {
      setDetailError(signedUrlError.message)
      return
    }

    if (data?.signedUrl) {
      if (isImageAttachment(attachment)) {
        setImagePreview({ src: data.signedUrl, name: attachment.file_name })
        setImagePreviewZoom(1)
        setImagePreviewTool('zoom-in')
        setImagePreviewOrigin({ x: 50, y: 50 })
        setImagePreviewOffset({ x: 0, y: 0 })
        return
      }

      window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
    }
  }

  function resetImagePreviewState() {
    setImagePreview(null)
    setImagePreviewZoom(1)
    setImagePreviewTool('zoom-in')
    setImagePreviewOrigin({ x: 50, y: 50 })
    setImagePreviewOffset({ x: 0, y: 0 })
    imagePreviewDragRef.current = null
  }

  function handleImagePreviewWrapClick(event) {
    if (imagePreviewTool === 'pan') return

    const bounds = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - bounds.left) / bounds.width) * 100
    const y = ((event.clientY - bounds.top) / bounds.height) * 100

    setImagePreviewOrigin({
      x: Number.isFinite(x) ? x : 50,
      y: Number.isFinite(y) ? y : 50,
    })

    if (imagePreviewTool === 'zoom-in') {
      setImagePreviewZoom((currentZoom) => Math.min(4, Number((currentZoom + 0.35).toFixed(2))))
      return
    }

    setImagePreviewZoom((currentZoom) => {
      const nextZoom = Math.max(1, Number((currentZoom - 0.35).toFixed(2)))
      if (nextZoom === 1) {
        setImagePreviewOffset({ x: 0, y: 0 })
      }
      return nextZoom
    })
  }

  function handleImagePreviewPointerDown(event) {
    if (imagePreviewTool !== 'pan' || imagePreviewZoom <= 1) return

    imagePreviewDragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      offsetX: imagePreviewOffset.x,
      offsetY: imagePreviewOffset.y,
    }

    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function handleImagePreviewPointerMove(event) {
    const dragState = imagePreviewDragRef.current
    if (!dragState || imagePreviewTool !== 'pan' || imagePreviewZoom <= 1) return

    const deltaX = event.clientX - dragState.startX
    const deltaY = event.clientY - dragState.startY

    setImagePreviewOffset({
      x: dragState.offsetX + deltaX,
      y: dragState.offsetY + deltaY,
    })
  }

  function handleImagePreviewPointerUp(event) {
    if (imagePreviewDragRef.current) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    imagePreviewDragRef.current = null
  }

  const canManagePaymentProofOnDetail =
    selectedRequest &&
    ((((selectedRequest.status === 'APPROVED' || selectedRequest.status === 'PAID') && canPay) || isRequestOwner(selectedRequest)))

  return (
    <div className={embedded ? undefined : styles.page}>
      <section className={`${styles.panel} ${styles.panelEmbedded}`.trim()}>
        {showHeader ? (
          <div className={styles.header}>
            <div className={styles.headerCopy}>
              <div className={styles.financialTitleBlock}>
                <p className={styles.eyebrow}>{headerEyebrow}</p>
                <h1 className={styles.title}>{headerTitle}</h1>
              </div>
            </div>

            <div className={styles.headerActionsInline}>
              <div className={styles.searchField}>
                <input
                  className={styles.input}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Invoice, PO, payee, bank, or note"
                />
              </div>
              <div className={styles.filterField}>
                <select className={styles.select} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="ALL">All Status</option>
                  {statusOptions.map((status) => (
                    <option key={status} value={status}>{status.charAt(0) + status.slice(1).toLowerCase()}</option>
                  ))}
                </select>
              </div>
              <div className={styles.filterField}>
                <select className={styles.select} value={requesterFilter} onChange={(event) => setRequesterFilter(event.target.value)}>
                  <option value="ALL">All Requester</option>
                  {requesterOptions.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.headerButtonGroup}>
                {canApprove ? (
                  <button
                    type="button"
                    className={styles.compactApproveButton}
                    onClick={() => void handleApproveSelected()}
                    disabled={actionLoading || !selectedSubmittedCount}
                  >
                    {actionLoading ? 'Saving...' : `Approve${selectedSubmittedCount ? ` (${selectedSubmittedCount})` : ''}`}
                  </button>
                ) : null}
                {canPay ? (
                  <button
                    type="button"
                    className={styles.compactApproveButton}
                    onClick={() => void handleMarkPaidSelected()}
                    disabled={actionLoading || !selectedApprovedCount}
                  >
                    {actionLoading ? 'Saving...' : `Mark as Paid${selectedApprovedCount ? ` (${selectedApprovedCount})` : ''}`}
                  </button>
                ) : null}
                {canSubmit ? (
                  <button type="button" className={styles.compactPrimaryButton} onClick={() => setShowCreateModal(true)}>
                    + New Request
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className={styles.headerActionsInline} style={{ marginBottom: '14px' }}>
            <div className={styles.searchField}>
              <input
                className={styles.input}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Invoice, PO, payee, bank, or note"
              />
            </div>
            <div className={styles.filterField}>
              <select className={styles.select} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="ALL">All Status</option>
                {statusOptions.map((status) => (
                  <option key={status} value={status}>{status.charAt(0) + status.slice(1).toLowerCase()}</option>
                ))}
              </select>
            </div>
            <div className={styles.filterField}>
              <select className={styles.select} value={requesterFilter} onChange={(event) => setRequesterFilter(event.target.value)}>
                <option value="ALL">All Requester</option>
                {requesterOptions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.headerButtonGroup}>
              {canApprove ? (
                <button
                  type="button"
                  className={styles.compactApproveButton}
                  onClick={() => void handleApproveSelected()}
                  disabled={actionLoading || !selectedSubmittedCount}
                >
                  {actionLoading ? 'Saving...' : `Approve${selectedSubmittedCount ? ` (${selectedSubmittedCount})` : ''}`}
                </button>
              ) : null}
              {canPay ? (
                <button
                  type="button"
                  className={styles.compactApproveButton}
                  onClick={() => void handleMarkPaidSelected()}
                  disabled={actionLoading || !selectedApprovedCount}
                >
                  {actionLoading ? 'Saving...' : `Mark as Paid${selectedApprovedCount ? ` (${selectedApprovedCount})` : ''}`}
                </button>
              ) : null}
              {canSubmit ? (
                <button type="button" className={styles.compactPrimaryButton} onClick={() => setShowCreateModal(true)}>
                  + New Request
                </button>
              ) : null}
            </div>
          </div>
        )}

        {error ? <p className={shellStyles.errorText}>{error}</p> : null}
        {success ? <p className={shellStyles.successText}>{success}</p> : null}

        {loading || (!selfService && accessLoading) ? (
          <div className={styles.emptyState}>Loading financial management...</div>
        ) : !canView ? (
          <div className={styles.emptyState}>Your account does not have Arkline financial management access yet.</div>
        ) : (
          <section className={styles.listSection}>
            <div className={styles.columnHead}>
              <div className={styles.outstandingWrap}>
                <span className={styles.outstandingLabel}>Total Outstanding</span>
                <strong className={styles.outstandingValue}>{formatCurrency(summary.outstanding)}</strong>
              </div>
            </div>

            {!filteredRequests.length ? (
              <div className={styles.emptyColumn}>No payment requests match this filter yet.</div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th className={styles.checkboxColumn}>
                        <input
                          type="checkbox"
                          checked={allSelectableChecked}
                          onChange={toggleSelectAll}
                          disabled={!(canApprove || canPay) || !actionableRequests.length}
                          aria-label="Select all actionable requests"
                        />
                      </th>
                      <th>No Invoice</th>
                      <th>Submission Date</th>
                      <th>Submitted By</th>
                      <th>Category</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRequests.map((item) => (
                      <tr key={item.id}>
                        <td className={styles.checkboxColumn}>
                          <input
                            type="checkbox"
                            checked={selectedRequestIds.includes(item.id)}
                            onChange={() => toggleRequestSelection(item.id)}
                            disabled={!(canApprove || canPay) || (item.status !== 'SUBMITTED' && item.status !== 'APPROVED')}
                            aria-label={`Select ${item.invoice_number || 'payment request'}`}
                          />
                        </td>
                        <td>{item.invoice_number || '-'}</td>
                        <td>{formatDateTime(item.created_at)}</td>
                        <td>{item.created_by_display_name || '-'}</td>
                        <td>{item.category_name || '-'}</td>
                        <td className={styles.amountCell}>{formatCurrency(item.amount)}</td>
                        <td>
                          <span
                            className={`${styles.statusPill} ${
                              item.status === 'PAID'
                                ? styles.statusPillPaid
                                : item.status === 'APPROVED'
                                  ? styles.statusPillApproved
                                  : styles.statusPillSubmitted
                            }`.trim()}
                          >
                            {item.status === 'PAID' ? 'Paid' : item.status === 'APPROVED' ? 'Approved' : 'Submitted'}
                          </span>
                        </td>
                        <td>
                          <div className={styles.actionCell}>
                            {item.status === 'SUBMITTED' ? (
                              <>
                                {canApprove ? (
                                  <button
                                    type="button"
                                    className={`${styles.iconButton} ${styles.iconButtonSuccess}`.trim()}
                                    onClick={() => void handleApproveRequest(item)}
                                    title="Approve"
                                  >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <path d="m5 12 4.2 4.2L19 6.5" />
                                  </svg>
                                </button>
                              ) : null}
                              <button type="button" className={styles.iconButton} onClick={() => openRequestDetail(item)} title="View detail">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                              </button>
                                <button type="button" className={styles.iconButton} onClick={() => openEditRequest(item)} title="Edit">
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M12 20h9" />
                                    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                                  </svg>
                                </button>
                                <button type="button" className={`${styles.iconButton} ${styles.iconButtonDanger}`.trim()} onClick={() => void handleDeleteRequest(item)} title="Delete">
                                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M3 6h18" />
                                    <path d="M8 6V4h8v2" />
                                    <path d="M19 6l-1 14H6L5 6" />
                                    <path d="M10 11v6M14 11v6" />
                                  </svg>
                                </button>
                              </>
                            ) : (
                              <button type="button" className={styles.iconButton} onClick={() => openRequestDetail(item)} title="View detail">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </section>

      {showCreateModal ? (
        <div className={shellStyles.modalOverlay} onClick={closeCreateModal}>
          <div className={`${shellStyles.modalCard} ${styles.modalCard}`.trim()} onClick={(event) => event.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <p className={styles.eyebrow}>New Request</p>
                <h2 className={styles.modalTitle}>Payment Request</h2>
              </div>
              <div className={shellStyles.buttonRow}>
                <button type="button" className={styles.primaryButton} onClick={() => void handleCreateRequest()} disabled={saving}>
                  {saving ? 'Submitting...' : 'Submit'}
                </button>
                <button type="button" className={styles.secondaryButton} onClick={closeCreateModal} disabled={saving}>
                  Cancel
                </button>
              </div>
            </div>

            {error ? <p className={shellStyles.errorText}>{error}</p> : null}

            <div className={styles.formGrid}>
              {!hidePaymentBasisSelector ? (
                <div className={styles.field}>
                  <label className={styles.label}>Payment Basis *</label>
                  <select
                    className={styles.select}
                    value={draft.payment_basis}
                    disabled={Boolean(editingRequest?.endorsement_id)}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        payment_basis: event.target.value,
                        po_source_type: 'GARMENT',
                        linked_po_number: '',
                        endorsement_id: '',
                      }))
                    }
                  >
                    <option value="NON_PO_BASED">Non-PO Based</option>
                    <option value="PO_BASED">PO Based</option>
                  </select>
                </div>
              ) : null}

              {draft.payment_basis === 'PO_BASED' ? (
                <>
                  <div className={styles.field}>
                    <label className={styles.label}>PO Type *</label>
                    <select
                      className={styles.select}
                      value={draft.po_source_type}
                      onChange={(event) => setDraft((prev) => ({ ...prev, po_source_type: event.target.value, linked_po_number: '' }))}
                    >
                      <option value="GARMENT">Garment</option>
                      <option value="MATERIAL">Material</option>
                    </select>
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Category *</label>
                    <select
                      className={styles.select}
                      value={draft.category_id}
                      disabled={Boolean(editingRequest?.endorsement_id)}
                      onChange={(event) => setDraft((prev) => ({ ...prev, category_id: event.target.value, endorsement_id: '' }))}
                    >
                      <option value="">Choose category</option>
                      {categories.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : null}

              <div className={`${draft.payment_basis === 'PO_BASED' ? styles.formRowThree : styles.formRowThree} ${styles.fullSpan}`.trim()}>
                {draft.payment_basis === 'PO_BASED' ? (
                  <div className={styles.field}>
                    <label className={styles.label}>{draft.po_source_type === 'MATERIAL' ? 'Material PO *' : 'Garment PO *'}</label>
                    <select
                      className={styles.select}
                      value={draft.linked_po_number}
                      onChange={(event) => setDraft((prev) => ({ ...prev, linked_po_number: event.target.value }))}
                    >
                      <option value="">{draft.po_source_type === 'MATERIAL' ? 'Choose material PO' : 'Choose garment PO'}</option>
                      {draft.linked_po_number && !(draft.po_source_type === 'MATERIAL' ? materialPoOptions : poOptions).some((item) => item.poNumber === draft.linked_po_number) ? (
                        <option value={draft.linked_po_number}>{draft.linked_po_number} (saved PO)</option>
                      ) : null}
                      {(draft.po_source_type === 'MATERIAL' ? materialPoOptions : poOptions).map((item) => (
                        <option key={item.id} value={item.poNumber}>
                          {item.poNumber}
                          {item.supplierName ? ` - ${item.supplierName}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className={styles.field}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
                    <label className={styles.label}>Invoice Number *</label>
                    {!editingRequest && draft.payment_basis === 'NON_PO_BASED' ? (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, color: '#64748b' }}>
                        <input
                          type="checkbox"
                          checked={draft.no_invoice_number}
                          onChange={(event) => {
                            void handleNoInvoiceNumberChange(event.target.checked)
                          }}
                        />
                        No Invoice Number
                      </label>
                    ) : null}
                  </div>
                  <input
                    className={styles.input}
                    value={draft.payment_basis === 'NON_PO_BASED' && draft.no_invoice_number ? 'Auto' : draft.invoice_number}
                    disabled={draft.payment_basis === 'NON_PO_BASED' && draft.no_invoice_number}
                    onChange={(event) => setDraft((prev) => ({ ...prev, invoice_number: normalizeUppercase(event.target.value) }))}
                    placeholder=""
                  />
                </div>

                {draft.payment_basis === 'NON_PO_BASED' ? (
                  <div className={styles.field}>
                    <label className={styles.label}>Category *</label>
                    <select
                      className={styles.select}
                      value={draft.category_id}
                      disabled={Boolean(editingRequest?.endorsement_id)}
                      onChange={(event) => setDraft((prev) => ({ ...prev, category_id: event.target.value, endorsement_id: '' }))}
                    >
                      <option value="">Choose category</option>
                      {categories.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className={styles.field}>
                  <label className={styles.label}>Amount to Pay *</label>
                  <input
                    className={styles.input}
                    inputMode="numeric"
                    value={draft.amount}
                    onChange={(event) => setDraft((prev) => ({ ...prev, amount: formatNumberInput(event.target.value) }))}
                    placeholder="0"
                  />
                </div>
              </div>

              {isKolPayment && <div className={`${styles.field} ${styles.fullSpan}`}>
                <div className={styles.endorsementLabelRow}><label className={styles.label}>Endorsement *</label><button type="button" className={styles.secondaryButton} disabled={endorsementLoading} onClick={() => setEndorsementReload(value => value + 1)}>Refresh</button></div>
                <select className={styles.select} value={draft.endorsement_id} disabled={endorsementLoading || Boolean(editingRequest?.endorsement_id)} onChange={event => setDraft(current => ({ ...current, endorsement_id: event.target.value }))}>
                  <option value="">{endorsementLoading ? 'Loading endorsements...' : 'Choose endorsement with remaining fee'}</option>
                  {draft.endorsement_id && !endorsementOptions.some(option => option.id === draft.endorsement_id) && <option value={draft.endorsement_id}>Saved endorsement</option>}
                  {endorsementOptions.map(option => <option key={option.id} value={option.id}>{option.username} / {option.recipient_name} / {formatDateTime(option.created_at)} / Available {formatCurrency(option.remaining_amount)}</option>)}
                </select>
                {endorsementError && <p className={shellStyles.errorText}>{endorsementError}</p>}
                {!endorsementLoading && !endorsementError && !endorsementOptions.length && <small>No endorsement has a fee balance available to submit.</small>}
                {(() => { const option = endorsementOptions.find(item => item.id === draft.endorsement_id); return option ? <div className={styles.endorsementBudget}><span>Agreed Fee <strong>{formatCurrency(option.endorsement_fee)}</strong></span><span>Already Submitted / Approved / Paid <strong>{formatCurrency(option.reserved_amount)}</strong></span><span>Available to Submit <strong>{formatCurrency(option.remaining_amount)}</strong></span></div> : null })()}
              </div>}

              <div className={`${styles.formRowThree} ${styles.fullSpan}`.trim()}>
                <div className={styles.field}>
                  <label className={styles.label}>Bank Name *</label>
                  <input
                    className={styles.input}
                    value={draft.bank_name}
                    onChange={(event) => setDraft((prev) => ({ ...prev, bank_name: normalizeLettersUppercase(event.target.value) }))}
                    placeholder="Bank"
                  />
                </div>

                <div className={styles.field}>
                  <label className={styles.label}>Account Name *</label>
                  <input
                    className={styles.input}
                    value={draft.account_name}
                    onChange={(event) => setDraft((prev) => ({ ...prev, account_name: normalizeLettersUppercase(event.target.value) }))}
                    placeholder="Account name"
                  />
                </div>

                <div className={styles.field}>
                  <label className={styles.label}>Account Number *</label>
                  <input
                    className={styles.input}
                    inputMode="numeric"
                    value={draft.account_number}
                    onChange={(event) => setDraft((prev) => ({ ...prev, account_number: normalizeDigits(event.target.value) }))}
                    placeholder="Account number"
                  />
                </div>
              </div>

              <div className={styles.field}>
                <label className={styles.label}>Attachment</label>
                <input
                  ref={attachmentInputRef}
                  className={styles.hiddenInput}
                  type="file"
                  multiple
                  onChange={(event) => {
                    appendDraftFiles(Array.from(event.target.files || []))
                    event.target.value = ''
                  }}
                />
                <button type="button" className={styles.attachmentButton} onClick={() => attachmentInputRef.current?.click()}>
                  <span className={styles.attachmentPlus}>+</span>
                  <span>Add Attachment</span>
                </button>
                {existingDraftAttachments.length ? (
                  <div className={styles.fileList}>
                    {existingDraftAttachments.map((attachment) => (
                      <span key={attachment.id} className={styles.fileChip}>
                        <button
                          type="button"
                          className={styles.fileChipLink}
                          onClick={() => void handleOpenAttachment(attachment)}
                          title={attachment.file_name}
                        >
                          {attachment.file_name}
                        </button>
                        <button type="button" className={styles.fileChipRemove} onClick={() => removeExistingDraftAttachment(attachment.id)}>
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                {draft.attachments.length ? (
                  <div className={styles.fileList}>
                    {draft.attachments.map((file, index) => (
                      <span key={`${file.name}-${file.size}-${index}`} className={styles.fileChip}>
                        {file.name}
                        <button type="button" className={styles.fileChipRemove} onClick={() => removeDraftFile(index)}>
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className={`${styles.field} ${styles.fullSpan}`.trim()}>
                <label className={styles.label}>Notes</label>
                <textarea
                  className={styles.textarea}
                  value={draft.notes}
                  onChange={(event) => setDraft((prev) => ({ ...prev, notes: event.target.value }))}
                  placeholder="Add finance context, due date, or supporting notes"
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selectedRequest ? (
        <div className={shellStyles.modalOverlay} onClick={closeRequestDetail}>
          <div
            className={`${shellStyles.modalCard} ${styles.detailModal}`.trim()}
            style={{ width: 'min(96vw, 1560px)', height: 'min(92vh, 1040px)', minHeight: 'min(920px, calc(100vh - 20px))' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.modalHeader}>
              <div>
                <p className={styles.eyebrow}>Payment Request Detail</p>
                <h2 className={styles.modalTitle}>{selectedRequest.invoice_number}</h2>
                <p className={styles.subtitle}>
                  {selectedRequest.payment_basis === 'PO_BASED' ? selectedRequest.po_number || 'PO Based' : 'NON-PO BASED'} • {selectedRequest.supplier_name_snapshot || selectedRequest.account_name}
                </p>
              </div>
              <span
                className={`${styles.statusBadge} ${
                  selectedRequest.status === 'PAID'
                    ? styles.statusPaid
                    : selectedRequest.status === 'APPROVED'
                      ? styles.statusApproved
                      : styles.statusSubmitted
                }`.trim()}
              >
                {selectedRequest.status}
              </span>
            </div>

            <div className={styles.detailModalBody}>
            <div className={styles.detailGrid}>
              <div className={styles.metricCard}>
                <span>Amount</span>
                <strong>{formatCurrency(selectedRequest.amount)}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Category</span>
                <strong>{selectedRequest.category_name || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Account Name</span>
                <strong>{selectedRequest.account_name || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Bank</span>
                <strong>{selectedRequest.bank_name || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Account Number</span>
                <strong>{selectedRequest.account_number || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Submitted By</span>
                <strong>{selectedRequest.created_by_display_name || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Approved By</span>
                <strong>{selectedRequest.approved_by_display_name || '-'}</strong>
              </div>
              <div className={styles.metricCard}>
                <span>Paid By</span>
                <strong>{selectedRequest.paid_by_display_name || '-'}</strong>
              </div>
            </div>

            <div className={styles.detailSection}>
              <h3 className={styles.sectionTitle}>Notes</h3>
              <p className={styles.detailText}>{selectedRequest.notes || 'No notes provided.'}</p>
            </div>

            <div className={styles.detailSection}>
              <h3 className={styles.sectionTitle}>Submission Attachment</h3>
              {getAttachmentsByKind(selectedRequest, 'SUBMISSION_ATTACHMENT').length ? (
                <div className={styles.attachmentList}>
                  {getAttachmentsByKind(selectedRequest, 'SUBMISSION_ATTACHMENT').map((attachment) => (
                    <div key={attachment.id} className={styles.attachmentRow}>
                      <div>
                        <p className={styles.attachmentName}>{attachment.file_name}</p>
                        <p className={styles.attachmentMeta}>{formatDateTime(attachment.created_at)}</p>
                      </div>
                      <div className={styles.attachmentActions}>
                        <button type="button" className={styles.secondaryButton} onClick={() => void handleOpenAttachment(attachment)}>
                          Open
                        </button>
                        {canManagePaymentProofOnDetail ? (
                          <button
                            type="button"
                            className={`${styles.secondaryButton} ${styles.dangerButton}`.trim()}
                            onClick={() => void handleDeletePaymentProofAttachment(attachment)}
                            disabled={actionLoading}
                          >
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyColumn}>No attachment uploaded.</div>
              )}
            </div>

            <div className={styles.detailSection}>
              <h3 className={styles.sectionTitle}>Payment Proof</h3>
              {getAttachmentsByKind(selectedRequest, 'PAYMENT_PROOF').length ? (
                <div className={styles.attachmentList}>
                  {getAttachmentsByKind(selectedRequest, 'PAYMENT_PROOF').map((attachment) => (
                    <div key={attachment.id} className={styles.attachmentRow}>
                      <div>
                        <p className={styles.attachmentName}>{attachment.file_name}</p>
                        <p className={styles.attachmentMeta}>{formatDateTime(attachment.created_at)}</p>
                      </div>
                      <button type="button" className={styles.secondaryButton} onClick={() => void handleOpenAttachment(attachment)}>
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.emptyColumn}>No payment proof uploaded.</div>
              )}
            </div>

            {canManagePaymentProofOnDetail ? (
              <div className={styles.detailSection}>
                <h3 className={styles.sectionTitle}>Add Payment Proof</h3>
                <input
                  ref={paymentProofInputRef}
                  className={styles.hiddenInput}
                  type="file"
                  multiple
                  onChange={(event) => {
                    appendPaymentProofFiles(Array.from(event.target.files || []))
                    event.target.value = ''
                  }}
                />
                <button type="button" className={styles.attachmentButton} onClick={() => paymentProofInputRef.current?.click()}>
                  <span className={styles.attachmentPlus}>+</span>
                  <span>Add Attachment</span>
                </button>
                {paymentProofFiles.length ? (
                  <div className={styles.fileList}>
                    {paymentProofFiles.map((file, index) => (
                      <span key={`${file.name}-${file.size}-${index}`} className={styles.fileChip}>
                        {file.name}
                        <button type="button" className={styles.fileChipRemove} onClick={() => removePaymentProofFile(index)}>
                          &times;
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {detailError ? <p className={shellStyles.errorText}>{detailError}</p> : null}

            <div className={shellStyles.buttonRow}>
              {selectedRequest.status === 'SUBMITTED' ? (
                <button type="button" className={styles.secondaryButton} onClick={() => openEditRequest(selectedRequest)} disabled={actionLoading}>
                  Edit
                </button>
              ) : null}
              {selectedRequest.status === 'SUBMITTED' ? (
                <button type="button" className={styles.secondaryButton} onClick={() => void handleDeleteRequest(selectedRequest)} disabled={actionLoading}>
                  Delete
                </button>
              ) : null}
              {selectedRequest.status === 'SUBMITTED' && canApprove ? (
                <button type="button" className={styles.primaryButton} onClick={() => void handleApproveRequest(selectedRequest)} disabled={actionLoading}>
                  {actionLoading ? 'Saving...' : 'Approve'}
                </button>
              ) : null}
            {paymentProofFiles.length && canManagePaymentProofOnDetail ? (
              <button type="button" className={styles.secondaryButton} onClick={() => void handleUploadPaymentProof(selectedRequest)} disabled={actionLoading}>
                {actionLoading ? 'Saving...' : 'Upload Payment Proof'}
              </button>
            ) : null}
            {selectedRequest.status === 'APPROVED' && canPay ? (
              <button type="button" className={styles.primaryButton} onClick={() => void handleMarkPaid(selectedRequest)} disabled={actionLoading}>
                {actionLoading ? 'Saving...' : 'Mark as Paid'}
              </button>
              ) : null}
              <button type="button" className={styles.secondaryButton} onClick={closeRequestDetail} disabled={actionLoading}>
                Close
              </button>
            </div>
            </div>
          </div>
        </div>
      ) : null}

      {imagePreview ? (
        <div className={shellStyles.modalOverlay} onClick={resetImagePreviewState}>
          <div className={`${shellStyles.modalCard} ${styles.imageModal}`.trim()} onClick={(event) => event.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <p className={styles.eyebrow}>Attachment Preview</p>
                <h2 className={styles.modalTitle}>{imagePreview.name}</h2>
              </div>
            </div>
            <div className={shellStyles.reimbursementPreviewActions}>
              <button
                type="button"
                className={`${styles.secondaryButton} ${imagePreviewTool === 'zoom-out' ? shellStyles.reimbursementPreviewButtonActive : ''}`.trim()}
                onClick={() => setImagePreviewTool('zoom-out')}
              >
                Zoom Out
              </button>
              <button
                type="button"
                className={`${styles.secondaryButton} ${imagePreviewTool === 'pan' ? shellStyles.reimbursementPreviewButtonActive : ''}`.trim()}
                onClick={() => setImagePreviewTool('pan')}
              >
                Pan
              </button>
              <button
                type="button"
                className={`${styles.secondaryButton} ${imagePreviewTool === 'zoom-in' ? shellStyles.reimbursementPreviewButtonActive : ''}`.trim()}
                onClick={() => setImagePreviewTool('zoom-in')}
              >
                Zoom In
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setImagePreviewZoom(1)
                  setImagePreviewOrigin({ x: 50, y: 50 })
                  setImagePreviewOffset({ x: 0, y: 0 })
                  setImagePreviewTool('zoom-in')
                }}
              >
                Reset
              </button>
              <button type="button" className={styles.secondaryButton} onClick={resetImagePreviewState}>
                Close
              </button>
            </div>
            <div
              className={shellStyles.reimbursementImagePreviewWrap}
              onClick={handleImagePreviewWrapClick}
              onPointerDown={handleImagePreviewPointerDown}
              onPointerMove={handleImagePreviewPointerMove}
              onPointerUp={handleImagePreviewPointerUp}
              onPointerCancel={handleImagePreviewPointerUp}
              style={{ cursor: imagePreviewTool === 'pan' && imagePreviewZoom > 1 ? 'grab' : imagePreviewTool === 'zoom-out' ? 'zoom-out' : 'zoom-in' }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imagePreview.src}
                alt={imagePreview.name}
                className={shellStyles.reimbursementImagePreview}
                draggable={false}
                style={{
                  transform: `translate(${imagePreviewOffset.x}px, ${imagePreviewOffset.y}px) scale(${imagePreviewZoom})`,
                  transformOrigin: `${imagePreviewOrigin.x}% ${imagePreviewOrigin.y}%`,
                  cursor: imagePreviewTool === 'pan' && imagePreviewZoom > 1 ? 'grab' : imagePreviewTool === 'zoom-out' ? 'zoom-out' : 'zoom-in',
                }}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

