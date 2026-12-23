'use client'

import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { createClient } from '@/utils/supabase/browser'
import { ADMIN_EMAIL } from '@/utils/permissions'
import { getProfileByAuthenticatedUser } from '@/utils/user-profiles'
import { fetchAllRows } from './fetch-all-rows.mjs'
import { hasHostDetailFilters, showHostDetailCredits } from './host-detail-window.mjs'
import OrderTimingChart from './order-timing-chart'

import shellStyles from '../../arkline.module.css'
import useArklineAccess from '../../use-arkline-access'
import styles from './live-reporting.module.css'

const supabase = createClient()

function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.homeIcon}>
      <path d="M4 10.5 12 4l8 6.5V20H4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 20v-5h6v5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.homeIcon}>
      <path d="M4 12a8 8 0 1 0 2.3-5.7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 4v4h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 8v4l2.6 1.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function AddIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.homeIcon}>
      <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function getTodayDateValue() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function getCurrentYearValue() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', year: 'numeric' }).format(new Date())
}

function getCurrentTimeValue() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
}

function validateSessionWindow(draft, now = new Date()) {
  if (!draft.session_date || !draft.start_time || !draft.end_time) return ''
  const start = new Date(`${draft.session_date}T${draft.start_time}:00+07:00`)
  const end = new Date(`${draft.session_date}T${draft.end_time}:00+07:00`)
  if (end <= start) end.setTime(end.getTime() + 24 * 60 * 60 * 1000)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 'Enter a valid session date and time.'
  if (start > now || end > now) return 'The session cannot be in the future.'
  if (start < new Date(now.getTime() - 24 * 60 * 60 * 1000)) return 'The session must start within the last 24 hours.'
  return ''
}

function createDraft() {
  return {
    live_mode: 'NEW',
    live_run_id: '',
    session_date: getTodayDateValue(),
    start_time: '',
    end_time: getCurrentTimeValue(),
    session_type: 'STANDALONE',
    sales_channel: 'TIKTOK',
    partner_profile_id: '',
    partner_profile_query: '',
    wearing_product_id: '',
    wearing_product_query: '',
    partner_wearing_product_id: '',
    partner_wearing_product_query: '',
    amount: '',
  }
}

function createDetailFilters() {
  return {
    channel: 'ALL',
    type: 'ALL',
    partner: 'ALL',
    date_from: '',
    date_to: '',
    time_from: '',
    time_to: '',
  }
}

function normalizeDigits(value) {
  return String(value || '').replace(/\D/g, '')
}

function formatNumberInput(value) {
  const digits = normalizeDigits(value)
  if (!digits) return ''
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(digits))
}

function formatCurrency(value) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number(value || 0))
}

function getSessionDurationMinutes(item) {
  if (!item?.session_date || !item?.session_start_time || !item?.session_end_time) return 0

  const start = new Date(`${item.session_date}T${String(item.session_start_time).slice(0, 5)}`)
  const endDate = item.session_end_date || item.session_date
  const end = new Date(`${endDate}T${String(item.session_end_time).slice(0, 5)}`)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0

  let duration = end.getTime() - start.getTime()
  if (duration < 0) duration += 24 * 60 * 60 * 1000
  return Math.max(0, Math.round(duration / 60000))
}

function formatDuration(minutes) {
  const totalMinutes = Math.max(0, Math.round(Number(minutes || 0)))
  const hours = Math.floor(totalMinutes / 60)
  const remainder = totalMinutes % 60
  if (!hours) return `${remainder}m`
  if (!remainder) return `${hours}h`
  return `${hours}h ${remainder}m`
}

function getPairingCounterpartName(item, selectedHostName) {
  const selectedName = String(selectedHostName || '').trim().toLowerCase()
  const creditedHostId = String(item?.credited_host_profile_id || '').trim()
  const sessionHostId = String(item?.session_host_profile_id || '').trim()
  const sessionHostName = String(item?.host_display_name_snapshot || '').trim()
  const sessionPartnerName = String(item?.partner_display_name_snapshot || '').trim()

  if (creditedHostId && sessionHostId) {
    return creditedHostId === sessionHostId ? sessionPartnerName : sessionHostName
  }
  if (sessionHostName.toLowerCase() === selectedName) return sessionPartnerName
  return sessionHostName || sessionPartnerName
}

