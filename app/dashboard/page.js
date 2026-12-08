import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  canAccessOperationsCalendar,
  DASHBOARD_SHORTCUT_CODES,
  getAllowedMenus,
  getDashboardShortcutVisibilityCodes,
  getStorageFeatureAccess,
  hasPermission,
} from '@/utils/permissions'
import { loadAccessContext } from '@/utils/access-control'
import { getBirthdayClaimWindow, getJakartaTodayDateString, getUpcomingBirthdayOffset } from '@/utils/birthday-reminders.mjs'
import { getGrnRejectionRemaining } from '@/utils/grn-rejection-remaining.mjs'
import { getPackagingReorderAnnouncement } from '@/utils/packaging-reorder-alerts.mjs'
import RestockShortcutButton from './restock-shortcut-client'
import ItemSearchShortcutButton from './item-search-shortcut-client'
import GrnSummaryCopyButton from './grn-summary-copy-button'
import BirthdayGiftClaimAction from './birthday-gift-claim-action'
import PenaltyPointsShortcutButton from './penalty-points-shortcut-client'
import styles from './dashboard.module.css'

const DAILY_QUOTES = [
  "Take it one step at a time - you're doing better than you think.",
  'Consistency will take you further than motivation ever could.',
  'Not everything needs to be perfect to be meaningful.',
  'Some things fall into place when you stop forcing them.',
  'Do the work, and let the results speak for themselves.',
  'Growth is quiet, but it changes everything.',
  'The right things will stay - the rest will fade.',
  'Progress is built on the days you feel like doing nothing.',
  'A calm mind makes better decisions.',
  "You don't have to rush what's meant to last.",
  'Small progress is still progress.',
  "You don't have to be great to start, but you have to start to be great.",
  'Done is better than perfect. - Selesaikan dulu, sempurnakan belakangan.',
  'Every expert was once a beginner. - Semua orang hebat dulunya berawal dari pemula.',
  'Kalau capek, istirahat. Bukan berhenti.',
  'Jatuh tujuh kali, bangkit delapan kali!',
  'Your mindset determines your outcome.',
  'Bukan seberapa cepat, tapi seberapa konsisten kamu jalan.',
  "Comparison is the thief of joy. - Jangan bandingin progress kamu sama orang lain.",
  "Setiap 'belum bisa' itu artinya 'masih belajar', bukan 'nggak bisa'.",
  'Life is 10% what happens to you and 90% how you react to it.',
  'The best time to plant a tree was 20 years ago. The second best time is now.',
  'You are not behind. You are exactly where you need to be.',
  "Believe you can and you're halfway there.",
  'Takut itu manusiawi. Tapi maju meski takut, itu keberanian.',
  'Yang penting bukan seberapa besar langkahnya, tapi seberapa sering kamu melangkah.',
  'Doubt kills more dreams than failure ever will.',
  'Kamu udah sejauh ini bukan karena kebetulan - kamu emang layak sampai di sini.',
  'Ambisi tanpa tujuan hanya membuat kita berlari lebih cepat ke arah yang belum tentu benar.',
  'Pada akhirnya, bukan seberapa tinggi kita pernah berdiri yang paling berarti, tetapi seberapa banyak hal baik yang berhasil kita bangun.',
  "The more you know, the more you realize how much you don't.",
  "If you never question the way things are done, you'll never discover a better way.",
  'Yang paling berbahaya bukan orang yang tidak tahu, tetapi orang yang merasa sudah tahu segalanya.',
  'Terkadang kita terlalu sibuk mencari solusi, sampai lupa mempertanyakan apa sebenarnya masalah yang ada?',
  'Tidak semua yang sulit itu penting, dan tidak semua yang sederhana itu mudah.',
  'Kalau semua orang berpikir dengan cara yang sama, jangan heran kalau hasilnya selalu sama.',
  "You don't have to win every battle. You just have to make sure you don't lose yourself.",
  'Jangan takut memulai dari nol. Takutlah jika bertahun-tahun berlalu dan kamu masih berada di titik yang sama.',
  'Kalau jalannya tertutup, cari jalan lain. Kalau tidak ada jalan, cari tahu caranya buat jalan.',
]

function formatToday() {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date())
}

function getDailyQuote(email = '') {
  const now = new Date()
  const dateSeed = Number(
    `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`
  )
  const emailSeed = String(email)
    .toLowerCase()
    .split('')
    .reduce((total, char) => total + char.charCodeAt(0), 0)

  return DAILY_QUOTES[(dateSeed + emailSeed) % DAILY_QUOTES.length]
}

function getRestockActions(storageAccess, shortcutVisibility) {
  const actions = []

  if (storageAccess.restockSubmit && shortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.restockRequest)) {
    actions.push({
      href: '/restock-request',
      label: 'Restock Request',
      text: 'Create a new request for restock.',
      tone: 'primary',
    })
  }

  if (storageAccess.restockPicker && shortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.stockReplenishment)) {
    actions.push({
      href: '/take-requests',
      label: 'Stock Replenishment',
      text: 'Pick and complete restock requests.',
      tone: 'secondary',
    })
  }

  if (storageAccess.productLoans && shortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.productLoanRequest)) {
    actions.push({
      href: '/dashboard/storage/overview?mode=loans&action=new-loan',
      label: 'Product Loan Request',
      text: 'Request a product loan from Storage.',
      tone: 'secondary',
    })
  }

  return actions
}

function toProperCase(value = '') {
  return String(value || '')
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function formatDashboardName(value = '') {
  const parts = toProperCase(value).split(' ').filter(Boolean)
  if (parts.length <= 3) {
    return parts.join(' ')
  }

  const visibleParts = parts.slice(0, 2)
  const lastInitial = parts[2]?.charAt(0) || ''
  return `${visibleParts.join(' ')} ${lastInitial}.`.trim()
}

function getBirthDateValue(row = {}) {
  return row.birthdate || null
}

function hasResigned(row = {}) {
  return Boolean(String(row?.resign_date || '').trim())
}

function matchesProfileSnapshot(row = {}, profile = {}) {
  const rowId = String(row?.employee_authenticated_id || row?.authenticated_id || '').trim().toLowerCase()
  const profileId = String(profile?.authenticated_id || profile?.id || '').trim().toLowerCase()
  if (rowId && profileId && rowId === profileId) return true

  const rowEmail = String(row?.employee_email_snapshot || row?.email || '').trim().toLowerCase()
  const profileEmail = String(profile?.email || '').trim().toLowerCase()
  if (rowEmail && profileEmail && rowEmail === profileEmail) return true

  const rowName = String(row?.employee_name_snapshot || '').trim().toLowerCase()
  const profileName = String(profile?.display_name || '').trim().toLowerCase()
  return Boolean(rowName && profileName && rowName === profileName)
}

function isBirthdayRowFromResignedPerson(row = {}, profiles = []) {
  const matchedProfile = (profiles || []).find((profile) => matchesProfileSnapshot(row, profile))
  return Boolean(matchedProfile && hasResigned(matchedProfile))
}

function getUpcomingBirthdayLabel(offset) {
  if (offset === 0) return 'Today'
  return `H-${offset}`
}

function getTodayDateString() {
  return getJakartaTodayDateString()
}

function filterVisibleBirthdayGiftRows(rows) {
  const today = new Date()
  const todayValue = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()

  return (rows || []).filter((item) => {
    const status = String(item?.status || '').toUpperCase()
    if (status === 'SUBMITTED') return true
    if (status !== 'APPROVED') return false

    const approvedAt = new Date(item?.approved_at || '')
    if (Number.isNaN(approvedAt.getTime())) return false
    const expiry = new Date(approvedAt.getFullYear(), approvedAt.getMonth(), approvedAt.getDate())
    expiry.setDate(expiry.getDate() + 3)
    return expiry.getTime() >= todayValue
  })
}

function getBirthdayGiftAnnouncementFilter(now = new Date()) {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  cutoff.setDate(cutoff.getDate() - 3)
  return `status.eq.SUBMITTED,and(status.eq.APPROVED,approved_at.gte.${cutoff.toISOString()})`
}

function sortRowsByRecent(rows) {
  return [...(rows || [])].sort((left, right) => {
    const leftValue = new Date(left?.created_at || 0).getTime()
    const rightValue = new Date(right?.created_at || 0).getTime()
    return rightValue - leftValue
  })
}

function formatNumber(value) {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(value || 0))
}

function cleanSummaryText(value) {
  return String(value || '').trim()
}