function formatDate(value) {
  if (!value) return '-'
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

function formatSessionTimeRange(startDate, startTime, endDate, endTime) {
  const start = String(startTime || '').slice(0, 5) || '-'
  const end = String(endTime || '').slice(0, 5) || '-'
  if (endDate && startDate && endDate !== startDate) {
    return `${start} - ${formatDate(endDate)} ${end}`
  }
  return `${start} - ${end}`
}

function formatMonthLabel(year, month) {
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(new Date(Number(year), Number(month) - 1, 1))
}

function formatSalesChannel(value) {
  if (value === 'SHOPEE') return 'Shopee'
  return 'TikTok'
}

function buildLiveTrendChart(series) {
  if (!series.length) return { area: '', points: '', labels: [] }

  const width = 720
  const height = 224
  const paddingX = 52
  const paddingTop = 24
  const paddingBottom = 42
  const maxValue = Math.max(...series.map((item) => item.value), 1)
  const stepX = series.length > 1 ? (width - paddingX * 2) / (series.length - 1) : 0

  const labels = series.map((item, index) => {
    const x = series.length === 1 ? width / 2 : paddingX + stepX * index
    const y = height - paddingBottom - (item.value / maxValue) * (height - paddingTop - paddingBottom)
    return { ...item, x, y }
  })

  const points = labels.map((item) => `${item.x},${item.y}`).join(' ')
  const firstPoint = labels[0]
  const lastPoint = labels[labels.length - 1]
  const area = firstPoint && lastPoint ? `${firstPoint.x},${height - paddingBottom} ${points} ${lastPoint.x},${height - paddingBottom}` : ''

  return { area, points, labels }
}

function getProductOptionLabel(product) {
  if (!product) return ''
  return [product.sku, product.name].filter(Boolean).join(' - ')
}

function findProductByInput(products, value) {
  const normalized = String(value || '').trim().toUpperCase()
  if (!normalized) return null

  return (
    products.find((item) => item.sku === normalized) ||
    products.find((item) => getProductOptionLabel(item).toUpperCase() === normalized) ||
    null
  )
}

function getProfileOptionLabel(profile) {
  if (!profile) return ''
  return profile.display_name || profile.email || ''
}

function findProfileByInput(profiles, value) {
  const normalized = String(value || '').trim().toLowerCase()
  if (!normalized) return null

  return (
    profiles.find((item) => String(item.display_name || '').trim().toLowerCase() === normalized) ||
    profiles.find((item) => String(item.email || '').trim().toLowerCase() === normalized) ||
    null
  )
}

function normalizeSession(row) {
  return {
    id: row?.id || '',
    live_run_id: row?.live_run_id || '',
    checkpoint_no: Number(row?.checkpoint_no || 0),
    host_profile_id: row?.host_profile_id || '',
    session_date: row?.session_date || '',
    end_date: row?.end_date || row?.session_date || '',
    start_time: row?.start_time || '',
    end_time: row?.end_time || '',
    session_type: row?.session_type || 'STANDALONE',
    sales_channel: row?.sales_channel || 'TIKTOK',
    wearing_product_sku: row?.wearing_product_sku || '',
    partner_wearing_product_sku: row?.partner_wearing_product_sku || '',
    gross_amount: Number(row?.gross_amount || 0),
    previous_gross_amount: Number(row?.previous_gross_amount || 0),
    incremental_amount: Number(row?.incremental_amount ?? row?.gross_amount ?? 0),
    host_display_name: row?.host_profile?.display_name || row?.host_display_name_snapshot || '-',
    partner_display_name_snapshot: row?.partner_profile?.display_name || row?.partner_display_name_snapshot || '',
    created_at: row?.created_at || '',
  }
}

function normalizeLiveRun(row) {
  return {
    id: row?.id || '',
    sales_channel: row?.sales_channel || 'TIKTOK',
    status: row?.status || 'ACTIVE',
    started_by_display_name: row?.started_by_profile?.display_name || row?.started_by_display_name_snapshot || '-',
    current_gross_amount: Number(row?.current_gross_amount || 0),
    started_at: row?.started_at || '',
  }
}

function normalizeCredit(row) {
  return {
    id: row?.id || '',
    session_id: row?.session_id || row?.session?.id || '',
    live_run_id: row?.session?.live_run_id || '',
    checkpoint_no: row?.session?.checkpoint_no || 0,
    credited_host_profile_id: row?.host_profile_id || '',
    host_display_name: row?.host_profile?.display_name || row?.host_display_name_snapshot || '-',
    credited_amount: Number(row?.credited_amount || 0),
    session_host_profile_id: row?.session?.host_profile_id || '',
    session_date: row?.session?.session_date || '',
    session_end_date: row?.session?.end_date || row?.session?.session_date || '',
    session_start_time: row?.session?.start_time || '',
    session_end_time: row?.session?.end_time || '',
    session_type: row?.session?.session_type || 'STANDALONE',
    sales_channel: row?.session?.sales_channel || 'TIKTOK',
    wearing_product_sku: row?.session?.wearing_product_sku || '',
    partner_wearing_product_sku: row?.session?.partner_wearing_product_sku || '',
    host_display_name_snapshot: row?.session?.host_display_name_snapshot || '',
    partner_display_name_snapshot: row?.session?.partner_display_name_snapshot || '',
  }
}

export default function LiveReportingClient({ mobile = false, mobileView = 'entry' }) {
  const { loading: accessLoading, access } = useArklineAccess()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [draft, setDraft] = useState(createDraft())
  const sessionWindowError = validateSessionWindow(draft)
  const [profile, setProfile] = useState(null)
  const [profiles, setProfiles] = useState([])
  const [products, setProducts] = useState([])
  const [liveRuns, setLiveRuns] = useState([])
  const [sessions, setSessions] = useState([])
  const [credits, setCredits] = useState([])
  const [monthFilter, setMonthFilter] = useState('all')
  const [yearFilter, setYearFilter] = useState('all')
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false)
  const [expandedPeriodYear, setExpandedPeriodYear] = useState(getCurrentYearValue)
  const periodPickerRef = useRef(null)
  const [trendGroup, setTrendGroup] = useState('MONTH')
  const [chartView, setChartView] = useState('GMV')
  const [orderTiming, setOrderTiming] = useState({ status: 'idle', bins: [], total: 0 })
  const [leaderboardChannel, setLeaderboardChannel] = useState('ALL')
  const [leaderboardMetric, setLeaderboardMetric] = useState('GMV')
  const [hoveredTrendKey, setHoveredTrendKey] = useState('')
  const [selectedRanking, setSelectedRanking] = useState(null)
  const [detailFilters, setDetailFilters] = useState(createDetailFilters)
  const [detailToday, setDetailToday] = useState(getTodayDateValue)
  const [previewActiveLive, setPreviewActiveLive] = useState(false)
  const [deletingSessionId, setDeletingSessionId] = useState(null)
  const [deleteError, setDeleteError] = useState('')

  const canView = access.financialManagementLiveReportingView
  const canSubmit = access.financialManagementLiveReportingAdd
  const canDeleteAllSessions = profile?.email?.toLowerCase() === ADMIN_EMAIL || profile?.role === 'hrga'
  const canDeleteHostSession = (item) => canDeleteAllSessions || (
    profile?.role === 'arkline_host' && String(profile?.id || '') === String(item?.session_host_profile_id || '')
  )

  function updateProductDraft(fieldPrefix, value) {
    const matched = findProductByInput(products, value)
    setDraft((prev) => ({
      ...prev,
      [`${fieldPrefix}_query`]: value,
      [`${fieldPrefix}_id`]: matched?.sku || '',
    }))
  }

  function updatePartnerDraft(value) {
    const matched = findProfileByInput(profiles, value)
    setDraft((prev) => ({
      ...prev,
      partner_profile_query: value,
      partner_profile_id: matched?.id || '',
    }))
  }

  function clearDraftField(fieldPrefix) {
    setDraft((prev) => ({
      ...prev,
      [`${fieldPrefix}_query`]: '',
      [`${fieldPrefix}_id`]: '',
    }))
  }

  async function loadWorkspace() {
    setLoading(true)
    setError('')

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError) {
      setError(authError.message)
      setLoading(false)
      return
    }

    if (!user) {
      setError('You need to sign in again to open live reporting.')
      setLoading(false)
      return
    }

    const { data: profileRow, error: profileError } = await getProfileByAuthenticatedUser(
      supabase,
      user,
      'id, email, display_name, role'
    )

    if (profileError) {
      setError(profileError.message)
      setLoading(false)
      return
    }

    const [
      { data: profileRows, error: profileRowsError },
      { data: productRows, error: productError },
      { data: liveRunRows, error: liveRunError },
      { data: sessionRows, error: sessionError },
      { data: creditRows, error: creditError },
    ] = await Promise.all([
      supabase
        .from('dir_user_profiles')
        .select('id, email, display_name, role')
        .eq('role', 'arkline_host')
        .order('display_name', { ascending: true }),
      supabase.from('arkline_dir_products').select('sku_induk, nama_produk').order('nama_produk', { ascending: true }),
      supabase
        .from('arkline_live_reporting_runs')
        .select('id, sales_channel, status, current_gross_amount, started_at, started_by_display_name_snapshot, started_by_profile:dir_user_profiles!arkline_live_reporting_runs_started_by_profile_id_fkey(display_name)')
        .eq('status', 'ACTIVE')
        .order('started_at', { ascending: false }),
      fetchAllRows((from, to) => supabase
        .from('arkline_live_reporting_sessions')
        .select(
          `
            id,
            live_run_id,
            checkpoint_no,
            host_profile_id,
            session_date,
            end_date,
            start_time,
            end_time,
            session_type,
            sales_channel,
            wearing_product_sku,
            partner_wearing_product_sku,
            gross_amount,
            previous_gross_amount,
            incremental_amount,
            host_display_name_snapshot,
            partner_display_name_snapshot,
            created_at,
            host_profile:dir_user_profiles!arkline_live_reporting_sessions_host_profile_id_fkey(display_name),
            partner_profile:dir_user_profiles!arkline_live_reporting_sessions_partner_profile_id_fkey(display_name)
          `
        )
        .order('id', { ascending: true })
        .range(from, to)),
      fetchAllRows((from, to) => supabase
        .from('arkline_live_reporting_credits')
        .select(
          `
            id,
            session_id,
            host_profile_id,
            credited_amount,
            host_display_name_snapshot,
            host_profile:dir_user_profiles!arkline_live_reporting_credits_host_profile_id_fkey(display_name),
            session:arkline_live_reporting_sessions!arkline_live_reporting_credits_session_id_fkey(
              id,
              live_run_id,
              checkpoint_no,
              host_profile_id,
              session_date,
              end_date,
              start_time,
              end_time,
              session_type,
              sales_channel,
              wearing_product_sku,
              partner_wearing_product_sku,
              host_display_name_snapshot,
              partner_display_name_snapshot
            )
          `
        )
        .order('id', { ascending: true })
        .range(from, to)),
    ])

    if (profileRowsError || productError || liveRunError || sessionError || creditError) {
      setError(profileRowsError?.message || productError?.message || liveRunError?.message || sessionError?.message || creditError?.message || 'Failed to load live reporting workspace.')
      setLoading(false)
      return
    }

    setProfile({
      id: profileRow?.id || '',
      email: user.email?.toLowerCase() || '',
      display_name:
        profileRow?.display_name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Team',
    })
    setProfiles(
      (profileRows || [])
        .map((item) => ({
          id: String(item.id),
          email: String(item.email || '').trim().toLowerCase(),
          display_name: String(item.display_name || '').trim(),
          role: String(item.role || '').trim().toLowerCase(),
        }))
        .filter((item) => item.role === 'arkline_host')
    )
    setProducts(
      (productRows || []).map((item) => ({
        id: String(item.sku_induk || '').trim().toUpperCase(),
        name: String(item.nama_produk || '').trim(),
        sku: String(item.sku_induk || '').trim().toUpperCase(),
      }))
    )
    setLiveRuns((liveRunRows || []).map(normalizeLiveRun))
    setSessions((sessionRows || []).map(normalizeSession))
    setCredits((creditRows || []).map(normalizeCredit))
    setLoading(false)
  }

  useEffect(() => {
    void loadWorkspace()
  }, [])

  useEffect(() => {
    setPreviewActiveLive(new URLSearchParams(window.location.search).get('preview') === 'active')
  }, [])

  const periodFilter = monthFilter !== 'all' && yearFilter !== 'all' ? `${yearFilter}-${monthFilter}` : ''
  useEffect(() => {
    if (chartView !== 'ORDERS' || !canView) return
    const controller = new AbortController()
    setOrderTiming({ status: 'loading', bins: [], total: 0 })
    fetch(`/api/arkline/live-reporting/order-timing?period=${periodFilter || 'all'}`, {
      signal: controller.signal, cache: 'no-store',
    }).then(async response => {
      const result = await response.json()
      if (!response.ok || result.status !== 'ok' || !Array.isArray(result.bins)) throw new Error('Order timing unavailable')
      setOrderTiming({ status: 'ready', bins: result.bins, total: result.total })
    }).catch(error => {
      if (error.name !== 'AbortError') setOrderTiming({ status: 'error', bins: [], total: 0 })
    })
    return () => controller.abort()
  }, [chartView, canView, periodFilter])
  const periodYears = useMemo(() => {
    const years = new Set([getCurrentYearValue()])
    for (const item of [...sessions, ...credits]) {
      if (item.session_date) years.add(String(item.session_date).slice(0, 4))
    }
    return [...years].sort((left, right) => right.localeCompare(left))
  }, [sessions, credits])

  useEffect(() => {
    if (!periodMenuOpen) return
    function handleOutsideClick(event) {
      if (!periodPickerRef.current?.contains(event.target)) setPeriodMenuOpen(false)
    }
    function handleEscape(event) {
      if (event.key === 'Escape') {
        setPeriodMenuOpen(false)
        periodPickerRef.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', handleOutsideClick)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [periodMenuOpen])

  const filteredSessions = useMemo(() => {
    return sessions.filter((item) => {
      if (!item.session_date) return false
      const [year, month] = String(item.session_date).split('-')
      const matchesMonth = monthFilter === 'all' ? true : month === monthFilter
      const matchesYear = yearFilter === 'all' ? true : year === yearFilter
      return matchesMonth && matchesYear
    })
  }, [sessions, monthFilter, yearFilter])

  const filteredCredits = useMemo(() => {
    return credits.filter((item) => {
      if (!item.session_date) return false
      const [year, month] = String(item.session_date).split('-')
      const matchesMonth = monthFilter === 'all' ? true : month === monthFilter
      const matchesYear = yearFilter === 'all' ? true : year === yearFilter
      return matchesMonth && matchesYear
    })
  }, [credits, monthFilter, yearFilter])

  const personalSessions = useMemo(() => {
    const profileId = String(profile?.id || '').trim()
    return filteredSessions.filter((item) => {
      if (!profileId) return false
      return String(item.host_profile_id || '').trim() === profileId
    })
  }, [filteredSessions, profile])

  const leaderboardCredits = useMemo(() => {
    if (leaderboardChannel === 'ALL') return filteredCredits
    return filteredCredits.filter((item) => item.sales_channel === leaderboardChannel)
  }, [filteredCredits, leaderboardChannel])

  const leaderboardTotals = useMemo(
    () => leaderboardCredits.reduce(
      (totals, item) => {
        totals.revenue += Number(item.credited_amount || 0)
        totals.durationMinutes += getSessionDurationMinutes(item)
        return totals
      },
      { revenue: 0, durationMinutes: 0 }
    ),
    [leaderboardCredits]
  )

  const leaderboardTotal = useMemo(() => {
    if (leaderboardMetric === 'DURATION') return formatDuration(leaderboardTotals.durationMinutes)
    if (leaderboardMetric === 'EFFICIENCY') {
      const hours = leaderboardTotals.durationMinutes / 60
      return formatCurrency(hours ? leaderboardTotals.revenue / hours : 0) + '/h'
    }
    return formatCurrency(leaderboardTotals.revenue)
  }, [leaderboardMetric, leaderboardTotals])

  const ranking = useMemo(() => {
    return Array.from(
      leaderboardCredits.reduce((map, item) => {
        const key = item.host_display_name || 'Unknown'
        const current = map.get(key) || { name: key, revenue: 0, durationMinutes: 0 }
        current.revenue += Number(item.credited_amount || 0)
        current.durationMinutes += getSessionDurationMinutes(item)
        map.set(key, current)
        return map
      }, new Map())
    )
      .map(([, item]) => {
        const hours = item.durationMinutes / 60
        const value = leaderboardMetric === 'DURATION'
          ? item.durationMinutes
          : leaderboardMetric === 'EFFICIENCY'
            ? (hours ? item.revenue / hours : 0)
            : item.revenue

        return { ...item, value }
      })
      .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name))
  }, [leaderboardCredits, leaderboardMetric])

  function formatLeaderboardValue(item) {
    if (leaderboardMetric === 'DURATION') return formatDuration(item.durationMinutes)
    if (leaderboardMetric === 'EFFICIENCY') return `${formatCurrency(item.value)}/h`
    return formatCurrency(item.value)
  }

  const selectedHostCredits = useMemo(() => {
    if (!selectedRanking) return []

    return credits
      .filter((item) => item.host_display_name === selectedRanking)
      .sort((left, right) => {
        const dateComparison = String(right.session_date || '').localeCompare(String(left.session_date || ''))
        if (dateComparison !== 0) return dateComparison
        return String(right.session_start_time || '').localeCompare(String(left.session_start_time || ''))
      })
  }, [credits, selectedRanking])

  const detailPartnerOptions = useMemo(() => {
    return Array.from(
      new Set(
        selectedHostCredits
          .filter((item) => item.session_type === 'PAIRING')
          .map((item) => getPairingCounterpartName(item, selectedRanking))
          .filter(Boolean)
      )
    ).sort((left, right) => left.localeCompare(right))
  }, [selectedHostCredits, selectedRanking])

  const filteredSelectedHostCredits = useMemo(() => {
    const matchingCredits = selectedHostCredits.filter((item) => {
      if (detailFilters.channel !== 'ALL' && item.sales_channel !== detailFilters.channel) return false
      if (detailFilters.type !== 'ALL' && item.session_type !== detailFilters.type) return false

      if (detailFilters.type === 'PAIRING' && detailFilters.partner !== 'ALL') {
        const counterpartName = getPairingCounterpartName(item, selectedRanking)
        if (counterpartName !== detailFilters.partner) return false
      }

      const sessionDate = String(item.session_date || '')
      if (detailFilters.date_from && sessionDate < detailFilters.date_from) return false
      if (detailFilters.date_to && sessionDate > detailFilters.date_to) return false

      const sessionTime = String(item.session_start_time || '').slice(0, 5)
      if (detailFilters.time_from && detailFilters.time_to && detailFilters.time_from > detailFilters.time_to) {
        if (sessionTime < detailFilters.time_from && sessionTime > detailFilters.time_to) return false
      } else {
        if (detailFilters.time_from && sessionTime < detailFilters.time_from) return false
        if (detailFilters.time_to && sessionTime > detailFilters.time_to) return false
      }

      return true
    })
    return showHostDetailCredits(matchingCredits, detailFilters, detailToday)
  }, [selectedHostCredits, selectedRanking, detailFilters, detailToday])

  const filteredSelectedHostCreditTotal = useMemo(
    () => filteredSelectedHostCredits.reduce((sum, item) => sum + Number(item.credited_amount || 0), 0),
    [filteredSelectedHostCredits]
  )

  const latestSessionByRun = useMemo(() => {
    const latest = new Map()
    sessions.forEach((item) => {
      if (!item.live_run_id) return
      const previous = latest.get(String(item.live_run_id))
      if (!previous || item.checkpoint_no > previous.checkpoint_no || (item.checkpoint_no === previous.checkpoint_no && Number(item.id) > Number(previous.id))) {
        latest.set(String(item.live_run_id), item)
      }
    })
    return latest
  }, [sessions])

  const showDeleteColumn = canDeleteAllSessions || filteredSelectedHostCredits.some(canDeleteHostSession)

  function openHostDetail(hostName) {
    setDetailFilters(createDetailFilters())
    setDetailToday(getTodayDateValue())
    setDeleteError('')
    setSelectedRanking(hostName)
  }

  async function deleteHostSession(item) {
    if (!canDeleteHostSession(item) || !item.session_id || deletingSessionId) return
    const partnerNotice = item.session_type === 'PAIRING' ? ' Both hosts will lose their credit for this session.' : ''
    if (!window.confirm(`Delete this ${item.sales_channel} session on ${formatDate(item.session_date)}?${partnerNotice} This cannot be undone.`)) return

    setDeletingSessionId(item.session_id)
    setDeleteError('')
    try {
      const { data, error: deleteFailure } = await supabase
        .from('arkline_live_reporting_sessions')
        .delete()
        .eq('id', item.session_id)
        .select('id')
      if (deleteFailure) throw deleteFailure
      if (!data?.length) throw new Error('Session was not deleted. Please refresh and try again.')
      await loadWorkspace()
    } catch (deleteFailure) {
      setDeleteError(deleteFailure.message || 'Unable to delete session.')
    } finally {
      setDeletingSessionId(null)
    }
  }

  const wearingProductRanking = useMemo(() => {
    const productNames = new Map(products.map((item) => [String(item.sku || '').toUpperCase(), item.name]))
    const productCounts = new Map()

    filteredSessions.forEach((item) => {
      const wornProducts = [
        item.wearing_product_sku,
        item.session_type === 'PAIRING' ? item.partner_wearing_product_sku : '',
      ]

      wornProducts.forEach((value) => {
        const sku = String(value || '').trim().toUpperCase()
        if (!sku) return
        productCounts.set(sku, (productCounts.get(sku) || 0) + 1)
      })
    })

    return Array.from(productCounts.entries())
      .map(([sku, count]) => ({ sku, count, name: productNames.get(sku) || sku }))
      .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
      .slice(0, 6)
  }, [filteredSessions, products])

  const maxWearingProductCount = wearingProductRanking[0]?.count || 0

  const currentLiveRuns = useMemo(
    () => {
      const matchingRuns = liveRuns
        .filter((item) => item.sales_channel === draft.sales_channel)
        .map((run) => {
          const latestSession = sessions
            .filter((item) => String(item.live_run_id) === String(run.id))
            .sort((left, right) => {
              if (right.checkpoint_no !== left.checkpoint_no) return right.checkpoint_no - left.checkpoint_no
              return String(right.created_at || '').localeCompare(String(left.created_at || ''))
            })[0]

          if (!latestSession) return run

          const latestHost = latestSession.host_display_name || latestSession.host_display_name_snapshot || run.started_by_display_name
          const latestLabel = latestSession.session_type === 'PAIRING'
            ? `${latestHost} + ${latestSession.partner_display_name_snapshot || 'Partner'} · Pairing`
            : `${latestHost} · Standalone`

          return { ...run, latest_session_label: latestLabel }
        })
      if (previewActiveLive && draft.sales_channel === 'TIKTOK') {
        matchingRuns.unshift({
          id: 'preview-active-live',
          sales_channel: 'TIKTOK',
          status: 'ACTIVE',
          started_by_display_name: 'Marcel',
          current_gross_amount: 12500000,
          started_at: getTodayDateValue(),
          latest_session_label: 'Marcel · Standalone',
        })
      }
      return matchingRuns
    },
    [liveRuns, sessions, draft.sales_channel, previewActiveLive]
  )

  const trendSeries = useMemo(() => {
    const grouped = new Map()

    filteredSessions.forEach((item) => {
      const date = new Date(`${item.session_date}T00:00:00`)
      if (Number.isNaN(date.getTime())) return

      let key = ''
      let label = ''

      if (trendGroup === 'DAY') {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        label = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' }).format(date)
      } else if (trendGroup === 'YEAR') {
        key = String(date.getFullYear())
        label = key
      } else {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
        label = formatMonthLabel(date.getFullYear(), date.getMonth() + 1)
      }

      const existing = grouped.get(key) || { key, label, value: 0, count: 0 }
      existing.value += Number(item.incremental_amount || 0)
      existing.count += 1
      grouped.set(key, existing)
    })

    return Array.from(grouped.values()).sort((left, right) => left.key.localeCompare(right.key))
  }, [filteredSessions, trendGroup])

  const trendChart = useMemo(() => {
    return buildLiveTrendChart(trendSeries)
  }, [trendSeries])

  const hoveredTrendPoint = useMemo(
    () => trendChart.labels.find((item) => item.key === hoveredTrendKey) || null,
    [trendChart.labels, hoveredTrendKey]
  )

  function getLatestSessionForLiveRun(liveRunId) {
    return sessions
      .filter((item) => String(item.live_run_id) === String(liveRunId))
      .sort((left, right) => {
        if (right.checkpoint_no !== left.checkpoint_no) return right.checkpoint_no - left.checkpoint_no
        return String(right.created_at || '').localeCompare(String(left.created_at || ''))
      })[0] || null
  }

  function getDraftPatchForLiveRun(liveRunId) {
    const latestSession = getLatestSessionForLiveRun(liveRunId)
    if (!latestSession?.end_time) return {}

    return {
      session_date: latestSession.end_date || latestSession.session_date || getTodayDateValue(),
      start_time: latestSession.end_time.slice(0, 5),
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setSuccess('')

    if (!canSubmit) {
      setError('You do not have permission to submit live reporting.')
      return
    }

    if (!profile?.email || !profile?.id) {
      setError('Your profile is not ready yet. Please refresh and try again.')
      return
    }

    if (!draft.session_date || !draft.start_time || !draft.end_time) {
      setError('Session date, start time, and end time are required.')
      return
    }

    const windowError = validateSessionWindow(draft)
    if (windowError) {
      setError(windowError)
      return
    }

    if (!String(draft.amount || '').trim() || Number(normalizeDigits(draft.amount)) < 0) {
      setError('Nominal cannot be negative.')
      return
    }

    if (draft.session_type === 'PAIRING' && !draft.partner_profile_id) {
      setError('Partner must be selected from the dropdown list.')
      return
    }

    if (draft.session_type === 'PAIRING' && !draft.partner_wearing_product_id) {
      setError('Choose the partner wearing product first.')
      return
    }

    if (!draft.wearing_product_id) {
      setError('Choose the wearing product first.')
      return
    }

    const partner = profiles.find((item) => item.id === draft.partner_profile_id)
    const grossAmount = Number(normalizeDigits(draft.amount))

    if (draft.live_mode === 'CONTINUE' && !draft.live_run_id) {
      setError('Select the current live that you want to continue.')
      return
    }

    if (draft.live_run_id === 'preview-active-live') {
      setError('Preview data only. Start a real live session before saving.')
      return
    }

    setSaving(true)

    try {
      const { error: checkpointError } = await supabase.rpc('arkline_live_reporting_add_checkpoint', {
        p_start_new: draft.live_mode === 'NEW',
        p_live_run_id: draft.live_mode === 'CONTINUE' ? Number(draft.live_run_id) : null,
        p_session_date: draft.session_date,
        p_start_time: `${draft.start_time}:00`,
        p_end_time: `${draft.end_time}:00`,
        p_session_type: draft.session_type,
        p_sales_channel: draft.sales_channel,
        p_host_profile_id: profile.id,
        p_host_display_name_snapshot: profile.display_name || profile.email,
        p_partner_profile_id: draft.session_type === 'PAIRING' ? draft.partner_profile_id : null,
        p_partner_display_name_snapshot: draft.session_type === 'PAIRING' ? partner?.display_name || null : null,
        p_wearing_product_sku: draft.wearing_product_id,
        p_partner_wearing_product_sku: draft.session_type === 'PAIRING' ? draft.partner_wearing_product_id : null,
        p_gross_amount: grossAmount,
      })

      if (checkpointError) throw new Error(checkpointError.message)

      setDraft(createDraft())
      setSuccess('Live GMV checkpoint saved and credit calculated.')
      await loadWorkspace()
    } catch (submitError) {
      setError(submitError.message || 'Failed to save live GMV session.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={styles.page}>
      <section className={`${styles.shell} ${mobile ? styles.mobileShell : ''}`.trim()}>
        {!mobile ? (
          <div className={styles.header}>
            <div className={styles.titleBlock}>
              <p className={styles.sectionEyebrow}>Arkline</p>
              <h1 className={styles.title}>Live Reporting</h1>
            </div>
            <div className={styles.headerActions}>
              <div className={styles.periodPicker} ref={periodPickerRef}>
                <button
                  type="button"
                  className={styles.periodInput}
                  onClick={() => {
                    if (!periodMenuOpen) setExpandedPeriodYear(periodFilter ? yearFilter : periodYears[0])
                    setPeriodMenuOpen((open) => !open)
                  }}
                  aria-label="Filter live reporting period"
                  aria-expanded={periodMenuOpen}
                  aria-controls="live-reporting-period-options"
                >
                  <span>{periodFilter ? formatMonthLabel(yearFilter, monthFilter) : 'All months'}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
                {periodMenuOpen ? (
                  <div className={styles.periodMenu} id="live-reporting-period-options" aria-label="Reporting period">
                    <button
                      type="button"
                      className={`${styles.periodAllOption} ${!periodFilter ? styles.periodOptionActive : ''}`.trim()}
                      onClick={() => {
                        setMonthFilter('all')
                        setYearFilter('all')
                        setPeriodMenuOpen(false)
                      }}
                      aria-pressed={!periodFilter}
                    >All months</button>
                    {periodYears.map((year) => (
                      <div className={styles.periodYearGroup} key={year}>
                        <button
                          type="button"
                          className={styles.periodYearButton}
                          onClick={() => setExpandedPeriodYear((current) => current === year ? '' : year)}
                          aria-expanded={expandedPeriodYear === year}
                          aria-controls={`live-reporting-months-${year}`}
                        >
                          <span>{year}</span>
                          <ChevronDown size={16} aria-hidden="true" className={expandedPeriodYear === year ? '' : styles.periodYearCollapsed} />
                        </button>
                        {expandedPeriodYear === year ? (
                          <div className={styles.periodMonthGrid} id={`live-reporting-months-${year}`}>
                            {Array.from({ length: 12 }, (_, index) => {
                              const month = String(index + 1).padStart(2, '0')
                              const selected = periodFilter === `${year}-${month}`
                              return (
                                <button
                                  type="button"
                                  key={month}
                                  className={`${styles.periodMonthButton} ${selected ? styles.periodOptionActive : ''}`.trim()}
                                  onClick={() => {
                                    setYearFilter(year)
                                    setMonthFilter(month)
                                    setPeriodMenuOpen(false)
                                  }}
                                  aria-pressed={selected}
                                >{new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(new Date(Number(year), index, 1))}</button>
                              )
                            })}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
              <Link href="/mobile/arkline/live-reporting" className={styles.iconLinkButton} aria-label="Open live entry">
                <AddIcon />
              </Link>
            </div>
          </div>
        ) : null}

        {error && !error.includes('already been entered') ? <p className={shellStyles.errorText}>{error}</p> : null}
        {success ? <p className={shellStyles.successText}>{success}</p> : null}

        {loading || accessLoading ? (
          <div className={styles.emptyState}>Loading live reporting...</div>
        ) : !canView ? (
          <div className={styles.emptyState}>Your account does not have Arkline live reporting access yet.</div>
        ) : (
          <>
            {!mobile ? (
              <div className={styles.reportingColumns}>
              <section className={styles.liveTrendPanel}>
                <div className={styles.sectionHead}>
                  <div>
                    <select className={styles.chartViewSelect} aria-label="Chart view" value={chartView}
                      onChange={event => { setChartView(event.target.value); setHoveredTrendKey('') }}>
                      <option value="GMV">GMV Trend</option>
                      <option value="ORDERS">Shopee Order Timing</option>
                    </select>
                  </div>
                  {chartView === 'GMV' ? <div className={styles.segmentedControl}>
                    {['DAY', 'MONTH', 'YEAR'].map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={`${styles.segmentButton} ${trendGroup === item ? styles.segmentButtonActive : ''}`.trim()}
                        onClick={() => setTrendGroup(item)}
                        aria-pressed={trendGroup === item}
                      >
                        {item === 'DAY' ? 'Day' : item === 'MONTH' ? 'Month' : 'Year'}
                      </button>
                    ))}
                  </div> : null}
                </div>

                <div className={styles.liveTrendChartWrap}>
                  {chartView === 'ORDERS' ? (
                    orderTiming.status === 'loading' || orderTiming.status === 'idle' ? <div className={styles.emptyState}>Loading order timing...</div>
                      : orderTiming.status === 'error' ? <div className={styles.emptyState}>Shopee order timing is unavailable.</div>
                        : <OrderTimingChart bins={orderTiming.bins} total={orderTiming.total} />
                  ) : !trendChart.labels.length ? (
                    <div className={styles.emptyState}>No GMV trend data found for the selected period.</div>
                  ) : (
                    <svg viewBox="0 0 720 224" className={styles.liveTrendChart} aria-label="Live GMV trend chart">
                      {[40, 78, 116, 154].map((y) => (
                        <line key={y} x1="52" y1={y} x2="668" y2={y} className={styles.liveTrendGridLine} />
                      ))}
                      <polygon points={trendChart.area} className={styles.liveTrendArea} />
                      <polyline points={trendChart.points} className={styles.liveTrendLine} />
                      {trendChart.labels.map((point, index) => {
                        const labelStep = Math.max(Math.ceil(trendChart.labels.length / 6), 1)
                        const shouldShowLabel = index === 0 || index === trendChart.labels.length - 1 || index % labelStep === 0

                        return (
                          <g key={point.key} onMouseEnter={() => setHoveredTrendKey(point.key)} onMouseLeave={() => setHoveredTrendKey('')}>
                            <circle cx={point.x} cy={point.y} r="16" className={styles.liveTrendPointHit} />
                            <circle cx={point.x} cy={point.y} r={hoveredTrendKey === point.key ? '7' : '5'} className={styles.liveTrendPoint} />
                            {shouldShowLabel ? (
                              <text x={point.x} y="204" textAnchor="middle" className={styles.liveTrendAxisLabel}>
                                {point.label}
                              </text>
                            ) : null}
                          </g>
                        )
                      })}
                      {hoveredTrendPoint ? (
                        <g>
                          <rect
                            x={Math.max(12, Math.min(720 - 154, hoveredTrendPoint.x - 77))}
                            y={Math.max(12, hoveredTrendPoint.y - 42)}
                            width="154"
                            height="32"
                            rx="14"
                            className={styles.liveTrendTooltipBox}
                          />
                          <text
                            x={Math.max(12, Math.min(720 - 154, hoveredTrendPoint.x - 77)) + 77}
                            y={Math.max(12, hoveredTrendPoint.y - 42) + 21}
                            textAnchor="middle"
                            className={styles.liveTrendTooltipText}
                          >
                            {formatCurrency(hoveredTrendPoint.value)}
                          </text>
                        </g>
                      ) : null}
                    </svg>
                  )}
                </div>
              </section>
              <section className={`${styles.panelCard} ${styles.rankingPanel}`.trim()}>
                <div className={styles.leaderboardHead}>
                  <div className={styles.leaderboardTitleRow}>
                    <h2 className={styles.sectionTitle}>Leaderboard</h2>
                    <div className={`${styles.segmentedControl} ${styles.leaderboardMetricFilter}`.trim()} aria-label="Leaderboard metric">
                      {[
                        { value: 'GMV', label: 'GMV' },
                        { value: 'DURATION', label: 'Duration' },
                        { value: 'EFFICIENCY', label: 'Efficiency' },
                      ].map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          className={`${styles.segmentButton} ${leaderboardMetric === item.value ? styles.segmentButtonActive : ''}`.trim()}
                          onClick={() => setLeaderboardMetric(item.value)}
                          aria-pressed={leaderboardMetric === item.value}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className={styles.totalPill}>
                    <span>
                      {leaderboardMetric === 'DURATION'
                        ? 'Total Duration'
                        : leaderboardMetric === 'EFFICIENCY'
                          ? 'Live Efficiency'
                          : 'Total GMV'}
                    </span>
                    <strong>{leaderboardTotal}</strong>
                  </div>
                </div>

                <div className={`${styles.segmentedControl} ${styles.leaderboardChannelFilter}`.trim()} aria-label="Leaderboard sales channel">
                  {['ALL', 'TIKTOK', 'SHOPEE'].map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={`${styles.segmentButton} ${leaderboardChannel === item ? styles.segmentButtonActive : ''}`.trim()}
                      onClick={() => {
                        setLeaderboardChannel(item)
                        setSelectedRanking(null)
                      }}
                      aria-pressed={leaderboardChannel === item}
                    >
                      {item === 'ALL' ? 'All' : item === 'TIKTOK' ? 'TikTok' : 'Shopee'}
                    </button>
                  ))}
                </div>

                {!ranking.length ? (
                  <div className={styles.emptyState}>No host live data found for this channel and period.</div>
                ) : (
                  <>
                    <div className={styles.podium} aria-label="Top three hosts">
                      {[1, 0, 2].filter((index) => ranking[index]).map((index) => {
                        const item = ranking[index]
                        return (
                          <button
                            key={item.name}
                            type="button"
                            className={`${styles.podiumHost} ${index === 0 ? styles.podiumWinner : ''}`.trim()}
                            style={{ '--podium-height': `${[136, 104, 80][index]}px` }}
                            onClick={() => openHostDetail(item.name)}
                            aria-label={`Rank ${index + 1}: ${item.name}, ${formatLeaderboardValue(item)}. View detail`}
                            title={`View ${item.name}'s sessions`}
                          >
                            <strong className={styles.podiumName}>{item.name}</strong>
                            <span className={styles.podiumAmount}>{formatLeaderboardValue(item)}</span>
                            <span className={styles.podiumStep}><span>{String(index + 1).padStart(2, '0')}</span></span>
                          </button>
                        )
                      })}
                    </div>
                    <div className={styles.leaderboardList}>
                      {ranking.slice(3).map((item, index) => (
                        <button
                          key={item.name}
                          type="button"
                          className={styles.leaderboardRow}
                          onClick={() => openHostDetail(item.name)}
                          title={`View ${item.name}'s sessions`}
                        >
                          <span className={styles.leaderboardRank}>{String(index + 4).padStart(2, '0')}</span>
                          <span className={styles.leaderboardName}>{item.name}</span>
                          <strong className={styles.leaderboardAmount}>{formatLeaderboardValue(item)}</strong>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </section>
              <section className={styles.wearingProductsPanel}>
                <div className={styles.sectionHead}>
                  <div>
                    <h2 className={styles.sectionTitle}>Most Worn Products</h2>
                    <p className={styles.chartSubtitle}>Host and partner wearing frequency</p>
                  </div>
                </div>

                {!wearingProductRanking.length ? (
                  <div className={styles.emptyState}>No wearing product data found for the selected period.</div>
                ) : (
                  <div className={styles.wearingProductChart} role="img" aria-label="Most worn products horizontal bar chart">
                    {wearingProductRanking.map((item, index) => (
                      <div
                        key={item.sku}
                        className={styles.wearingProductRow}
                        title={`${item.name} (${item.sku}): ${item.count} wears`}
                      >
                        <span className={styles.wearingProductRank}>{String(index + 1).padStart(2, '0')}</span>
                        <div className={styles.wearingProductData}>
                          <div className={styles.wearingProductLabel}>
                            <span>
                              <strong>{item.name}</strong>
                              {item.name !== item.sku ? <small>{item.sku}</small> : null}
                            </span>
                            <strong>{item.count}</strong>
                          </div>
                          <div className={styles.wearingProductTrack} aria-hidden="true">
                            <span style={{ width: `${Math.max((item.count / maxWearingProductCount) * 100, 4)}%` }} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              </div>
            ) : null}

          {mobile ? (
            <section className={`${styles.formCard} ${styles.mobileFormCard}`.trim()}>
              <div className={styles.mobilePanelHead}>
                <div>
                  <p className={styles.sectionEyebrow}>Arkline</p>
                  <h2 className={styles.title}>{mobileView === 'history' ? 'History' : 'Live Reporting'}</h2>
                </div>
                <div className={styles.mobilePanelActions}>
                  <Link href="/dashboard/arkline/financial-management/live-reporting" className={styles.mobileHomeButton} aria-label="Go to Live Reporting dashboard">
                    <HomeIcon />
                  </Link>
                  {mobileView === 'history' ? (
                    <Link href="/mobile/arkline/live-reporting" className={styles.mobileHomeButton} aria-label="Open live reporting entry">
                      <AddIcon />
                    </Link>
                  ) : (
                    <Link href="/mobile/arkline/live-reporting/history" className={styles.mobileHomeButton} aria-label="Open live reporting history">
                      <HistoryIcon />
                    </Link>
                  )}
                </div>
              </div>

              {mobileView === 'history' ? (
                <div className={styles.form}>
                  <div className={styles.sectionHead}>
                    <div>
                      <p className={styles.sectionEyebrow}>Recent Entries</p>
                      <h2 className={styles.sectionTitle}>Your History</h2>
                    </div>
                  </div>

                  {!personalSessions.length ? (
                    <div className={styles.emptyState}>No live reporting entry has been submitted from your account yet.</div>
                  ) : (
                    <div className={styles.sessionList}>
                      {personalSessions.map((item) => (
                        <div key={item.id} className={styles.sessionRow}>
                          <div className={styles.sessionMain}>
                            <strong>{item.wearing_product_sku || 'No product'}</strong>
                            <span>
                              {formatDate(item.session_date)} • {formatSessionTimeRange(item.session_date, item.start_time, item.end_date, item.end_time)}
                            </span>
                            <span>
                              {item.session_type === 'PAIRING'
                                ? `${formatSalesChannel(item.sales_channel)} | Pairing with ${item.partner_display_name_snapshot || '-'} | Partner SKU ${item.partner_wearing_product_sku || '-'}`
                                : `${formatSalesChannel(item.sales_channel)} | Standalone | ${item.host_display_name || '-'}`
                              }
                            </span>
                          </div>
                          <div className={styles.sessionAmount}>{formatCurrency(item.gross_amount)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
              <form className={styles.form} onSubmit={handleSubmit}>
                <div className={mobile ? styles.mobileSegment : styles.formRowThree}>
                  <div className={styles.field}>
                    {!mobile ? <label className={styles.label}>Session Type *</label> : null}
                    <div className={styles.segmentedControl}>
                      <button
                        type="button"
                        className={`${styles.segmentButton} ${draft.session_type === 'STANDALONE' ? styles.segmentButtonActive : ''}`.trim()}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            session_type: 'STANDALONE',
                            partner_profile_id: '',
                            partner_profile_query: '',
                            partner_wearing_product_id: '',
                            partner_wearing_product_query: '',
                          }))
                        }
                      >
                        Standalone
                      </button>
                      <button
                        type="button"
                        className={`${styles.segmentButton} ${draft.session_type === 'PAIRING' ? styles.segmentButtonActive : ''}`.trim()}
                        onClick={() => setDraft((prev) => ({ ...prev, session_type: 'PAIRING' }))}
                      >
                        Pairing
                      </button>
                    </div>
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label}>Sales Channel *</label>
                    <select
                      className={styles.select}
                      value={draft.sales_channel || 'TIKTOK'}
                      onChange={(event) =>
                        setDraft((prev) => ({
                          ...prev,
                          sales_channel: event.target.value,
                          live_mode: 'NEW',
                          live_run_id: '',
                        }))
                      }
                    >
                      <option value="TIKTOK">TikTok</option>
                      <option value="SHOPEE">Shopee</option>
                    </select>
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label}>Nominal *</label>
                      <input
                        className={styles.input}
                        inputMode="numeric"
                        value={draft.amount || ''}
                        onChange={(event) => setDraft((prev) => ({ ...prev, amount: formatNumberInput(event.target.value) }))}
                        placeholder="0"
                      />
                  </div>
                </div>

                <div className={styles.liveRunControl}>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={draft.live_mode === 'CONTINUE'}
                      disabled={!currentLiveRuns.length}
                      onChange={(event) =>
                        setDraft((prev) => ({
                          ...prev,
                          live_mode: event.target.checked ? 'CONTINUE' : 'NEW',
                          live_run_id: event.target.checked ? currentLiveRuns[0]?.id || '' : '',
                          ...(event.target.checked ? getDraftPatchForLiveRun(currentLiveRuns[0]?.id || '') : {}),
                        }))
                      }
                    />
                    <span>Continue current live</span>
                  </label>
                  {draft.live_mode === 'CONTINUE' ? (
                    <select
                      className={styles.select}
                      value={draft.live_run_id || ''}
                      onChange={(event) => setDraft((prev) => ({
                        ...prev,
                        live_run_id: event.target.value,
                        ...getDraftPatchForLiveRun(event.target.value),
                      }))}
                      disabled={!currentLiveRuns.length}
                    >
                      <option value="">Choose active live</option>
                      {currentLiveRuns.map((run) => (
                        <option key={run.id} value={run.id}>
                          {run.latest_session_label || run.started_by_display_name} · {formatCurrency(run.current_gross_amount)} · {formatDate(run.started_at?.slice(0, 10))}
                        </option>
                      ))}
                    </select>
                  ) : !currentLiveRuns.length ? (
                    <span className={styles.liveRunHint}>No active live for this channel. Start New Live will create a new baseline.</span>
                  ) : (
                    <span className={styles.liveRunHint}>Start New Live resets the GMV baseline.</span>
                  )}
                </div>

                <div className={`${styles.formRowThree} ${styles.dateTimeRow}`.trim()}>
                  <div className={styles.field}>
                    <label className={styles.label}>Date *</label>
                    <input
                      className={styles.input}
                      type="date"
                      max={getTodayDateValue()}
                      value={draft.session_date || ''}
                      aria-invalid={Boolean(sessionWindowError)}
                      aria-describedby={sessionWindowError ? 'session-window-error' : undefined}
                      onChange={(event) => setDraft((prev) => ({ ...prev, session_date: event.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Start Time *</label>
                    <input
                      className={styles.input}
                      type="time"
                      value={draft.start_time || ''}
                      aria-invalid={Boolean(sessionWindowError)}
                      aria-describedby={sessionWindowError ? 'session-window-error' : undefined}
                      onChange={(event) => setDraft((prev) => ({ ...prev, start_time: event.target.value }))}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>End Time *</label>
                    <input
                      className={styles.input}
                      type="time"
                      value={draft.end_time || ''}
                      aria-invalid={Boolean(sessionWindowError)}
                      aria-describedby={sessionWindowError ? 'session-window-error' : undefined}
                      onChange={(event) => setDraft((prev) => ({ ...prev, end_time: event.target.value }))}
                    />
                  </div>
                </div>
                {sessionWindowError ? <p id="session-window-error" role="alert" className={styles.sessionWindowError}>{sessionWindowError}</p> : null}

                <div className={styles.field}>
                  <label className={styles.label}>Wearing Product *</label>
                  <input
                    className={styles.input}
                    list="wearing-product-options"
                    value={draft.wearing_product_query || ''}
                    onFocus={() => clearDraftField('wearing_product')}
                    onChange={(event) => updateProductDraft('wearing_product', event.target.value)}
                    placeholder="Type SKU or product name"
                  />
                  <datalist id="wearing-product-options">
                    {products.map((item) => (
                      <option key={item.id} value={getProductOptionLabel(item)} />
                    ))}
                  </datalist>
                </div>

                {draft.session_type === 'PAIRING' ? (
                  <>
                    <div className={styles.field}>
                      <label className={styles.label}>Who is your partner? *</label>
                      <input
                        className={styles.input}
                        list="partner-profile-options"
                        value={draft.partner_profile_query || ''}
                        onFocus={() => updatePartnerDraft('')}
                        onChange={(event) => updatePartnerDraft(event.target.value)}
                        placeholder="Type partner display name"
                      />
                      <datalist id="partner-profile-options">
                        {profiles
                          .filter((item) => item.id !== profile?.id)
                          .map((item) => (
                            <option key={item.id} value={getProfileOptionLabel(item)} />
                          ))}
                      </datalist>
                    </div>

                    <div className={styles.field}>
                      <label className={styles.label}>Partner Wearing Product *</label>
                      <input
                        className={styles.input}
                        list="partner-wearing-product-options"
                        value={draft.partner_wearing_product_query || ''}
                        onFocus={() => clearDraftField('partner_wearing_product')}
                        onChange={(event) => updateProductDraft('partner_wearing_product', event.target.value)}
                        placeholder="Type SKU or product name"
                      />
                      <datalist id="partner-wearing-product-options">
                        {products.map((item) => (
                          <option key={item.id} value={getProductOptionLabel(item)} />
                        ))}
                      </datalist>
                    </div>
                  </>
                ) : null}

                {error.includes('already been entered') ? <p role="alert" className={shellStyles.errorText}>{error}</p> : null}
                <div className={`${styles.buttonRow} ${mobile ? styles.mobileButtonRow : ''}`.trim()}>
                  {mobile ? (
                    <>
                      <button type="button" className={styles.ghostButton} onClick={() => setDraft(createDraft())} disabled={saving}>
                        Clear
                      </button>
                      <button type="submit" className={styles.primaryButton} disabled={saving || !canSubmit}>
                        {saving ? 'Saving...' : 'Add'}
                      </button>
                    </>
                  ) : (
                    <button type="submit" className={styles.primaryButton} disabled={saving || !canSubmit}>
                      {saving ? 'Saving...' : 'Save Session'}
                    </button>
                  )}
                </div>
              </form>
              )}
            </section>
          ) : null}

          </>
        )}
      </section>

      {selectedRanking ? (
        <div className={shellStyles.modalOverlay} onClick={() => setSelectedRanking(null)}>
          <div className={`${shellStyles.modalCard} ${styles.detailModal}`.trim()} onClick={(event) => event.stopPropagation()}>
            <div className={styles.detailHeaderRow}>
              <div className={styles.detailIdentity}>
                <p className={styles.sectionEyebrow}>Host Detail</p>
                <div className={styles.detailTitleRow}>
                  <h2 className={styles.sectionTitle}>{selectedRanking}</h2>
                  <div className={`${styles.totalPill} ${styles.detailCreditPill}`.trim()}>
                    <span>{hasHostDetailFilters(detailFilters) ? 'Filtered Credit' : '7-Day Credit'}</span>
                    <strong>{formatCurrency(filteredSelectedHostCreditTotal)}</strong>
                  </div>
                </div>
              </div>
              <div className={styles.detailInlineFilters}>
                <div className={styles.field}>
                  <label className={styles.detailFilterLabel}>Channel</label>
                  <select
                    className={styles.select}
                    value={detailFilters.channel}
                    onChange={(event) => setDetailFilters((prev) => ({ ...prev, channel: event.target.value }))}
                  >
                    <option value="ALL">All Channels</option>
                    <option value="TIKTOK">TikTok</option>
                    <option value="SHOPEE">Shopee</option>
                  </select>
                </div>

                <div className={styles.field}>
                  <label className={styles.detailFilterLabel}>Type</label>
                  <select
                    className={styles.select}
                    value={detailFilters.type}
                    onChange={(event) => setDetailFilters((prev) => ({
                      ...prev,
                      type: event.target.value,
                      partner: event.target.value === 'PAIRING' ? prev.partner : 'ALL',
                    }))}
                  >
                    <option value="ALL">All Types</option>
                    <option value="STANDALONE">Standalone</option>
                    <option value="PAIRING">Pairing</option>
                  </select>
                </div>

                {detailFilters.type === 'PAIRING' ? (
                  <div className={styles.field}>
                    <label className={styles.detailFilterLabel}>Pairing With</label>
                    <select
                      className={styles.select}
                      value={detailFilters.partner}
                      onChange={(event) => setDetailFilters((prev) => ({ ...prev, partner: event.target.value }))}
                    >
                      <option value="ALL">All Partners</option>
                      {detailPartnerOptions.map((partnerName) => (
                        <option key={partnerName} value={partnerName}>{partnerName}</option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                className={styles.detailCloseButton}
                onClick={() => setSelectedRanking(null)}
                aria-label="Close host detail"
                title="Close"
              >
                ×
              </button>
            </div>

            <div className={styles.detailDateFilterRow}>
              <div className={styles.field}>
                <label className={styles.detailFilterLabel}>Date From</label>
                <input
                  type="date"
                  className={styles.input}
                  value={detailFilters.date_from}
                  max={detailFilters.date_to || undefined}
                  onChange={(event) => setDetailFilters((prev) => ({ ...prev, date_from: event.target.value }))}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.detailFilterLabel}>Date To</label>
                <input
                  type="date"
                  className={styles.input}
                  value={detailFilters.date_to}
                  min={detailFilters.date_from || undefined}
                  onChange={(event) => setDetailFilters((prev) => ({ ...prev, date_to: event.target.value }))}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.detailFilterLabel}>Time From</label>
                <input
                  type="time"
                  className={styles.input}
                  value={detailFilters.time_from}
                  onChange={(event) => setDetailFilters((prev) => ({ ...prev, time_from: event.target.value }))}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.detailFilterLabel}>Time To</label>
                <input
                  type="time"
                  className={styles.input}
                  value={detailFilters.time_to}
                  onChange={(event) => setDetailFilters((prev) => ({ ...prev, time_to: event.target.value }))}
                />
              </div>
            </div>

            {deleteError ? <p role="alert" className={styles.detailDeleteError}>{deleteError}</p> : null}

            <div className={styles.detailTableWrap}>
              <table className={styles.detailTable}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Channel</th>
                    <th>Type</th>
                    <th>Host</th>
                    <th>Pairing</th>
                    <th>Wearing Product</th>
                    <th>Partner Product</th>
                    <th>Credit</th>
                    {showDeleteColumn ? <th>Action</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {filteredSelectedHostCredits.map((item) => (
                    <tr key={item.id}>
                      <td>{formatDate(item.session_date)}</td>
                      <td>
                        {formatSessionTimeRange(item.session_date, item.session_start_time, item.session_end_date, item.session_end_time)}
                      </td>
                      <td>{formatSalesChannel(item.sales_channel)}</td>
                      <td>{item.session_type === 'PAIRING' ? 'Pairing' : 'Standalone'}</td>
                      <td>{item.host_display_name_snapshot || '-'}</td>
                      <td>{item.partner_display_name_snapshot || '-'}</td>
                      <td>{item.wearing_product_sku || '-'}</td>
                      <td>{item.partner_wearing_product_sku || '-'}</td>
                      <td>{formatCurrency(item.credited_amount)}</td>
                      {showDeleteColumn ? <td>
                        {canDeleteHostSession(item) ? (
                          <button
                            type="button"
                            className={styles.detailDeleteButton}
                            onClick={() => deleteHostSession(item)}
                            disabled={Boolean(deletingSessionId) || (Boolean(item.live_run_id) && String(latestSessionByRun.get(String(item.live_run_id))?.id) !== String(item.session_id))}
                            title={item.live_run_id && String(latestSessionByRun.get(String(item.live_run_id))?.id) !== String(item.session_id) ? 'Only the latest checkpoint can be deleted' : 'Delete session and its credits'}
                          >{deletingSessionId === item.session_id ? 'Deleting...' : 'Delete'}</button>
                        ) : null}
                      </td> : null}
                    </tr>
                  ))}
                  {!filteredSelectedHostCredits.length ? (
                    <tr>
                      <td colSpan={showDeleteColumn ? 10 : 9} className={styles.detailEmptyCell}>{hasHostDetailFilters(detailFilters) ? 'No sessions match the selected filters.' : 'No sessions in the last 7 days.'}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}