function dedupeSummaryParts(parts = []) {
  const seen = new Set()

  return parts.filter((part) => {
    const normalized = cleanSummaryText(part)
    if (!normalized) return false
    const key = normalized.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function getSjComparisonLabel(value) {
  if (value == null) {
    return 'Tidak ada SJ'
  }

  if (Number(value) === 0) {
    return 'sesuai SJ'
  }

  return `${Number(value) > 0 ? '+' : ''}${formatNumber(value)}pcs dari SJ`
}

function withEndingPeriod(value = '') {
  const text = cleanSummaryText(value)
  if (!text) return ''
  return /[.!?]$/.test(text) ? text : `${text}.`
}

function getGradeBreakdownLabel(row = {}, fallback = '') {
  const label = cleanSummaryText(row.pl_name) || dedupeSummaryParts([
    row.model_name,
    row.variant_name || row.variant_label || row.model_color,
  ]).join(' ')

  return label || cleanSummaryText(row.source_variant_code || row.variant_code) || cleanSummaryText(fallback) || 'Grade A item'
}

function buildGradeBreakdownRows(rows = [], fallback = '') {
  const grouped = new Map()

  const list = rows || []
  list.forEach((row) => {
    const qty = Number(row.qty || 0)
    if (qty <= 0) return

    const label = getGradeBreakdownLabel(row, fallback)
    const key = label.toLowerCase()
    const current = grouped.get(key) || { label, qty: 0 }
    current.qty += qty
    grouped.set(key, current)
  })

  return Array.from(grouped.values()).sort((left, right) => left.label.localeCompare(right.label))
}

function splitCategoryPath(value = '') {
  return String(value || '')
    .split('>')
    .map((part) => cleanSummaryText(part))
    .filter(Boolean)
}

function formatCategorySummaryLabel(value = '') {
  const text = cleanSummaryText(value)
  return text ? toProperCase(text) : ''
}

function getGradeACategorySegments(row = {}, fallback = '') {
  const directSegments = [row.category_root, row.sub_category, row.item_type]
    .map((part) => cleanSummaryText(part))
    .filter(Boolean)

  if (directSegments.length) {
    return directSegments.slice(0, 3).map(formatCategorySummaryLabel).filter(Boolean)
  }

  const category = row.product_model?.categories || row.categories || {}
  const directCategoryPath = Array.isArray(row.category_path) ? row.category_path.join(' > ') : row.category_path
  const categorySegments = splitCategoryPath(
    category.full_name || category.category_name || row.full_name || row.category_name || directCategoryPath
  )

  if (categorySegments.length) {
    return categorySegments.slice(0, 3).map(formatCategorySummaryLabel).filter(Boolean)
  }

  return [formatCategorySummaryLabel(fallback || getGradeBreakdownLabel(row, fallback) || 'Uncategorized')]
}

function getGradeASimpleSummaryLabel(row = {}, fallback = '') {
  const [rootLabel = '', subLabel = '', itemTypeLabel = ''] = getGradeACategorySegments(row, fallback)
  const parts = dedupeSummaryParts([itemTypeLabel, subLabel])

  return parts.join(' ') || subLabel || itemTypeLabel || rootLabel || getGradeBreakdownLabel(row, fallback)
}

function buildGradeASimpleSummaryLines(rows = [], fallback = '') {
  const grouped = new Map()

  ;(rows || []).forEach((row) => {
    const qty = Number(row.qty || 0)
    if (qty <= 0) return

    const label = getGradeASimpleSummaryLabel(row, fallback)
    const key = label.toLowerCase()
    const current = grouped.get(key) || { label, qty: 0 }
    current.qty += qty
    grouped.set(key, current)
  })

  return Array.from(grouped.values())
    .sort((left, right) => left.label.localeCompare(right.label))
    .map((item) => ({
      depth: 1,
      label: item.label,
      qty: item.qty,
      text: `${item.label} = ${formatNumber(item.qty)} pcs.`,
    }))
}

function buildRejectCategorySummaryLines(rows = [], fallback = '') {
  return buildGradeASimpleSummaryLines(rows, fallback).map((item) => ({
    ...item,
    text: `${item.label} = ${formatNumber(item.qty)} pcs.`,
  }))
}

function buildGrnSummaryCopyText(selectedInbound, summary, options = {}) {
  if (!selectedInbound || !summary) return ''
  const useGradeACategorySummary = Boolean(options.useGradeACategorySummary)

  const lines = [
    `${selectedInbound.grn_number} - ${summary.supplierName}`,
    summary.productSummary ? withEndingPeriod(summary.productSummary) : '',
    `*Grade A:* ${formatNumber(summary.displayGradeAQty)} pcs.`,
  ]

  if (useGradeACategorySummary && (summary.gradeACategorySummaryLines || []).length) {
    summary.gradeACategorySummaryLines.forEach((item) => {
      lines.push(`${'\t'.repeat(Number(item.depth || 0))}${item.label || item.text} = ${formatNumber(item.qty)} pcs.`)
    })
  } else if ((summary.gradeABreakdownRows || []).length > 1) {
    summary.gradeABreakdownRows.forEach((item) => {
      lines.push(`\t- ${item.label}: ${formatNumber(item.qty)} pcs.`)
    })
  }

  if (summary.displayGradeBQty > 0) {
    lines.push(`*Grade B:* ${formatNumber(summary.displayGradeBQty)} pcs.`)
  }

  if (summary.totalReturQty > 0) {
    lines.push(`*Total Reject:* ${formatNumber(summary.totalReturQty)} pcs.`)

    summary.rejectionRemainingGrades.forEach((item) => {
      lines.push(`\t- Grade ${item.grade}: ${formatNumber(item.qty)} pcs remaining.`)
    })

    if (useGradeACategorySummary && (summary.rejectCategorySummaryLines || []).length) {
      summary.rejectCategorySummaryLines.forEach((item) => {
        lines.push(`${'\t'.repeat(Number(item.depth || 0))}${item.label || item.text} = ${formatNumber(item.qty)} pcs.`)
      })
    } else {
      if (summary.returQcQty > 0) {
        lines.push(`\t- Reject QC: ${formatNumber(summary.returQcQty)} pcs.`)
      }

      if (summary.returPlQty > 0) {
        lines.push(`\t- Reject Packing List: ${formatNumber(summary.returPlQty)} pcs.`)
      }

      if (summary.returBongkarQty > 0) {
        lines.push(`\t- Reject Bongkar: ${formatNumber(summary.returBongkarQty)} pcs.`)
      }
    }
  }

  lines.push(`Total: ${formatNumber(summary.totalSummaryQty)} pcs [${getSjComparisonLabel(summary.sjVarianceQty)}].`)

  return lines.filter(Boolean).join('\n')
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3v3" />
      <path d="M17 3v3" />
      <path d="M4 9h16" />
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 13h.01" />
      <path d="M12 13h.01" />
      <path d="M16 13h.01" />
      <path d="M8 17h.01" />
      <path d="M12 17h.01" />
      <path d="M16 17h.01" />
    </svg>
  )
}

function DeliveryReportIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 4.5h14v15H5z" />
      <path d="M8 15v-3" />
      <path d="M12 15V8" />
      <path d="M16 15v-5" />
      <path d="M8 18h8" />
    </svg>
  )
}

function addGradeTotals(total, row = {}) {
  const grade = String(row.grade || '').toUpperCase()
  const qty = Number(row.qty || 0)

  if (grade === 'A') total.gradeA += qty
  if (grade === 'B') total.gradeB += qty
  if (grade === 'C') total.gradeC += qty
}

async function loadInboundUnloadRowsForDashboard(supabase, inboundId) {
  const relationSelect = `
    id,
    qty,
    brand_id,
    category_id,
    model_name,
    brands:dir_brands!brand_id (
      id,
      brand_name
    ),
    categories:dir_categories!category_id (
      id,
      category_name,
      full_name
    )
  `
  const { data, error } = await fetchAllRows(() =>
    supabase
      .from('inbound_unload')
      .select(`${relationSelect}, variant_name`)
      .eq('inbound_id', inboundId)
  )

  return { data: data || [], error }
}

async function fetchAllRows(buildQuery, pageSize = 1000) {
  const rows = []
  let from = 0

  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) return { data: rows, error }

    rows.push(...(data || []))
    if (!data || data.length < pageSize) break
    from += pageSize
  }

  return { data: rows, error: null }
}

function buildDashboardGrnQuery(supabase) {
  return supabase
    .from('inbound')
    .select('id, grn_number, inbound_date, item_name, total_received_qty, total_claimed_qty, suppliers:dir_suppliers!supplier_id (supplier_name), waiting_returns:warehouse_returns!returns_inbound_id_fkey!inner()')
    .eq('waiting_returns.status', 'waiting')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
}

async function loadAdminGrnSummary(supabase, selectedGrn = '') {
  const { data: inboundRows, error: inboundError } = await fetchAllRows(() => buildDashboardGrnQuery(supabase))

  if (inboundError) {
    return { grnOptions: [], selectedGrn, selectedInbound: null, summary: null, error: inboundError.message }
  }

  let grnOptions = (inboundRows || []).filter((item) => item.grn_number)

  let selectedInbound = selectedGrn
    ? grnOptions.find((item) => item.grn_number === selectedGrn) || null
    : null

  if (selectedGrn && !selectedInbound) {
    const { data: exactInbound, error: exactInboundError } = await buildDashboardGrnQuery(supabase)
      .eq('grn_number', selectedGrn)
      .maybeSingle()

    if (exactInboundError) {
      return { grnOptions, selectedGrn, selectedInbound: null, summary: null, error: exactInboundError.message }
    }

    if (exactInbound?.grn_number) {
      selectedInbound = exactInbound
      grnOptions = [exactInbound, ...grnOptions.filter((item) => item.id !== exactInbound.id)]
    }
  }

  if (!selectedInbound) {
    return { grnOptions, selectedGrn, selectedInbound: null, summary: null, error: '' }
  }

  const [
    { data: unloadRows, error: unloadError },
    { data: qcRows, error: qcError },
    { data: qcConfirmRows, error: qcConfirmError },
    { data: plReceivingRows, error: plReceivingError },
    { data: plBreakdownRows, error: plBreakdownError },
    { data: returnRows, error: returnError },
    { data: sampleBreakdownRows, error: sampleBreakdownError },
    { data: qcSampleRows, error: qcSampleError },
  ] = await Promise.all([
    loadInboundUnloadRowsForDashboard(supabase, selectedInbound.id),
    fetchAllRows(() => supabase
      .from('qc_items')
      .select(`
        id,
        inbound_unload_id,
        allocated_qty,
        status,
        qty_a,
        qty_b,
        qty_c,
        product_model_variant_id,
        model_name,
        variant_name,
        inbound_unload:inbound_unload_id (
          id,
          brand_id,
          category_id,
          product_model_variant_id,
          model_name,
          variant_name,
          is_sample,
          is_product_temporary
        ),
        product_model:product_model_id (
          brand_id,
          category_id
        )
      `)
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('qc_confirm')
      .select('id, qty, grade, source_grade, adjustment_type, is_adjustment, brand_id, category_id, product_model_variant_id, source_variant_code, model_name, variant_name')
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('pl_receiving')
      .select('id, received_qty')
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('pl_size_breakdown')
      .select(`
        qty,
        pl_name,
        model_name,
        variant_name,
        source_variant_code,
        product_model:product_model_id (
          id,
          categories:dir_categories!category_id (
            id,
            category_name,
            full_name
          )
        )
      `)
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('warehouse_returns')
      .select(`
        id,
        qty,
        source_phase,
        grade,
        is_adjustment,
        adjustment_type,
        brand_id,
        category_id,
        product_model_variant_id,
        model_name,
        variant_name,
        source_variant_code,
        categories:dir_categories!category_id (
          id,
          category_name,
          full_name
        ),
        product_model:product_model_id (
          id,
          categories:dir_categories!category_id (
            id,
            category_name,
            full_name
          )
        )
      `)
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('inbound_sample_model_breakdowns')
      .select('id, inbound_unload_id, resolution_status, brand_id, category_id, product_model_variant_id, model_name, variant_name')
      .eq('inbound_id', selectedInbound.id)),
    fetchAllRows(() => supabase
      .from('qc_sample_breakdowns')
      .select('qc_item_id, sample_breakdown_id, qty_b, qty_c, qc_item:qc_item_id!inner(inbound_id, status)')
      .eq('qc_item.inbound_id', selectedInbound.id)
      .eq('qc_item.status', 'done')),
  ])

  const firstError = unloadError || qcError || qcConfirmError || plReceivingError || plBreakdownError || returnError || sampleBreakdownError || qcSampleError
  if (firstError) {
    return { grnOptions, selectedGrn, selectedInbound, summary: null, error: firstError.message }
  }

  const totalReceivingQty = Number(selectedInbound.total_received_qty || 0)
  const totalUnloadQty = (unloadRows || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const totalAllocatedQty = (qcRows || []).reduce((sum, item) => sum + Number(item.allocated_qty || 0), 0)
  const totalQcIn = (qcRows || []).reduce(
    (sum, item) => sum + Number(item.qty_a || 0) + Number(item.qty_b || 0) + Number(item.qty_c || 0),
    0
  )
  const totalQcConfirm = (qcConfirmRows || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const plReceivingQty = (plReceivingRows || []).reduce((sum, item) => sum + Number(item.received_qty || 0), 0)
  const plBreakdownQty = (plBreakdownRows || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const qcConfirmGradeAQty = (qcConfirmRows || [])
    .filter((item) => String(item.grade || '').trim().toUpperCase() === 'A')
    .reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const qcConfirmGradeBQty = (qcConfirmRows || [])
    .filter((item) => String(item.grade || '').trim().toUpperCase() === 'B')
    .reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const returBongkarQty = (returnRows || [])
    .filter((item) => ['inbound', 'bongkar'].includes(String(item.source_phase || '').trim().toLowerCase()))
    .reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const returQcQty = (returnRows || [])
    .filter((item) => String(item.source_phase || '').trim().toLowerCase() === 'qc')
    .reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const returPlQty = (returnRows || [])
    .filter((item) => ['packing list', 'packing_list'].includes(String(item.source_phase || '').trim().toLowerCase()))
    .reduce((sum, item) => sum + Number(item.qty || 0), 0)
  const rejectionRemaining = getGrnRejectionRemaining({
    qcRows,
    qcSampleRows,
    sampleBreakdownRows,
    qcConfirmRows,
    returnRows,
  })
  const rejectionRemainingQty = rejectionRemaining.total
  const rejectionRemainingGrades = ['A', 'B', 'C']
    .filter((grade) => rejectionRemaining.byGrade[grade] > 0)
    .map((grade) => ({ grade, qty: rejectionRemaining.byGrade[grade] }))
  const totalReturQty = returBongkarQty + returQcQty + returPlQty + rejectionRemainingQty
  const totalQcProcessedQty = totalQcConfirm + returQcQty
  const displayGradeAQty = plBreakdownQty
  const displayGradeBQty = qcConfirmGradeBQty
  const totalSummaryQty = displayGradeAQty + totalReturQty
  const sjQty = selectedInbound.total_claimed_qty == null ? null : Number(selectedInbound.total_claimed_qty || 0)
  const sjVarianceQty = sjQty == null ? null : totalSummaryQty - sjQty
  const supplierName = selectedInbound.suppliers?.supplier_name || '-'
  const itemName = cleanSummaryText(selectedInbound.item_name)
  const fallbackItemName = cleanSummaryText((unloadRows || [])[0]?.model_name)
  const productSummary = itemName || fallbackItemName
  const gradeABreakdownRows = buildGradeBreakdownRows(plBreakdownRows, productSummary)
  const gradeACategorySummaryLines = buildGradeASimpleSummaryLines(plBreakdownRows, productSummary)
  const rejectCategorySummaryLines = buildRejectCategorySummaryLines(returnRows, productSummary)

  return {
    grnOptions,
    selectedGrn,
    selectedInbound,
    summary: {
      totalReceivingQty,
      totalUnloadQty,
      totalAllocatedQty,
      totalQcIn,
      totalQcConfirm,
      totalQcProcessedQty,
      plReceivingQty,
      plBreakdownQty,
      displayGradeAQty,
      displayGradeBQty,
      qcConfirmGradeAQty,
      returBongkarQty,
      returQcQty,
      returPlQty,
      rejectionRemainingQty,
      rejectionRemainingGrades,
      totalReturQty,
      totalSummaryQty,
      sjQty,
      sjVarianceQty,
      supplierName,
      productSummary,
      gradeABreakdownRows,
      gradeACategorySummaryLines,
      rejectCategorySummaryLines,
    },
    error: '',
  }
}

function AdminGrnSummaryCard({
  grnOptions = [],
  selectedGrn = '',
  selectedInbound = null,
  summary = null,
  error = '',
  useGradeACategorySummary = false,
}) {
  const copyText = buildGrnSummaryCopyText(selectedInbound, summary, { useGradeACategorySummary })

  return (
    <section className={styles.sectionCard}>
      <div className={styles.grnSummaryTopRow}>
        <h2 className={styles.grnSummaryTitle}>GRN Summary</h2>
        <form className={styles.grnSummaryInlineForm} method="get">
          <label className={styles.grnSummaryInlineField}>
            <input
              name="grn"
              list="dashboard-grn-options"
              defaultValue={selectedGrn}
              className={styles.grnSummaryInput}
              placeholder="Select GRN number"
            />
            <datalist id="dashboard-grn-options">
              {grnOptions.map((item) => (
                <option key={item.id} value={item.grn_number} />
              ))}
            </datalist>
          </label>
          <label className={styles.grnSummaryToggle}>
            <input
              type="checkbox"
              name="gradeASummary"
              value="category"
              defaultChecked={useGradeACategorySummary}
            />
            <span>Summary</span>
          </label>
          <button type="submit" className={styles.grnSummaryIconButton} aria-label="Show summary" title="Show summary">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>
        </form>
      </div>

      {error ? <p className={styles.grnSummaryError}>{error}</p> : null}

      {!selectedGrn ? (
        <div className={styles.grnSummaryEmpty}>Choose a GRN number to show the operational summary.</div>
      ) : !selectedInbound ? (
        <div className={styles.grnSummaryEmpty}>No matching GRN found.</div>
      ) : summary ? (
        <>
          <div className={styles.grnSummaryMeta}>
            <strong>{selectedInbound.grn_number}</strong>
            <span>{summary.supplierName}</span>
          </div>
          <div className={styles.grnMetricGrid}>
            <div className={styles.grnMetricCard}>
              <span>Inbound</span>
              <strong>{formatNumber(summary.totalUnloadQty)}</strong>
              <small>
                Total Receiving Qty {formatNumber(summary.totalReceivingQty)}<br />
                Total Unload Qty {formatNumber(summary.totalUnloadQty)}
              </small>
            </div>
            <div className={styles.grnMetricCard}>
              <span>QC</span>
              <strong>{formatNumber(summary.totalQcProcessedQty)}</strong>
              <small>
                Total Allocated {formatNumber(summary.totalAllocatedQty)}<br />
                QC Confirm {formatNumber(summary.totalQcConfirm)}<br />
                Reject QC {formatNumber(summary.returQcQty)}
                {summary.rejectionRemainingQty > 0 ? (
                  <>
                    <br /><span className={styles.grnPendingText}>Rejection Grade Remaining {formatNumber(summary.rejectionRemainingQty)}</span>
                  </>
                ) : null}
              </small>
            </div>
            <div className={styles.grnMetricCard}>
              <span>Packing List</span>
              <strong>{formatNumber(summary.plBreakdownQty)}</strong>
              <small>
                PL Receiving {formatNumber(summary.plReceivingQty)}<br />
                PL Breakdown {formatNumber(summary.plBreakdownQty)}
              </small>
            </div>
            <div className={`${styles.grnMetricCard} ${summary.rejectionRemainingQty > 0 ? styles.grnMetricCardPending : ''}`}>
              <span>Retur</span>
              <strong>{formatNumber(summary.totalReturQty)}</strong>
              <small>
                Retur Bongkar {formatNumber(summary.returBongkarQty)}<br />
                Retur QC {formatNumber(summary.returQcQty)}<br />
                Retur Packing List {formatNumber(summary.returPlQty)}
                {summary.rejectionRemainingQty > 0 ? (
                  <>
                    <br /><span className={styles.grnPendingText}>Pending Rejection Grade {formatNumber(summary.rejectionRemainingQty)}</span>
                  </>
                ) : null}
              </small>
            </div>
          </div>
          <div className={styles.grnSummaryDetailCard}>
            <div className={styles.grnSummaryDetailHeader}>
              <strong className={styles.grnSummaryDetailTitle}>
                {selectedInbound.grn_number} - {summary.supplierName}
              </strong>
              <GrnSummaryCopyButton text={copyText} />
            </div>
            <div className={styles.grnSummaryNarrative}>
              {summary.productSummary ? <p>{withEndingPeriod(summary.productSummary)}</p> : null}
              <p className={styles.grnSummaryStrongLine}>Grade A: {formatNumber(summary.displayGradeAQty)} pcs.</p>
              {useGradeACategorySummary && (summary.gradeACategorySummaryLines || []).length ? (
                <div className={styles.grnSummaryCategoryTree}>
                  {summary.gradeACategorySummaryLines.map((item, index) => (
                    <p
                      key={`${item.depth}-${item.text}-${index}`}
                      className={styles[`grnSummaryTreeDepth${Math.min(Number(item.depth || 0), 2)}`]}
                    >
                      {item.label || item.text} = {formatNumber(item.qty)} pcs.
                    </p>
                  ))}
                </div>
              ) : (summary.gradeABreakdownRows || []).length > 1 ? (
                <div className={styles.grnSummarySubLines}>
                  {summary.gradeABreakdownRows.map((item) => (
                    <p key={item.label}>- {item.label}: {formatNumber(item.qty)} pcs.</p>
                  ))}
                </div>
              ) : null}
              {summary.displayGradeBQty > 0 ? (
                <p className={styles.grnSummaryStrongLine}>Grade B: {formatNumber(summary.displayGradeBQty)} pcs.</p>
              ) : null}
              {summary.totalReturQty > 0 ? (
                <div className={styles.grnSummaryRejectBlock}>
                  <p className={styles.grnSummaryStrongLine}>Total Reject: {formatNumber(summary.totalReturQty)} pcs.</p>
                  {summary.rejectionRemainingGrades.length ? (
                    <div className={styles.grnSummarySubLines}>
                      {summary.rejectionRemainingGrades.map((item) => (
                        <p key={item.grade} className={styles.grnPendingText}>- Grade {item.grade}: {formatNumber(item.qty)} pcs remaining.</p>
                      ))}
                    </div>
                  ) : null}
                  {useGradeACategorySummary && (summary.rejectCategorySummaryLines || []).length ? (
                    <div className={styles.grnSummaryCategoryTree}>
                      {summary.rejectCategorySummaryLines.map((item, index) => (
                        <p
                          key={`reject-${item.depth}-${item.text}-${index}`}
                          className={styles[`grnSummaryTreeDepth${Math.min(Number(item.depth || 0), 2)}`]}
                        >
                          {item.label || item.text} = {formatNumber(item.qty)} pcs.
                        </p>
                      ))}
                    </div>
                  ) : (
                    <div className={styles.grnSummarySubLines}>
                      {summary.returQcQty > 0 ? <p>- Reject QC: {formatNumber(summary.returQcQty)} pcs.</p> : null}
                      {summary.returPlQty > 0 ? <p>- Reject Packing List: {formatNumber(summary.returPlQty)} pcs.</p> : null}
                      {summary.returBongkarQty > 0 ? <p>- Reject Bongkar: {formatNumber(summary.returBongkarQty)} pcs.</p> : null}
                    </div>
                  )}
                </div>
              ) : null}
              <p>Total: {formatNumber(summary.totalSummaryQty)} pcs [{getSjComparisonLabel(summary.sjVarianceQty)}].</p>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}

export default async function DashboardPage({ searchParams }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  const { profile, role, permissions, isAdmin } = await loadAccessContext(supabase, user, 'role, display_name')
  if (role === 'external') {
    redirect('/dashboard/arkline/progress-overview')
  }

  const menus = getAllowedMenus(role, permissions, isAdmin)
  const storageAccess = getStorageFeatureAccess(role, permissions, isAdmin)
  const dashboardShortcutVisibility = new Set(getDashboardShortcutVisibilityCodes(role, permissions, isAdmin))
  const restockActions = getRestockActions(storageAccess, dashboardShortcutVisibility)

  const rawUserLabel =
    profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Team'
  const userLabel = formatDashboardName(rawUserLabel)
  const quoteOfTheDay = getDailyQuote(user.email)
  const todayDate = getTodayDateString()
  const params = await searchParams
  const selectedGrn = String(params?.grn || '').trim()
  const useGradeACategorySummary = String(params?.gradeASummary || '').trim().toLowerCase() === 'category'
  const showOperationsCalendarButton =
    canAccessOperationsCalendar(role, permissions, isAdmin)
    && dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.operationsCalendar)
  const showDeliveryReportButton =
    hasPermission(permissions, 'delivery_report.view', isAdmin)
    && dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.deliveryReport)
  const showPenaltyPointsButton =
    hasPermission(permissions, 'hrga.penalty_points.view', isAdmin)
    && dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.penaltyPoints)
  const canAddPenaltyPoints = hasPermission(permissions, 'hrga.penalty_points.add', isAdmin)
  const showBirthdayGiftRequestAnnouncements = isAdmin || role === 'leader' || role === 'warehouse_leader' || role === 'mob_cs'

  const adminSupabase = createAdminClient()
  const packagingReorderResult = isAdmin || role === 'leader' || role === 'warehouse_leader'
    ? await Promise.all([
        adminSupabase.from('packaging_items').select('id,name,unit,qty,reorder_point_qty,coverage_days,active').eq('active', true),
        supabase.rpc('packaging_outbound_30d'),
      ])
    : null
  const packagingReorderAnnouncement = packagingReorderResult
    && !packagingReorderResult[0].error && !packagingReorderResult[1].error
    ? getPackagingReorderAnnouncement(packagingReorderResult[0].data, packagingReorderResult[1].data)
    : null
  if (packagingReorderAnnouncement && role === 'leader' && !storageAccess.location) {
    packagingReorderAnnouncement.href = null
  }
  const stockOpnameResult = storageAccess.stockOpname
    ? await supabase.rpc('stock_opname_summaries', { p_limit: 30 })
    : null
  const stockOpnameAnnouncements = stockOpnameResult && !stockOpnameResult.error
    ? (stockOpnameResult.data || [])
        .filter((item) => ['IN_PROGRESS', 'REVIEW'].includes(item.status)
          || (item.status === 'POSTED' && item.posted_at && getJakartaTodayDateString(new Date(item.posted_at)) === todayDate))
        .map((item) => ({
          id: `stock-opname-${item.id}`,
          title: `Arkline SO-${String(item.id).padStart(5, '0')} · ${item.scope}`,
          message: item.status === 'POSTED'
            ? `Posted today. ${item.difference_items} differing item(s); +${item.added_qty} / -${item.removed_qty} pcs.`
            : `${item.completed_locations}/${item.location_count} locations (${item.location_count ? Math.round(item.completed_locations / item.location_count * 100) : 0}%) · ${item.counted_items}/${item.item_count} items counted. Current difference: +${item.added_qty} / -${item.removed_qty} pcs.`,
          dateLabel: item.status === 'POSTED' ? 'Stock Opname Posted' : 'Stock Opname In Progress',
          href: '/dashboard/storage/overview?mode=stock-opname',
          linkLabel: 'View Stock Opname',
        }))
    : []
  const { data: announcementRows } = await adminSupabase
    .from('dir_user_profiles')
    .select('id, authenticated_id, display_name, email, birthdate, resign_date, "group", role')
  let birthdayGiftRequestRows = []
  if (showBirthdayGiftRequestAnnouncements) {
    try {
      const { data } = await adminSupabase
        .from('hrga_birthday_gift')
        .select('id, status, approved_at, request_date, created_at, employee_authenticated_id, employee_name_snapshot, employee_email_snapshot, item_name, size')
        .or(getBirthdayGiftAnnouncementFilter())
      birthdayGiftRequestRows = data || []
    } catch {
      birthdayGiftRequestRows = []
    }
  }
  const { data: broadcastRows, error: broadcastError } = await supabase
    .from('hrd_announcement')
    .select('id, title, message, start_date, end_date, is_active')
    .eq('is_active', true)
    .lte('start_date', todayDate)
    .gte('end_date', todayDate)
    .order('start_date', { ascending: false })

  const activeBroadcasts = (broadcastError ? [] : broadcastRows || []).map((item) => ({
    id: item.id,
    title: item.title || 'Announcement',
    message: item.message || '',
    dateLabel:
      item.start_date && item.end_date
        ? item.start_date === item.end_date
          ? item.start_date
          : `${item.start_date} to ${item.end_date}`
        : 'Active now',
  }))
  const birthdayGiftAnnouncements = filterVisibleBirthdayGiftRows(sortRowsByRecent(birthdayGiftRequestRows || []))
    .filter((item) => !isBirthdayRowFromResignedPerson(item, announcementRows || []))
    .map((item) => {
    const status = String(item.status || 'SUBMITTED').toUpperCase()
    const name = formatDashboardName(item.employee_name_snapshot || item.employee_email_snapshot || 'Team')
    const itemName = String(item.item_name || 'Birthday gift').trim()
    const sizeLabel = item.size ? ` • Size ${item.size}` : ''

    return {
      id: `birthday-gift-${item.id}`,
      title: `${name} - Birthday Gift`,
      message: `${itemName}${sizeLabel}`,
      dateLabel: status === 'APPROVED' ? 'Birthday gift approved' : 'Birthday gift request',
    }
  })
  const birthdayReminderAnnouncements = (announcementRows || [])
    .filter((person) => !hasResigned(person))
    .map((person) => {
      const offset = getUpcomingBirthdayOffset(getBirthDateValue(person))
      if (offset == null || offset < 0 || offset > 3) {
        return null
      }

      return {
        id: `birthday-reminder-${person.id}-${offset}`,
        title: offset === 0 ? formatDashboardName(person.display_name || person.email || 'Team') : `Poke ${formatDashboardName(person.display_name || person.email || 'Team')}`,
        message:
          offset === 0
            ? 'Terima kasih telah ada. Semoga kamu selalu bersinar terang. Selamat ulang tahun!'
            : `${getUpcomingBirthdayLabel(offset)} birthday reminder from People Directory.`,
        dateLabel: offset === 0 ? 'Happy Birthday' : 'Celebrating Soon',
        offset,
      }
    })
    .filter(Boolean)
    .sort((left, right) => left.offset - right.offset || left.title.localeCompare(right.title))
  const currentPerson = (announcementRows || []).find((person) => person.authenticated_id === user.id) ||
    (announcementRows || []).find((person) => person.email && person.email.toLowerCase() === user.email?.toLowerCase())
  const claimWindow = currentPerson && !hasResigned(currentPerson)
    ? getBirthdayClaimWindow(getBirthDateValue(currentPerson))
    : null
  const ownGiftResult = claimWindow?.isOpen
    ? await supabase
        .from('hrga_birthday_gift')
        .select('id')
        .eq('employee_authenticated_id', user.id)
        .gte('request_date', claimWindow.birthday)
        .lte('request_date', claimWindow.windowEnd)
        .limit(1)
    : null
  const birthdayClaimReminder = ownGiftResult && !ownGiftResult.error && !ownGiftResult.data?.length
    ? [{
        id: `birthday-gift-unclaimed-${user.id}`,
        title: 'Your birthday gift is ready',
        message: `You have not claimed your birthday gift yet. Claim it in MyARKLIFE by ${claimWindow.windowEnd}.`,
        dateLabel: 'Birthday Gift Unclaimed',
        canClaimGift: true,
      }]
    : []
  const newsAnnouncements = [
    ...stockOpnameAnnouncements,
    ...(packagingReorderAnnouncement ? [packagingReorderAnnouncement] : []),
    ...activeBroadcasts, ...birthdayClaimReminder, ...birthdayGiftAnnouncements, ...birthdayReminderAnnouncements,
  ]

  const showMyArklifeButton =
    menus.myArklife && dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.myArklife)
  const adminGrnSummary = isAdmin ? await loadAdminGrnSummary(supabase, selectedGrn) : null

  if (!isAdmin) {
    return (
      <div className={styles.dashboardShell}>
        <section className={styles.heroCard}>
          <div className={styles.heroCopy}>
            <div className={styles.heroTopBar}>
              <span className={styles.heroKicker}>{formatToday()}</span>
              <div className={styles.heroQuickActions}>
                {dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.search) ? <ItemSearchShortcutButton /> : null}
                <RestockShortcutButton actions={restockActions} />
                {showPenaltyPointsButton ? (
                  <PenaltyPointsShortcutButton
                    people={announcementRows || []}
                    canAdd={canAddPenaltyPoints}
                  />
                ) : null}
                {showDeliveryReportButton ? (
                  <Link href="/dashboard/delivery-report" className={styles.heroProfileLink} aria-label="Open Delivery Report" title="Delivery Report">
                    <DeliveryReportIcon />
                  </Link>
                ) : null}
                {showOperationsCalendarButton ? (
                  <Link href="/operations-calendar" className={styles.heroProfileLink} aria-label="Open Operations Calendar">
                    <span className={styles.heroActionIcon}>
                      <CalendarIcon />
                    </span>
                  </Link>
                ) : null}
                {showMyArklifeButton ? (
                  <Link href={menus.myArklifeHref} className={styles.heroProfileLink} aria-label="Open MyARKLIFE">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 21a8 8 0 0 0-16 0" />
                      <circle cx="12" cy="8" r="4" />
                    </svg>
                  </Link>
                ) : null}
              </div>
            </div>
            <h1 className={styles.heroTitle}>Hello {userLabel}!</h1>
            <p className={styles.heroSupport}>Glad to have you back.</p>
            <p className={styles.heroQuote}>&ldquo;{quoteOfTheDay}&rdquo;</p>
          </div>
        </section>
        <section className={`${styles.sectionCard} ${styles.compactCard}`}>
          <p className={styles.sectionKicker}>News &amp; Updates</p>

          <div className={styles.insightStack}>
            {newsAnnouncements.length ? (
              newsAnnouncements.map((item) => (
                <div key={item.id} className={`${styles.insightCard} ${item.id === 'packaging-reorder-alert' ? styles.reorderInsight : ''}`}>
                  <span className={styles.insightLabel}>{item.dateLabel}</span>
                  <strong
                    className={styles.insightValue}
                    style={{ fontSize: '22px', lineHeight: 1.2, textTransform: 'none' }}
                  >
                    {item.title}
                  </strong>
                  <p className={styles.insightNote}>{item.message || 'No Announcement'}</p>
                  {item.href ? <Link href={item.href} className={styles.insightLink}>{item.linkLabel || 'View Packaging Supplies'}</Link> : null}
                  {item.canClaimGift ? <BirthdayGiftClaimAction /> : null}
                </div>
              ))
            ) : (
              <div className={styles.insightCard}>
                <strong className={styles.insightValue}>No Announcement</strong>
                <span className={styles.insightLabel}>Today</span>
                <p className={styles.insightNote}>No Announcement</p>
              </div>
            )}
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className={styles.dashboardShell}>
      <section className={styles.heroCard}>
        <div className={styles.heroCopy}>
          <div className={styles.heroTopBar}>
            <span className={styles.heroKicker}>{formatToday()}</span>
            <div className={styles.heroQuickActions}>
              {dashboardShortcutVisibility.has(DASHBOARD_SHORTCUT_CODES.search) ? <ItemSearchShortcutButton /> : null}
              <RestockShortcutButton actions={restockActions} />
              {showPenaltyPointsButton ? (
                <PenaltyPointsShortcutButton
                  people={announcementRows || []}
                  canAdd={canAddPenaltyPoints}
                />
              ) : null}
              {showDeliveryReportButton ? (
                <Link href="/dashboard/delivery-report" className={styles.heroProfileLink} aria-label="Open Delivery Report" title="Delivery Report">
                  <DeliveryReportIcon />
                </Link>
              ) : null}
              {showOperationsCalendarButton ? (
                <Link href="/operations-calendar" className={styles.heroProfileLink} aria-label="Open Operations Calendar">
                  <span className={styles.heroActionIcon}>
                    <CalendarIcon />
                  </span>
                </Link>
              ) : null}
              {showMyArklifeButton ? (
                <Link href={menus.myArklifeHref} className={styles.heroProfileLink} aria-label="Open MyARKLIFE">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M20 21a8 8 0 0 0-16 0" />
                    <circle cx="12" cy="8" r="4" />
                  </svg>
                </Link>
              ) : null}
            </div>
          </div>
          <h1 className={styles.heroTitle}>Hello {userLabel}!</h1>
          <p className={styles.heroSupport}>Glad to have you back.</p>
          <p className={styles.heroQuote}>&ldquo;{quoteOfTheDay}&rdquo;</p>
        </div>
      </section>

      <div className={styles.contentGrid}>
        <div className={styles.fullColumn}>
          <section className={`${styles.sectionCard} ${styles.compactCard}`}>
            <p className={styles.sectionKicker}>News &amp; Updates</p>

            <div className={styles.insightStack}>
              {newsAnnouncements.length ? (
                newsAnnouncements.map((item) => (
                  <div key={item.id} className={`${styles.insightCard} ${item.id === 'packaging-reorder-alert' ? styles.reorderInsight : ''}`}>
                    <span className={styles.insightLabel}>{item.dateLabel}</span>
                    <strong
                      className={styles.insightValue}
                      style={{ fontSize: '22px', lineHeight: 1.2, textTransform: 'none' }}
                    >
                      {item.title}
                    </strong>
                    <p className={styles.insightNote}>{item.message || 'No Announcement'}</p>
                    {item.href ? <Link href={item.href} className={styles.insightLink}>{item.linkLabel || 'View Packaging Supplies'}</Link> : null}
                    {item.canClaimGift ? <BirthdayGiftClaimAction /> : null}
                  </div>
                ))
              ) : (
                <div className={styles.insightCard}>
                  <strong className={styles.insightValue}>No Announcement</strong>
                  <span className={styles.insightLabel}>Today</span>
                  <p className={styles.insightNote}>No Announcement</p>
                </div>
              )}
            </div>
          </section>

          <AdminGrnSummaryCard
            grnOptions={adminGrnSummary?.grnOptions || []}
            selectedGrn={adminGrnSummary?.selectedGrn || ''}
            selectedInbound={adminGrnSummary?.selectedInbound || null}
            summary={adminGrnSummary?.summary || null}
            error={adminGrnSummary?.error || ''}
            useGradeACategorySummary={useGradeACategorySummary}
          />
        </div>
      </div>
    </div>
  )
}

