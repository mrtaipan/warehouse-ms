'use client'

import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/utils/supabase/browser'
import { ADMIN_EMAIL } from '@/utils/permissions'
import { getRolesForPermissionCode } from '@/utils/role-permissions'
import { readFileAsDataUrl } from '../shared'
import RegularReQcWorkflow from '@/components/regular-reqc-workflow'
import ArklineReQcSourceSwitch from '@/components/arkline-reqc-source-switch'
import ArklineLoanReqcAllocation from '@/components/arkline-loan-reqc-allocation'
import { loadArklineReQcLoanSources } from '@/utils/arkline-reqc-loan-sources.mjs'
import { loadProductCatalog, withCurrentProductLabels } from '@/utils/product-catalog-display.mjs'

const supabase = createClient()
const PRODUCT_PHOTOS_BUCKET = 'product-photos'
const ARKLINE_PO_TABLE_CANDIDATES = ['arkline_pos', 'dir_arkline_purchase_orders', 'dir_arkline_po', 'dir_arkline_pos']
const ARKLINE_PO_ITEM_TABLE_CANDIDATES = ['arkline_po_items', 'dir_arkline_purchase_order_items', 'dir_arkline_po_items', 'dir_arkline_pos_items']

function getTodayLocalDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function getDateOnly(value) {
  const rawValue = String(value || '').trim()
  if (!rawValue) {
    return ''
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(rawValue)) {
    return rawValue
  }

  const parsedDate = new Date(rawValue)
  if (Number.isNaN(parsedDate.getTime())) {
    return rawValue.slice(0, 10)
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(parsedDate)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function formatQty(value) {
  return Number(value || 0).toLocaleString('en-US')
}

function formatVariantValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean).join(', ')
  }

  if (value && typeof value === 'object') {
    return Object.values(value).map((item) => String(item || '').trim()).filter(Boolean).join(', ')
  }

  return String(value || '').trim()
}

function getRegularVariantLabel(row = {}) {
  return (
    formatVariantValue(row.variant_names) ||
    formatVariantValue(row.variant_name) ||
    formatVariantValue(row.variant_label) ||
    formatVariantValue(row.variant_code) ||
    formatVariantValue(row.model_color) ||
    ''
  )
}

function getCatalogVariantLabel(variant = {}) {
  return (
    formatVariantValue(variant.variant_name) ||
    formatVariantValue(variant.variant_label) ||
    formatVariantValue(variant.variant_code) ||
    'VARIANT'
  )
}

function getRegularBrandLabel(row = {}) {
  return String(row.brand_name || row.brands?.brand_name || row.brand || '').trim().toUpperCase()
}

function getRegularCategoryLabel(row = {}) {
  return String(
    row.item_type_sub_category ||
      row.sub_category_name ||
      row.category_name ||
      row.categories?.full_name ||
      row.categories?.category_name ||
      row.category ||
      ''
  )
    .trim()
    .toUpperCase()
}

function getRegularModelVariantLabel(row = {}) {
  const modelName = String(row.model_name || '').trim().toUpperCase()
  const variantName = String(row.model_color || getRegularVariantLabel(row) || '').trim().toUpperCase()
  if (!modelName && !variantName) return 'Choose model'
  if (!variantName) return modelName
  if (!modelName) return variantName
  return `${modelName} - ${variantName}`
}

function getRegularModelName(row = {}) {
  return String(row.model_name || '').trim().toUpperCase() || 'CHOOSE MODEL'
}

function getRegularVariantName(row = {}) {
  return String(row.model_color || getRegularVariantLabel(row) || '').trim().toUpperCase() || 'NO VARIANT'
}

function getCategoryPath(categoryId, categoryMap) {
  const path = []
  let current = categoryMap.get(Number(categoryId))

  while (current) {
    path.unshift(current)
    current = current.parent_id ? categoryMap.get(Number(current.parent_id)) : null
  }

  return path
}

function getSafeStorageSegment(value, fallback = 'item') {
  return (
    String(value || fallback)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || fallback
  )
}

function getProductPhotoBasePathFromRow(row = {}, categoryMap = new Map()) {
  const categoryPath = row.category_id
    ? getCategoryPath(row.category_id, categoryMap)
    : String(row.category_name || '')
        .split('>')
        .map((item) => ({ category_name: item.trim() }))
        .filter((item) => item.category_name)
  const [category = null, ...subCategories] = categoryPath
  const subcategory = subCategories.map((item) => item.category_name).filter(Boolean).join('-') || row.category_name

  return [
    getSafeStorageSegment(row.brand_name || row.brands?.brand_name, 'brand'),
    getSafeStorageSegment(category?.category_name || row.category_name, 'category'),
    getSafeStorageSegment(subcategory, 'subcategory'),
    getSafeStorageSegment(row.model_name, 'model'),
  ].join('/')
}

function getStablePhotoFileName(name, extension = 'jpg') {
  return `${getSafeStorageSegment(name, 'model')}.${extension}`
}

function getItemTypeSubcategoryLabel(categoryId, categoryMap, fallback = '') {
  const path = getCategoryPath(categoryId, categoryMap)
  const itemType = path[path.length - 1] || null
  const subCategory = path.length > 1 ? path[path.length - 2] : null

  if (itemType && subCategory) {
    return `${itemType.category_name || ''} ${subCategory.category_name || ''}`.trim().toUpperCase()
  }

  return String(itemType?.category_name || fallback || '').trim().toUpperCase()
}

function getRegularProductIdentityLabel(row = {}) {
  return [row.brand_name, row.category_name].map((item) => String(item || '').trim()).filter(Boolean).join(' ') || 'NO PRODUCT IDENTITY'
}

function normalizeInboundUnloadRow(row = {}) {
  return {
    ...row,
    brand_name: getRegularBrandLabel(row),
    category_name: getRegularCategoryLabel(row),
    model_color: getRegularVariantLabel(row).trim().toUpperCase(),
  }
}

function normalizeQcItemRow(row = {}) {
  return {
    ...row,
    model_color: String(row.variant_name || row.model_color || '').trim().toUpperCase(),
    original_model_color: String(row.original_variant_name || row.original_model_color || '').trim().toUpperCase(),
  }
}

function getExpectedRowKey(row = {}) {
  const baseKey = getProductIdentityKey(row)
  return row.is_sample || !row.model_color ? `${baseKey}::SOURCE:${row.id || row.source_id || ''}` : baseKey
}

async function loadInboundUnloadRows(inboundId) {
  const coreSelect = 'id, inbound_id, brand_id, category_id, product_model_id, product_model_variant_id, model_name, qty, pic_name, is_sample, koli_sequence, photo_url'
  const receivingStatusSelect = `${coreSelect}, qc_receiving_status, qc_receiving_closed_at, qc_receiving_closed_by`
  const relationSelect = `${coreSelect}, brands:dir_brands!brand_id(id, brand_name), categories:dir_categories!category_id(id, category_name, full_name)`
  const receivingStatusRelationSelect = `${receivingStatusSelect}, brands:dir_brands!brand_id(id, brand_name), categories:dir_categories!category_id(id, category_name, full_name)`
  const selectCandidates = [
    `${receivingStatusRelationSelect}, variant_name`,
    receivingStatusRelationSelect,
    `${receivingStatusSelect}, variant_name`,
    receivingStatusSelect,
    `${relationSelect}, variant_name`,
    relationSelect,
    `${coreSelect}, variant_name`,
    coreSelect,
  ]
  let lastError = null

  for (const selectClause of selectCandidates) {
    const result = await supabase
      .from('inbound_unload')
      .select(selectClause)
      .eq('inbound_id', inboundId)
      .order('koli_sequence', { ascending: true })

    if (!result.error) {
      return { data: (result.data || []).map(normalizeInboundUnloadRow), error: null }
    }

    lastError = result.error
  }

  return { data: [], error: lastError }
}

async function loadAllRows(buildQuery) {
  const pageSize = 1000
  const rows = []

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1)
    if (error) return { data: null, error }
    rows.push(...(data || []))
    if (!data || data.length < pageSize) return { data: rows, error: null }
  }
}

const styles = {
  wrapper: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  card: {
    background: '#fff',
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    padding: '18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '16px',
    flexWrap: 'wrap',
  },
  title: {
    margin: 0,
    fontSize: '24px',
    fontWeight: '800',
  },
  subtitle: {
    margin: '6px 0 0',
    color: '#6b7280',
    fontSize: '13px',
    lineHeight: 1.6,
  },
  sectionTitle: {
    margin: 0,
    fontSize: '18px',
    fontWeight: '800',
  },
  sectionSubtitle: {
    margin: '4px 0 0',
    color: '#6b7280',
    fontSize: '13px',
    lineHeight: 1.6,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: '16px',
  },
  compactGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    gap: '16px',
  },
  modeRow: {
    display: 'flex',
    gap: '12px',
    flexWrap: 'wrap',
  },
  modeSwitchRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  reQcMenu: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    left: 0,
    zIndex: 20,
    minWidth: '100%',
    padding: '4px',
    border: '1px solid #d1d5db',
    borderRadius: '8px',
    background: '#fff',
    boxShadow: '0 8px 20px rgba(17, 24, 39, 0.1)',
  },
  reQcMenuOption: {
    display: 'block',
    width: '100%',
    padding: '10px 12px',
    border: 0,
    borderRadius: '4px',
    background: 'transparent',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '600',
    textAlign: 'left',
    cursor: 'pointer',
  },
  reQcMenuOptionActive: {
    background: '#f3f4f6',
  },
  modeButton: {
    minHeight: '40px',
    padding: '0 14px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: '12px',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  modeButtonActive: {
    background: '#111827',
    color: '#fff',
    borderColor: '#111827',
  },
  modeButtonDisabled: {
    opacity: 0.55,
    cursor: 'not-allowed',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  label: {
    fontSize: '14px',
    fontWeight: '600',
    color: '#111827',
  },
  helperText: {
    fontSize: '12px',
    color: '#6b7280',
  },
  comboBox: {
    position: 'relative',
  },
  comboList: {
    position: 'absolute',
    top: 'calc(100% + 8px)',
    left: 0,
    right: 0,
    zIndex: 30,
    maxHeight: '240px',
    overflowY: 'auto',
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    background: '#fff',
    boxShadow: '0 18px 40px rgba(15, 23, 42, 0.12)',
    padding: '8px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  comboOption: {
    border: '1px solid #e5e7eb',
    borderRadius: '10px',
    background: '#fff',
    color: '#111827',
    padding: '10px 12px',
    textAlign: 'left',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  comboOptionMeta: {
    fontSize: '11px',
    color: '#6b7280',
    fontWeight: '600',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
  },
  grnOptionDone: {
    background: '#f0fdf4',
    color: '#166534',
  },
  grnOptionActive: {
    background: '#f8fafc',
  },
  grnOptionDoneActive: {
    background: '#dcfce7',
    color: '#14532d',
  },
  input: {
    height: '40px',
    padding: '0 12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: '10px',
    fontSize: '13px',
    width: '100%',
  },
  inputDisabled: {
    background: '#f3f4f6',
    borderColor: '#e5e7eb',
    color: '#9ca3af',
    cursor: 'not-allowed',
  },
  inputDone: {
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
    color: '#166534',
    fontWeight: '700',
  },
  select: {
    height: '40px',
    padding: '0 12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: '10px',
    fontSize: '13px',
    background: '#fff',
    width: '100%',
  },
  selectDisabled: {
    background: '#f3f4f6',
    borderColor: '#e5e7eb',
    color: '#9ca3af',
    cursor: 'not-allowed',
  },
  readonlyBox: {
    minHeight: '40px',
    padding: '10px 12px',
    border: '1px solid #e5e7eb',
    borderRadius: '10px',
    background: '#f9fafb',
    fontSize: '13px',
    display: 'flex',
    alignItems: 'center',
  },
  buttonRow: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '12px',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  primaryButton: {
    height: '40px',
    padding: '0 16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: '10px',
    background: '#111827',
    color: '#fff',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  secondaryButton: {
    height: '40px',
    padding: '0 16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: '10px',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  buttonDisabled: {
    background: '#e5e7eb',
    borderColor: '#e5e7eb',
    color: '#9ca3af',
    cursor: 'not-allowed',
  },
  iconButton: {
    width: '30px',
    height: '30px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    borderRadius: '999px',
    background: '#fff',
    color: '#111827',
    fontSize: '16px',
    fontWeight: '700',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
  },
  iconButtonDisabled: {
    background: '#f3f4f6',
    borderColor: '#e5e7eb',
    color: '#9ca3af',
    cursor: 'not-allowed',
  },
  compactAllocationSelect: {
    height: '32px',
    fontSize: '11px',
    padding: '0 8px',
    width: '100%',
    minWidth: 0,
  },
  compactAllocationInput: {
    height: '32px',
    fontSize: '11px',
    padding: '0 8px',
    width: '100%',
    minWidth: 0,
  },
  summaryGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '10px',
  },
  summaryCard: {
    background: '#f9fafb',
    border: '1px solid #e5e7eb',
    borderRadius: '14px',
    padding: '14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  summaryLabel: {
    fontSize: '12px',
    fontWeight: '700',
    textTransform: 'uppercase',
    color: '#6b7280',
  },
  summaryValue: {
    fontSize: '20px',
    fontWeight: '800',
    color: '#111827',
  },
  sourceList: {
    display: 'flex',
    flexWrap: 'nowrap',
    gap: '14px',
    overflowX: 'auto',
    padding: '0 4px 0 0',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: '#e5e7eb',
    scrollbarWidth: 'thin',
    WebkitOverflowScrolling: 'touch',
  },
  sourceListWrap: {
    position: 'relative',
  },
  sourceListArrow: {
    position: 'absolute',
    top: 0,
    bottom: '1px',
    width: '32px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
    color: '#64748b',
    fontSize: '20px',
    fontWeight: '800',
  },
  sourceListArrowLeft: {
    left: 0,
    background: 'linear-gradient(90deg, #ffffff 42%, rgba(255,255,255,0))',
  },
  sourceListArrowRight: {
    right: 0,
    background: 'linear-gradient(90deg, rgba(255,255,255,0), #ffffff 58%)',
  },
  sourceChip: {
    position: 'relative',
    flex: '0 0 auto',
    minHeight: '34px',
    padding: '0 0 7px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderLeftWidth: 0,
    borderBottomWidth: '3px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    background: 'transparent',
    color: '#8a817a',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  sourceChipActive: {
    borderBottomColor: '#f59e0b',
    color: '#9a3412',
    fontWeight: '800',
  },
  sourceChipDone: {
    background: 'transparent',
    borderBottomColor: 'transparent',
    color: '#64748b',
  },
  sourceChipDoneActive: {
    background: 'transparent',
    borderBottomColor: '#f59e0b',
    color: '#9a3412',
    fontWeight: '800',
  },
  sourceChipDisabled: {
    background: 'transparent',
    borderBottomColor: 'transparent',
    color: '#9ca3af',
    cursor: 'not-allowed',
  },
  sourceStatusBanner: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 14px',
    borderRadius: '14px',
    border: '1px solid #86efac',
    background: '#f0fdf4',
    color: '#166534',
    fontSize: '13px',
    fontWeight: '700',
    flexWrap: 'wrap',
  },
  sourceVarianceBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '12px 14px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#e5e7eb',
    borderRadius: '12px',
    background: '#f9fafb',
    flexWrap: 'wrap',
  },
  sourceVarianceStats: {
    display: 'flex',
    alignItems: 'center',
    gap: '16px',
    flexWrap: 'wrap',
  },
  sourceMetric: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  sourceMetricLabel: {
    color: '#64748b',
    fontSize: '11px',
    fontWeight: '700',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
  },
  sourceMetricValue: {
    color: '#111827',
    fontSize: '16px',
    fontWeight: '800',
    fontVariantNumeric: 'tabular-nums',
  },
  sourceStatusPill: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '28px',
    padding: '0 10px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#d1d5db',
    background: '#fff',
    color: '#374151',
    fontSize: '12px',
    fontWeight: '800',
  },
  sourceStatusPillGood: {
    borderColor: '#bbf7d0',
    background: '#f0fdf4',
    color: '#166534',
  },
  sourceStatusPillWarning: {
    borderColor: '#fed7aa',
    background: '#fff7ed',
    color: '#9a3412',
  },
  sourceStatusPillDanger: {
    borderColor: '#fecaca',
    background: '#fef2f2',
    color: '#b91c1c',
  },
  closeShortageButton: {
    height: '34px',
    padding: '0 12px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: '#fecaca',
    borderRadius: '9px',
    background: '#fff',
    color: '#b91c1c',
    fontSize: '12px',
    fontWeight: '800',
    cursor: 'pointer',
  },
  modelRow: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    border: '1px solid #e5e7eb',
    borderRadius: '16px',
    background: '#fff',
  },
  modelRowTop: {
    display: 'grid',
    gridTemplateColumns: '96px 1.4fr 1fr',
    columnGap: '20px',
    rowGap: '12px',
    alignItems: 'center',
    paddingRight: '76px',
  },
  modelRowActions: {
    position: 'absolute',
    top: '12px',
    right: '12px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  allocationWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    paddingTop: '14px',
    borderTop: '1px solid #e5e7eb',
  },
  thumb: {
    width: '84px',
    height: '84px',
    objectFit: 'cover',
    borderRadius: '14px',
    border: '1px solid #e5e7eb',
    background: '#fff',
  },
  thumbEmpty: {
    width: '84px',
    height: '84px',
    borderRadius: '14px',
    border: '1px solid #e5e7eb',
    background: '#f9fafb',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#9ca3af',
    fontSize: '12px',
    fontWeight: '700',
  },
  thumbButton: {
    width: '84px',
    height: '84px',
    border: 'none',
    background: 'transparent',
    padding: 0,
    cursor: 'pointer',
  },
  modelMeta: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  modelName: {
    fontWeight: '700',
    color: '#111827',
    fontSize: '15px',
  },
  modelVariantLine: {
    margin: 0,
    color: '#111827',
    fontSize: '15px',
    fontWeight: '800',
    lineHeight: 1.4,
  },
  variantBadge: {
    alignSelf: 'flex-start',
    padding: '3px 8px',
    borderRadius: '7px',
    border: '1px solid #e5e7eb',
    background: '#f9fafb',
    color: '#8a817a',
    fontSize: '11px',
    fontWeight: '800',
    letterSpacing: '0.04em',
  },
  qtyPair: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '10px',
  },
  infoText: {
    margin: 0,
    color: '#6b7280',
    fontSize: '12px',
  },
  allocationCard: {
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    padding: '14px',
    background: '#f9fafb',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  errorText: {
    margin: 0,
    color: '#dc2626',
  },
  successText: {
    margin: 0,
    color: '#16a34a',
  },
  emptyText: {
    margin: 0,
    color: '#6b7280',
  },
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(17, 24, 39, 0.4)',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '24px',
    zIndex: 40,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    WebkitOverflowScrolling: 'touch',
  },
  modal: {
    width: '100%',
    maxWidth: '720px',
    maxHeight: 'calc(100dvh - 48px)',
    overflowY: 'auto',
    background: '#fff',
    borderRadius: '18px',
    padding: '18px',
    border: '1px solid #e5e7eb',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    margin: 'auto 0',
  },
  modalGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: '12px',
  },
  modelCardButton: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px',
    border: '1px solid #d1d5db',
    borderRadius: '12px',
    background: '#fff',
    cursor: 'pointer',
    textAlign: 'left',
  },
  photoPreviewOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 60,
    background: 'rgba(17, 24, 39, 0.72)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
  },
  photoPreviewWrap: {
    position: 'relative',
    display: 'inline-flex',
  },
  photoPreviewImage: {
    maxWidth: 'calc(100vw - 48px)',
    maxHeight: 'calc(100vh - 48px)',
    width: 'auto',
    height: 'auto',
    objectFit: 'contain',
  },
  photoPreviewClose: {
    position: 'absolute',
    top: '8px',
    right: '8px',
    width: '32px',
    height: '32px',
    border: 'none',
    borderRadius: '999px',
    background: 'rgba(17, 24, 39, 0.72)',
    color: '#fff',
    fontSize: '18px',
    fontWeight: '800',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
}

function createDefaultModelRow(expectedRow) {
  return {
    id: `expected-${expectedRow.id}`,
    source_id: expectedRow.id,
    model_id: expectedRow.product_model_id ? String(expectedRow.product_model_id) : '',
    product_model_variant_id: expectedRow.product_model_variant_id || null,
    model_name: expectedRow.model_name || '',
    model_color: expectedRow.model_color || '',
    original_model_name: expectedRow.model_name || '',
    original_model_color: expectedRow.model_color || '',
    brand_id: expectedRow.brand_id || null,
    category_id: expectedRow.category_id || null,
    brand_name: expectedRow.brand_name || '',
    category_name: expectedRow.category_name || '',
    pic_name: expectedRow.pic_name || '',
    model_replaced: false,
    qty_in: Number(expectedRow.qty || 0),
    qty_qc: String(expectedRow.qty || 0),
    photo_url: expectedRow.photo_url || '',
    allocations: [],
  }
}

function normalizeArklineProduct(row) {
  if (!row || row.is_active === false) {
    return null
  }

  const modelName = row.nama_produk || row.product_name || row.model_name || row.name || row.product_label || ''
  if (!String(modelName).trim()) {
    return null
  }

  return {
    id: String(row.sku_induk || row.id || row.nama_produk || '').trim().toUpperCase(),
    model_name: String(modelName).trim().toUpperCase(),
    model_color: String(row.warna || row.model_color || row.color || row.variant || '').trim().toUpperCase(),
    photo_url: row.foto_url || row.photo_url || row.image_url || row.image || '',
    category_name: String(row.kategori_produk || row.category_name || '').trim().toUpperCase(),
    procurement_category: String(row.kategori_pengadaan || '').trim().toUpperCase(),
    parent_sku: String(row.sku_induk || '').trim().toUpperCase(),
  }
}

function normalizeArklinePo(row) {
  if (!row) {
    return null
  }

  const poNumber = row.po_id || row.po_number || row.po_code || row.code || row.po_name || row.name || ''
  if (!String(poNumber).trim()) {
    return null
  }

  return {
    id: String(row.po_id || row.id || poNumber).trim().toUpperCase(),
    po_number: String(poNumber).trim().toUpperCase(),
    status: String(row.status || '').trim(),
    include_ppn: row.include_ppn !== false,
    finance_resolved: row.finance_resolved === true,
  }
}

function normalizeArklineProgressStatus(value) {
  const normalized = String(value || '').trim().toUpperCase()
  if (normalized === 'COMPLETED') return 'Completed'
  if (['ON PROGRESS', 'IN PROGRESS', 'ONGOING'].includes(normalized)) return 'On Progress'
  return 'Initiated'
}

function isPaidArklinePayment(row) {
  return String(row?.status || '').trim().toUpperCase() === 'PAID' || Boolean(row?.paid_at)
}

function normalizeArklinePoItem(row, productsById, poLabel) {
  if (!row) {
    return null
  }

  const linkedProduct =
    productsById[
      String(row.sku_induk || row.product_id || row.arkline_product_id || row.dir_arkline_product_id || '')
        .trim()
        .toUpperCase()
    ] || null
  const modelName =
    row.nama_produk ||
    row.product_name ||
    row.model_name ||
    row.name ||
    linkedProduct?.model_name ||
    linkedProduct?.name ||
    ''

  if (!String(modelName).trim()) {
    return null
  }

  const quantity =
    Number(
      row.qty ??
        row.quantity ??
        row.po_qty ??
        row.ordered_qty ??
        row.total_qty ??
        row.request_qty ??
        0
    ) || 0

  return {
    key: `po-item:${row.id}`,
    id: row.id,
    po_id: String(row.po_id || '').trim().toUpperCase(),
    sku_induk: String(row.sku_induk || linkedProduct?.parent_sku || '').trim().toUpperCase(),
    model_name: String(modelName).trim().toUpperCase(),
    model_color: String(linkedProduct?.model_color || linkedProduct?.warna || row.warna || row.model_color || row.color || `PO ${poLabel}` || '')
      .trim()
      .toUpperCase(),
    photo_url: row.foto_url || row.photo_url || linkedProduct?.foto_url || linkedProduct?.photo_url || '',
    qty_in: quantity,
    po_label: poLabel,
  }
}

function buildModelRowsFromPersisted(baseRows, existingPlanRows) {
  const rowMap = new Map()

  baseRows.forEach((row) => {
    rowMap.set(getModelKey(row.model_name, row.model_color), {
      ...row,
      allocations: row.allocations || [],
      startedAllocations: row.startedAllocations || [],
    })
  })

  existingPlanRows.forEach((planRow) => {
    const key = getModelKey(planRow.model_name, planRow.model_color)
    const existingRow =
      rowMap.get(key) ||
      {
        id: `saved-${planRow.id}`,
        source_id: null,
        model_id: '',
        model_name: planRow.model_name || '',
        model_color: planRow.model_color || '',
        qty_in: Number(planRow.expected_qty || 0),
        photo_url: planRow.photo_url || '',
        allocations: [],
        startedAllocations: [],
      }

    existingRow.photo_url = existingRow.photo_url || planRow.photo_url || ''
    if (planRow.status === 'queued') {
      existingRow.allocations = [
        ...(existingRow.allocations || []),
        {
          id: `alloc-saved-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    } else {
      existingRow.startedAllocations = [
        ...(existingRow.startedAllocations || []),
        {
          id: `alloc-started-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    }

    rowMap.set(key, existingRow)
  })

  return Array.from(rowMap.values()).sort((a, b) => getModelKey(a.model_name, a.model_color).localeCompare(getModelKey(b.model_name, b.model_color)))
}

async function loadFirstExistingRows(tableNames) {
  let lastError = null

  for (const tableName of tableNames) {
    const result = await supabase.from(tableName).select('*')

    if (!result.error) {
      return { data: result.data || [], tableName }
    }

    lastError = result.error
  }

  return { data: [], tableName: null, error: lastError }
}

function getModelKey(modelName, modelColor) {
  return `${String(modelName || '').trim().toUpperCase()}::${String(modelColor || '').trim().toUpperCase()}`
}

function getProductRowIdentityKey(row = {}) {
  const sourceId = Number(row.inbound_unload_id || row.source_id || row.id || 0)
  const variantId = Number(row.product_model_variant_id || row.variant_id || 0)
  const modelId = Number(row.product_model_id || row.model_id || 0)

  if (variantId) {
    return `variant:${variantId}`
  }

  if (modelId) {
    return `model:${modelId}`
  }

  if (sourceId) {
    return `source:${sourceId}`
  }

  return `text:${getModelKey(row.model_name, row.model_color || row.variant_name)}`
}

function getProductIdentityKey(row = {}) {
  return [
    Number(row.brand_id || 0),
    Number(row.category_id || 0),
    getProductRowIdentityKey(row),
    String(row.model_name || '').trim().toUpperCase(),
    String(row.model_color || row.variant_name || '').trim().toUpperCase(),
  ].join('::')
}

function getArklineProductLabel(product) {
  if (!product) {
    return ''
  }

  return product.model_name || ''
}

function hydrateArklinePlanRows(rows, fallbackColor) {
  return (rows || []).map((item) => ({
    ...item,
    model_color: String(item.model_color || fallbackColor || '').trim().toUpperCase(),
  }))
}

function buildArklineProductRows(baseRows, existingPlanRows) {
  const rowMap = new Map()

  baseRows.forEach((row) => {
    rowMap.set(getModelKey(row.model_name, row.model_color), {
      ...row,
      allocations: [],
      startedAllocations: [],
    })
  })

  existingPlanRows.forEach((planRow) => {
    const key = getModelKey(planRow.model_name, planRow.model_color)
    const existingRow =
      rowMap.get(key) ||
      {
        id: `saved-${planRow.id}`,
        source_id: null,
        model_id: '',
        model_name: planRow.model_name || '',
        model_color: planRow.model_color || fallbackColor || '',
        qty_in: 0,
        qty_qc: '',
        photo_url: planRow.photo_url || '',
        allocations: [],
        startedAllocations: [],
      }

    existingRow.model_name = existingRow.model_name || planRow.model_name || ''
    existingRow.model_color = existingRow.model_color || planRow.model_color || fallbackColor || ''
    existingRow.photo_url = existingRow.photo_url || planRow.photo_url || ''

    if (planRow.status === 'queued') {
      existingRow.allocations = [
        ...(existingRow.allocations || []),
        {
          id: `alloc-saved-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    } else {
      existingRow.startedAllocations = [
        ...(existingRow.startedAllocations || []),
        {
          id: `alloc-started-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    }

    rowMap.set(key, existingRow)
  })

  return Array.from(rowMap.values()).sort((a, b) => getModelKey(a.model_name, a.model_color).localeCompare(getModelKey(b.model_name, b.model_color)))
}

function getSourceTasks(source, qcItems) {
  if (!source?.sourceId) {
    return []
  }

  const sourceRowIds = new Set((source.rows || []).map((row) => Number(row.id)).filter(Boolean))
  sourceRowIds.add(Number(source.sourceId))
  return (qcItems || []).filter((item) => sourceRowIds.has(Number(item.inbound_unload_id)))
}

function getReceivingStatus(row = {}) {
  return String(row.qc_receiving_status || 'OPEN').trim().toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN'
}

function buildQtyBySourceProduct(rows, getSourceId, getProductKey, getQty) {
  const qtyBySource = new Map()

  ;(rows || []).forEach((row) => {
    const sourceId = Number(getSourceId(row) || 0)
    if (!sourceId) return

    const productKey = getProductKey(row)
    const productQtyMap = qtyBySource.get(sourceId) || new Map()
    productQtyMap.set(productKey, Math.max(Number(productQtyMap.get(productKey) || 0), Number(getQty(row) || 0)))
    qtyBySource.set(sourceId, productQtyMap)
  })

  return qtyBySource
}

function sumQtyBySourceProduct(qtyBySource) {
  return Array.from(qtyBySource.values()).reduce(
    (sum, productQtyMap) =>
      sum + Array.from(productQtyMap.values()).reduce((sourceSum, qty) => sourceSum + Number(qty || 0), 0),
    0
  )
}

function getModelRowsQuantitySummary(rows = []) {
  const expectedQtyByProduct = buildQtyBySourceProduct(
    rows,
    (row) => row.source_id || row.id,
    (row) => getProductIdentityKey(row),
    (row) => row.qty_in
  )
  const qcInQtyByProduct = buildQtyBySourceProduct(
    rows,
    (row) => row.source_id || row.id,
    (row) => getProductIdentityKey(row),
    (row) => row.qty_qc
  )
  const expectedQty = sumQtyBySourceProduct(expectedQtyByProduct)
  const qcInQty = sumQtyBySourceProduct(qcInQtyByProduct)

  return {
    expectedQty,
    qcInQty,
    varianceQty: qcInQty - expectedQty,
  }
}

function getSourceAllocationCoverage(source, qcItems) {
  const sourceTasks = getSourceTasks(source, qcItems)
  const expectedQtyBySourceId = buildQtyBySourceProduct(
    source?.rows || [],
    (row) => row.id,
    (row) => getExpectedRowKey(row),
    (row) => row.qty
  )
  const plannedQtyBySourceId = buildQtyBySourceProduct(
    sourceTasks,
    (row) => row.inbound_unload_id,
    (row) => getProductRowIdentityKey(row),
    (row) => row.qty_in
  )

  const plannedSourceIds = new Set([...expectedQtyBySourceId.keys(), ...plannedQtyBySourceId.keys()])
  const expectedQty = sumQtyBySourceProduct(expectedQtyBySourceId)
  const qcInQty = sumQtyBySourceProduct(plannedQtyBySourceId)
  const plannedQty = Array.from(plannedSourceIds).reduce((sum, sourceId) => {
    const productQtyMap = plannedQtyBySourceId.get(sourceId)
    if (productQtyMap) {
      return sum + Array.from(productQtyMap.values()).reduce((sourceSum, qty) => sourceSum + Number(qty || 0), 0)
    }

    const expectedProductQtyMap = expectedQtyBySourceId.get(sourceId)
    return sum + Array.from(expectedProductQtyMap?.values() || []).reduce((sourceSum, qty) => sourceSum + Number(qty || 0), 0)
  }, 0)
  const hasShortage = sourceTasks.length > 0 && expectedQty > 0 && qcInQty < expectedQty
  const sourceRows = source?.rows || []
  const sourceRowsClosed = sourceRows.length > 0 && sourceRows.every((item) => getReceivingStatus(item) === 'CLOSED')
  const shortageClosed = !hasShortage || sourceRowsClosed

  return {
    sourceTasks,
    allocatedQty: sourceTasks.reduce((sum, item) => sum + Number(item.allocated_qty || 0), 0),
    plannedQty,
    expectedQty,
    qcInQty,
    varianceQty: qcInQty - expectedQty,
    hasShortage,
    shortageClosed,
    sourceRowsClosed,
  }
}

function getSourceStatus(source, qcItems) {
  const { sourceTasks, allocatedQty, plannedQty, hasShortage, shortageClosed } = getSourceAllocationCoverage(source, qcItems)

  if (!sourceTasks.length) {
    return 'idle'
  }

  const isFullyAllocated = plannedQty > 0 && allocatedQty >= plannedQty

  if (isFullyAllocated && (!hasShortage || shortageClosed) && sourceTasks.every((item) => item.status === 'done')) {
    return 'completed'
  }

  if (sourceTasks.some((item) => item.status !== 'queued')) {
    return 'started'
  }

  return 'planned'
}

function buildSourceOptionsFromUnloadRows(rows = []) {
  const groupedSamples = new Map()
  const groupedKoli = new Map()

  rows.forEach((row) => {
    if (row.is_sample) {
      const sequence = Number(row.koli_sequence || 0)
      const key = `sample:${sequence || row.id}`
      if (!groupedSamples.has(key)) {
        groupedSamples.set(key, {
          key,
          label: sequence ? `Sample ${sequence}` : 'Sample',
          type: 'sample',
          sequence,
          sourceId: row.id,
          rows: [],
        })
      }

      groupedSamples.get(key).rows.push(row)
      return
    }

    const key = `koli:${row.koli_sequence}`
    if (!groupedKoli.has(key)) {
      groupedKoli.set(key, {
        key,
        label: `Koli ${row.koli_sequence}`,
        type: 'koli',
        sourceId: row.id,
        rows: [],
      })
    }

    groupedKoli.get(key).rows.push(row)
  })

  const result = Array.from(groupedSamples.values()).sort(
    (a, b) => Number(a.sequence || 0) - Number(b.sequence || 0) || a.label.localeCompare(b.label, undefined, { numeric: true })
  )

  result.push(...Array.from(groupedKoli.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })))

  return result
}

function buildModelRowsForSource(source, unloadRows, qcItems) {
  if (!source) {
    return []
  }

  const rowMap = new Map()
  const expectedRows = source.rows || []
  const sourceRowIds = new Set(expectedRows.map((row) => Number(row.id)).filter(Boolean))
  sourceRowIds.add(Number(source.sourceId))
  const existingPlanRows = (qcItems || []).filter((item) => sourceRowIds.has(Number(item.inbound_unload_id)))
  const savedSourceRowIds = new Set(existingPlanRows.map((row) => Number(row.inbound_unload_id || 0)).filter(Boolean))

  expectedRows.forEach((row) => {
    if (savedSourceRowIds.has(Number(row.id || 0))) {
      return
    }

    const key = getExpectedRowKey(row)
    const existingRow = rowMap.get(key) || {
      ...createDefaultModelRow(row),
      id: `expected-${source.sourceId}-${key}`,
      qty_in: 0,
      qty_qc: '0',
      has_saved_qc_in: false,
      allocations: [],
    }

    const rowQty = Number(row.qty || 0)
    existingRow.qty_in += rowQty
    existingRow.qty_qc = String(Number(existingRow.qty_qc || 0) + rowQty)
    existingRow.photo_url = existingRow.photo_url || row.photo_url || ''
    rowMap.set(key, existingRow)
  })

  existingPlanRows.forEach((planRow) => {
    const planModelKey = getModelKey(planRow.model_name, planRow.model_color)
    const exactExpectedRow = expectedRows.find((row) => Number(row.id) === Number(planRow.inbound_unload_id)) || null
    const modelExpectedRow = expectedRows.find((row) => getModelKey(row.model_name, row.model_color) === planModelKey) || null
    const isExactSameModel =
      exactExpectedRow && getModelKey(exactExpectedRow.model_name, exactExpectedRow.model_color) === planModelKey
    const matchingExpectedRow =
      isExactSameModel
        ? exactExpectedRow
        : planRow.model_replaced
          ? exactExpectedRow || null
          : modelExpectedRow || exactExpectedRow || null
    const key = isExactSameModel
      ? getExpectedRowKey(exactExpectedRow)
      : `saved:${Number(planRow.inbound_unload_id || 0)}:${planModelKey}`
    const existingRow =
      rowMap.get(key) ||
      {
        id: `saved-${planRow.id}`,
        source_id: matchingExpectedRow?.id || planRow.inbound_unload_id || source.sourceId,
        model_id: planRow.product_model_id
          ? String(planRow.product_model_id)
          : matchingExpectedRow?.product_model_id
            ? String(matchingExpectedRow.product_model_id)
            : '',
        product_model_variant_id: planRow.product_model_variant_id || matchingExpectedRow?.product_model_variant_id || null,
        model_name: planRow.model_name || '',
        model_color: planRow.model_color || '',
        original_model_name: planRow.original_model_name || matchingExpectedRow?.model_name || planRow.model_name || '',
        original_model_color: planRow.original_model_color || matchingExpectedRow?.model_color || planRow.model_color || '',
        brand_id: matchingExpectedRow?.brand_id || planRow.brand_id || null,
        category_id: matchingExpectedRow?.category_id || planRow.category_id || null,
        brand_name: matchingExpectedRow?.brand_name || planRow.brand_name || '',
        category_name: matchingExpectedRow?.category_name || planRow.category_name || '',
        pic_name: matchingExpectedRow?.pic_name || planRow.pic_name || '',
        model_replaced: Boolean(planRow.model_replaced),
        qty_in: Number(matchingExpectedRow?.qty || 0),
        qty_qc: String(planRow.qty_in || 0),
        has_saved_qc_in: true,
        photo_url: planRow.photo_url || matchingExpectedRow?.photo_url || '',
        allocations: [],
        startedAllocations: [],
      }

    existingRow.model_id =
      existingRow.model_id ||
      (planRow.product_model_id
        ? String(planRow.product_model_id)
        : matchingExpectedRow?.product_model_id
          ? String(matchingExpectedRow.product_model_id)
          : '')
    existingRow.product_model_variant_id = existingRow.product_model_variant_id || planRow.product_model_variant_id || matchingExpectedRow?.product_model_variant_id || null
    existingRow.model_name = planRow.model_name || existingRow.model_name || ''
    existingRow.model_color = planRow.model_color || existingRow.model_color || ''
    existingRow.original_model_name =
      planRow.original_model_name || existingRow.original_model_name || matchingExpectedRow?.model_name || planRow.model_name || ''
    existingRow.original_model_color =
      planRow.original_model_color || existingRow.original_model_color || matchingExpectedRow?.model_color || planRow.model_color || ''
    existingRow.brand_id = existingRow.brand_id || matchingExpectedRow?.brand_id || planRow.brand_id || null
    existingRow.category_id = existingRow.category_id || matchingExpectedRow?.category_id || planRow.category_id || null
    existingRow.brand_name = existingRow.brand_name || matchingExpectedRow?.brand_name || planRow.brand_name || ''
    existingRow.category_name = existingRow.category_name || matchingExpectedRow?.category_name || planRow.category_name || ''
    existingRow.model_replaced = Boolean(existingRow.model_replaced || planRow.model_replaced)
    existingRow.photo_url = planRow.photo_url || existingRow.photo_url || matchingExpectedRow?.photo_url || ''
    existingRow.qty_qc = existingRow.has_saved_qc_in
      ? String(Math.max(Number(existingRow.qty_qc || 0), Number(planRow.qty_in || 0)))
      : String(Number(planRow.qty_in || 0))
    existingRow.has_saved_qc_in = true
    if (planRow.status === 'queued') {
      existingRow.allocations = [
        ...(existingRow.allocations || []),
        {
          id: `alloc-saved-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    } else {
      existingRow.startedAllocations = [
        ...(existingRow.startedAllocations || []),
        {
          id: `alloc-started-${planRow.id}`,
          task_id: planRow.id,
          member_email: planRow.assigned_to || '',
          qty: String(planRow.allocated_qty || 0),
          existing_status: planRow.status || 'queued',
          locked_qty: Number(planRow.locked_qty || 0),
        },
      ]
    }

    rowMap.set(key, existingRow)
  })

  return Array.from(rowMap.values()).sort((a, b) => getModelKey(a.model_name, a.model_color).localeCompare(getModelKey(b.model_name, b.model_color)))
}

function ReceivingModePicker({ qcMode, reQcSource, arklinePlannerMode, isMobileLayout, onModeChange, onReQcSourceChange, onArklinePlannerModeChange }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [arklineMenuOpen, setArklineMenuOpen] = useState(false)
  const menuRef = useRef(null)
  const arklineMenuRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    function closeOnOutsideClick(event) {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false)
      if (!arklineMenuRef.current?.contains(event.target)) setArklineMenuOpen(false)
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  return (
    <div style={styles.modeSwitchRow}>
      <div style={{ ...styles.modeRow, width: isMobileLayout ? '100%' : 'auto' }}>
        <button
          type="button"
          onClick={() => { setMenuOpen(false); setArklineMenuOpen(false); onModeChange('regular') }}
          style={{ ...styles.modeButton, ...(qcMode === 'regular' ? styles.modeButtonActive : {}), ...(isMobileLayout ? { flex: 1 } : {}) }}
        >
          QC Reguler
        </button>
        <div ref={arklineMenuRef} style={{ position: 'relative', display: 'flex', ...(isMobileLayout ? { flex: 1 } : {}) }}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={arklineMenuOpen}
            onClick={() => { setMenuOpen(false); setArklineMenuOpen((open) => !open) }}
            style={{ ...styles.modeButton, ...(qcMode === 'arkline' ? styles.modeButtonActive : {}), ...(isMobileLayout ? { width: '100%' } : {}) }}
          >
            QC Arkline
          </button>
          {arklineMenuOpen ? (
            <div role="menu" aria-label="QC Arkline source" style={styles.reQcMenu}>
              {[
                ['po', 'QC PO Based'],
                ['product', 'QC Product Based'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={qcMode === 'arkline' && arklinePlannerMode === value}
                  onClick={() => {
                    if (qcMode !== 'arkline' || arklinePlannerMode !== value) {
                      onArklinePlannerModeChange(value)
                      if (qcMode !== 'arkline') onModeChange('arkline')
                    }
                    setArklineMenuOpen(false)
                  }}
                  style={{ ...styles.reQcMenuOption, ...(qcMode === 'arkline' && arklinePlannerMode === value ? styles.reQcMenuOptionActive : {}) }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div ref={menuRef} style={{ position: 'relative', display: 'flex', ...(isMobileLayout ? { flex: 1 } : {}) }}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            style={{ ...styles.modeButton, ...(qcMode === 're_qc' ? styles.modeButtonActive : {}), ...(isMobileLayout ? { width: '100%' } : {}) }}
          >
            {qcMode === 're_qc' ? `Re-QC ${reQcSource === 'regular' ? 'Reguler' : 'Arkline'}` : 'Re-QC'}
          </button>
          {menuOpen ? (
            <div role="menu" aria-label="Re-QC mode" style={styles.reQcMenu}>
              {[
                ['arkline', 'Re-QC Arkline'],
                ['regular', 'Re-QC Reguler'],
              ].map(([source, label]) => (
                <button
                  key={source}
                  type="button"
                  role="menuitemradio"
                  aria-checked={qcMode === 're_qc' && reQcSource === source}
                  onClick={() => {
                    onReQcSourceChange(source)
                    if (qcMode !== 're_qc') onModeChange('re_qc')
                    setMenuOpen(false)
                  }}
                  style={{ ...styles.reQcMenuOption, ...(qcMode === 're_qc' && reQcSource === source ? styles.reQcMenuOptionActive : {}) }}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default function QcReceivingPage() {
  const pathname = usePathname()
  const sourceListRef = useRef(null)
  const loanPlanSaveRef = useRef(null)
  const newRowCounterRef = useRef(0)
  const [viewportWidth, setViewportWidth] = useState(1280)
  const [inbounds, setInbounds] = useState([])
  const [allUnloadRows, setAllUnloadRows] = useState([])
  const [catalogLookup, setCatalogLookup] = useState(null)
  const [unloadRows, setUnloadRows] = useState([])
  const [brands, setBrands] = useState([])
  const [categories, setCategories] = useState([])
  const [productModels, setProductModels] = useState([])
  const [productModelVariants, setProductModelVariants] = useState([])
  const [arklineProducts, setArklineProducts] = useState([])
  const [arklinePurchaseOrders, setArklinePurchaseOrders] = useState([])
  const [arklinePoItems, setArklinePoItems] = useState([])
  const [arklineQcItems, setArklineQcItems] = useState([])
  const [arklineMaterialQcItems, setArklineMaterialQcItems] = useState([])
  const [arklineMaterialHeaders, setArklineMaterialHeaders] = useState([])
  const [arklineMaterialLines, setArklineMaterialLines] = useState([])
  const [arklineMaterialReceipts, setArklineMaterialReceipts] = useState([])
  const [arklineMaterialsDirectory, setArklineMaterialsDirectory] = useState([])
  const [arklineReworkReceipts, setArklineReworkReceipts] = useState([])
  const [arklineReturnBatches, setArklineReturnBatches] = useState([])
  const [arklineInitialReceipts, setArklineInitialReceipts] = useState([])
  const [arklinePaidPayments, setArklinePaidPayments] = useState([])
  const [qcItems, setQcItems] = useState([])
  const [qcMembers, setQcMembers] = useState([])
  const [qcMode, setQcMode] = useState('regular')
  const [reQcSource, setReQcSource] = useState('arkline')
  const [loanSources, setLoanSources] = useState([])
  const [selectedLoanId, setSelectedLoanId] = useState('')
  const [loanSourceError, setLoanSourceError] = useState('')
  const [loanRevision, setLoanRevision] = useState(0)
  const [arklinePlannerMode, setArklinePlannerMode] = useState('product')
  const [arklineQcTarget, setArklineQcTarget] = useState('garment')
  const [selectedMaterialPoId, setSelectedMaterialPoId] = useState('')
  const [selectedMaterialPoItemId, setSelectedMaterialPoItemId] = useState('')
  const [grnSearch, setGrnSearch] = useState('')
  const [showGrnOptions, setShowGrnOptions] = useState(false)
  const [selectedInboundId, setSelectedInboundId] = useState('')
  const [selectedSourceKey, setSelectedSourceKey] = useState('')
  const [bulkAllocationInspector, setBulkAllocationInspector] = useState('')
  const [selectedArklineProductId, setSelectedArklineProductId] = useState('')
  const [selectedArklineCategory, setSelectedArklineCategory] = useState('')
  const [arklineProductSearch, setArklineProductSearch] = useState('')
  const [showArklineProductOptions, setShowArklineProductOptions] = useState(false)
  const [selectedArklinePoId, setSelectedArklinePoId] = useState('')
  const [selectedArklinePoItemKey, setSelectedArklinePoItemKey] = useState('')
  const [arklinePoQcReceivedItemIds, setArklinePoQcReceivedItemIds] = useState([])
  const [arklinePoQcReceivedItemsLoading, setArklinePoQcReceivedItemsLoading] = useState(false)
  const [arklinePoQcSources, setArklinePoQcSources] = useState([])
  const [selectedArklinePoQcSourceId, setSelectedArklinePoQcSourceId] = useState('')
  const [arklinePoQcSourceLoading, setArklinePoQcSourceLoading] = useState(false)
  const [selectedArklineReworkSourceId, setSelectedArklineReworkSourceId] = useState('')
  const [modelRows, setModelRows] = useState([])
  const [allocationOpenRows, setAllocationOpenRows] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [showChooseModelModal, setShowChooseModelModal] = useState(false)
  const [showModelModal, setShowModelModal] = useState(false)
  const [activeModelRowId, setActiveModelRowId] = useState('')
  const [modelSearch, setModelSearch] = useState('')
  const [modelModalError, setModelModalError] = useState('')
  const [sourceLoading, setSourceLoading] = useState(false)
  const [sourceScrollState, setSourceScrollState] = useState({
    hasOverflow: false,
    canScrollLeft: false,
    canScrollRight: false,
  })
  const [previewPhoto, setPreviewPhoto] = useState(null)
  const [modelDraft, setModelDraft] = useState({
    model_name: '',
    model_color: '',
    photo_url: '',
  })
  const [modelPhotoFile, setModelPhotoFile] = useState(null)
  const [sourceDetailsExpanded, setSourceDetailsExpanded] = useState(true)

  useEffect(() => {
    function updateViewport() {
      setViewportWidth(window.innerWidth)
    }

    updateViewport()
    window.addEventListener('resize', updateViewport)

    return () => window.removeEventListener('resize', updateViewport)
  }, [])

  useEffect(() => {
    let cancelled = false
    loadArklineReQcLoanSources(supabase).then(({ data, error: loadError }) => {
      if (cancelled) return
      setLoanSources(data)
      setLoanSourceError(loadError?.message || '')
    })
    return () => { cancelled = true }
  }, [loanRevision])

  const selectedLoanQueueIds = useMemo(
    () => loanSources.find((loan) => loan.loan_id === selectedLoanId)?.queue_ids || [],
    [loanSources, selectedLoanId]
  )

  useEffect(() => {
    let cancelled = false
    async function loadArklineMaterialQcSources() {
      const [headers, lines, receipts, materials, tasks] = await Promise.all([
        supabase.from('arkline_po_material_ordered').select('id, material_po_number, status, created_at'),
        supabase.from('arkline_po_material_ordered_items').select('id, material_po_ordered_id, material_po_number, material_id, material_name_snapshot, size_variant, color_variant, unit, qty'),
        supabase.from('arkline_po_material_receipts').select('id, material_po_ordered_item_id, received_qty, receive_date, supplier_sj, created_at').order('receive_date', { ascending: true }),
        supabase.from('arkline_dir_materials').select('id, material_name, material_type, is_qc_required'),
        supabase.from('arkline_material_qc').select('*').order('created_at', { ascending: true }),
      ])
      if (cancelled) return
      if (headers.error || lines.error || receipts.error || materials.error || tasks.error) {
        setError(headers.error?.message || lines.error?.message || receipts.error?.message || materials.error?.message || tasks.error?.message || 'Failed to load material QC sources.')
        return
      }
      setArklineMaterialHeaders(headers.data || [])
      setArklineMaterialLines(lines.data || [])
      setArklineMaterialReceipts(receipts.data || [])
      setArklineMaterialsDirectory(materials.data || [])
      setArklineMaterialQcItems(tasks.data || [])
    }
    void loadArklineMaterialQcSources()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    async function loadInitialData() {
      setLoading(true)
      setError('')
      const today = getTodayLocalDate()

      const [arklineProductResult, arklinePoResult, arklinePoItemResult] = await Promise.all([
        supabase.from('arkline_dir_products').select('*'),
        loadFirstExistingRows(ARKLINE_PO_TABLE_CANDIDATES),
        loadFirstExistingRows(ARKLINE_PO_ITEM_TABLE_CANDIDATES),
      ])

      const [
        { data: inboundRows, error: inboundError },
        { data: allUnloadData, error: allUnloadError },
        { data: brandRows, error: brandError },
        { data: categoryRows, error: categoryError },
        { data: modelRows, error: modelError },
        { data: productVariantRows },
        { data: qcRows, error: qcError },
        { data: arklineQcRows, error: arklineQcError },
        { data: reworkReceiptRows, error: reworkReceiptError },
        { data: returnBatchRows, error: returnBatchError },
        { data: initialReceiptRows },
        { data: financePaymentRows },
        { data: memberRows, error: memberError },
        { data: rolePermissionRows, error: rolePermissionError },
        { data: catalogData, error: catalogError },
      ] = await Promise.all([
        supabase
          .from('inbound')
          .select('id, grn_number, inbound_date, item_name, suppliers:dir_suppliers!supplier_id (supplier_name)')
          .order('created_at', { ascending: false }),
        loadAllRows(() => supabase
          .from('inbound_unload')
          .select('id, inbound_id, brand_id, category_id, product_model_id, product_model_variant_id, model_name, variant_name, qty, pic_name, is_sample, koli_sequence, photo_url, qc_receiving_status')
          .order('inbound_id', { ascending: false })
          .order('koli_sequence', { ascending: true })
          .order('id', { ascending: true })),
        supabase
          .from('dir_brands')
          .select('id, brand_name')
          .order('brand_name', { ascending: true }),
        supabase
          .from('dir_categories')
          .select('id, category_name, parent_id, full_name')
          .order('category_name', { ascending: true }),
        supabase
          .from('dir_product_models')
          .select('id, brand_id, category_id, model_name')
          .eq('is_active', true)
          .order('model_name', { ascending: true }),
        supabase
          .from('dir_product_model_variants')
          .select('*')
          .eq('is_active', true)
          .order('variant_code', { ascending: true }),
        loadAllRows(() => supabase
          .from('qc_items')
          .select('*')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })),
        supabase
          .from('arkline_qc')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('arkline_po_item_receipts')
          .select('*')
          .eq('receipt_type', 'REWORK_RETURN')
          .order('receive_date', { ascending: false }),
        supabase
          .from('arkline_qc_return_batches')
          .select('id, return_number, round_number, status, sku_induk, model_name_snapshot, po_id, arkline_po_item_id, short_qty'),
        supabase
          .from('arkline_po_item_receipts')
          .select('arkline_po_item_id, received_qty')
          .eq('receipt_type', 'INITIAL'),
        supabase
          .from('arkline_payment')
          .select('po_number, amount, status, paid_at')
          .eq('payment_basis', 'PO_BASED')
          .eq('po_source_type', 'GARMENT'),
        supabase
          .from('dir_user_profiles')
          .select('id, email, display_name, role, is_qc_active, qc_active_date')
          .eq('is_qc_active', true)
          .order('display_name', { ascending: true }),
        getRolesForPermissionCode(supabase, 'qc.grading_task.view'),
        loadProductCatalog(supabase),
      ])

      if (
        inboundError ||
        allUnloadError ||
        brandError ||
        categoryError ||
        modelError ||
        qcError ||
        arklineQcError ||
        reworkReceiptError ||
        returnBatchError ||
        memberError ||
        rolePermissionError ||
        catalogError
      ) {
        setError(
          inboundError?.message ||
            allUnloadError?.message ||
            brandError?.message ||
            categoryError?.message ||
            modelError?.message ||
            qcError?.message ||
            arklineQcError?.message ||
            reworkReceiptError?.message ||
            returnBatchError?.message ||
            memberError?.message ||
            rolePermissionError?.message ||
            catalogError?.message ||
            'Failed to load QC receiving setup.'
        )
        setLoading(false)
        return
      }

      const allowedRoles = new Set((rolePermissionRows || []).map((item) => item.role))
      const eligibleMembers = (memberRows || []).filter(
        (item) =>
          (allowedRoles.has(item.role) || item.role === 'admin' || String(item.email || '').trim().toLowerCase() === ADMIN_EMAIL) &&
          item.is_qc_active === true &&
          getDateOnly(item.qc_active_date) === today
      )

      setInbounds(inboundRows || [])
      setCatalogLookup(catalogData)
      setAllUnloadRows((allUnloadData || []).map((row) => normalizeInboundUnloadRow(withCurrentProductLabels(row, catalogData))))
      setBrands(brandRows || [])
      setCategories(categoryRows || [])
      setProductModels(modelRows || [])
      setProductModelVariants(productVariantRows || [])
      setQcItems((qcRows || []).map((row) => normalizeQcItemRow(withCurrentProductLabels(row, catalogData))))
      setArklineQcItems(arklineQcRows || [])
      setArklineReworkReceipts(reworkReceiptRows || [])
      setArklineReturnBatches(returnBatchRows || [])
      setArklineInitialReceipts(initialReceiptRows || [])
      setArklinePaidPayments(financePaymentRows || [])
      setQcMembers(eligibleMembers)
      setArklineProducts((arklineProductResult.data || []).map(normalizeArklineProduct).filter(Boolean))
      setArklinePurchaseOrders((arklinePoResult.data || []).map(normalizeArklinePo).filter(Boolean))
      setArklinePoItems(arklinePoItemResult.data || [])
      setLoading(false)
    }

    loadInitialData()
  }, [])

  useEffect(() => {
    async function loadUnloadRows() {
      if (!selectedInboundId) {
        setSourceLoading(false)
        setUnloadRows([])
        setSelectedSourceKey('')
        return
      }

      setSourceLoading(true)
      const { data, error: unloadError } = await loadInboundUnloadRows(selectedInboundId)

      if (unloadError) {
        setError(unloadError.message)
        setSourceLoading(false)
        return
      }

      const brandMap = new Map((brands || []).map((brand) => [Number(brand.id), String(brand.brand_name || '').trim().toUpperCase()]))
      const categoryMap = new Map(
        (categories || []).map((category) => [
          Number(category.id),
          category,
        ])
      )
      setUnloadRows(
        (data || []).map((row) => {
          const labeledRow = withCurrentProductLabels(row, catalogLookup)
          return {
            ...labeledRow,
            brand_name: labeledRow.brand_name || brandMap.get(Number(labeledRow.brand_id)) || '',
            category_name: getItemTypeSubcategoryLabel(labeledRow.category_id, categoryMap, labeledRow.category_name),
          }
        })
      )
      setSourceLoading(false)
    }

    loadUnloadRows()
  }, [brands, catalogLookup, categories, selectedInboundId])

  const isMobileApp = pathname?.startsWith('/mobile/')
  const isMobileLayout = isMobileApp || viewportWidth <= 820
  const isTabletLayout = isMobileApp || viewportWidth <= 1120
  const shellCardStyle = isMobileLayout ? { ...styles.card, padding: '14px', borderRadius: '12px' } : styles.card
  const headerStyle = isMobileLayout
    ? { ...styles.header, flexDirection: 'column', alignItems: 'stretch', gap: '12px' }
    : styles.header
  const plannerGridStyle = isMobileLayout
    ? { display: 'grid', gridTemplateColumns: '1fr', gap: '12px' }
    : isTabletLayout
      ? { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px' }
      : { ...styles.grid, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }
  const arklineChoiceGridStyle = isMobileLayout
    ? { display: 'grid', gridTemplateColumns: '1fr', gap: '12px' }
    : { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }
  const rowTopGridStyle = isMobileLayout
    ? { ...styles.modelRowTop, gridTemplateColumns: '72px 1fr', alignItems: 'start' }
    : isTabletLayout
      ? { ...styles.modelRowTop, gridTemplateColumns: '84px 1.3fr 1fr' }
      : styles.modelRowTop
  const arklineRowTopGridStyle = isMobileLayout
    ? { ...styles.modelRowTop, gridTemplateColumns: '1fr', alignItems: 'start' }
    : isTabletLayout
      ? { ...styles.modelRowTop, gridTemplateColumns: '1.35fr 1fr' }
      : { ...styles.modelRowTop, gridTemplateColumns: '1.5fr 1fr' }
  const allocationGridStyle = isMobileLayout
    ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 72px 68px', gap: '6px', alignItems: 'center' }
    : { display: 'grid', gridTemplateColumns: '140px 78px 68px', gap: '6px', alignItems: 'center' }
  const arklineSummaryGridStyle = isMobileLayout
    ? { ...styles.summaryGrid, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }
    : { ...styles.summaryGrid, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }
  const bottomBarStyle = isMobileLayout
    ? {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        position: 'sticky',
        bottom: '10px',
        padding: '12px',
        border: '1px solid #e5e7eb',
        borderRadius: '16px',
        background: 'rgba(255,255,255,0.96)',
        backdropFilter: 'blur(10px)',
      }
    : styles.buttonRow

  const selectedInbound = inbounds.find((item) => item.id === Number(selectedInboundId)) || null
  const sourceOptions = useMemo(() => buildSourceOptionsFromUnloadRows(unloadRows), [unloadRows])
  const inboundStatusById = useMemo(() => {
    const rowsByInboundId = new Map()

    allUnloadRows.forEach((row) => {
      const inboundId = Number(row.inbound_id || 0)
      if (!inboundId) return

      const rows = rowsByInboundId.get(inboundId) || []
      rows.push(row)
      rowsByInboundId.set(inboundId, rows)
    })

    const statusById = new Map()
    rowsByInboundId.forEach((rows, inboundId) => {
      const options = buildSourceOptionsFromUnloadRows(rows)
      const statuses = options.map((source) => getSourceStatus(source, qcItems))
      const isCompleted = statuses.length > 0 && statuses.every((status) => status === 'completed')

      statusById.set(inboundId, isCompleted ? 'completed' : 'open')
    })

    return statusById
  }, [allUnloadRows, qcItems])
  const pendingInbounds = useMemo(
    () => inbounds.filter((item) => inboundStatusById.get(Number(item.id)) === 'open'),
    [inbounds, inboundStatusById]
  )
  const visibleGrnOptions = useMemo(() => {
    const search = grnSearch.trim().toUpperCase()

    return pendingInbounds.filter((item) => {
      if (!search) return true

      return [item.grn_number, item.item_name, item.suppliers?.supplier_name]
        .map((value) => String(value || '').trim().toUpperCase())
        .some((value) => value.includes(search))
    })
  }, [grnSearch, pendingInbounds])
  const selectedSource = sourceOptions.find((item) => item.key === selectedSourceKey) || null
  const selectedSourceId = selectedSource?.sourceId || null

  useEffect(() => {
    function updateSourceScrollState() {
      const element = sourceListRef.current

      if (!element) {
        setSourceScrollState({
          hasOverflow: false,
          canScrollLeft: false,
          canScrollRight: false,
        })
        return
      }

      const maxScrollLeft = Math.max(0, element.scrollWidth - element.clientWidth)
      const nextState = {
        hasOverflow: maxScrollLeft > 1,
        canScrollLeft: element.scrollLeft > 1,
        canScrollRight: element.scrollLeft < maxScrollLeft - 1,
      }

      setSourceScrollState((current) =>
        current.hasOverflow === nextState.hasOverflow &&
        current.canScrollLeft === nextState.canScrollLeft &&
        current.canScrollRight === nextState.canScrollRight
          ? current
          : nextState
      )
    }

    const frame = window.requestAnimationFrame(updateSourceScrollState)
    window.addEventListener('resize', updateSourceScrollState)

    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', updateSourceScrollState)
    }
  }, [selectedInboundId, selectedSourceKey, sourceOptions.length, viewportWidth])

  const arklineProductsById = useMemo(
    () =>
      arklineProducts.reduce((result, item) => {
        const keys = [item.id, item.parent_sku].filter(Boolean)
        keys.forEach((key) => {
          result[String(key).trim().toUpperCase()] = item
        })
        return result
      }, {}),
    [arklineProducts]
  )
  const arklineProductCategories = useMemo(
    () =>
      Array.from(new Set(arklineProducts.map((item) => item.category_name).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    [arklineProducts]
  )
  const arklineFilteredProducts = useMemo(() => {
    const keyword = arklineProductSearch.trim().toUpperCase()

    return arklineProducts.filter((item) => {
      const matchesCategory = !selectedArklineCategory || item.category_name === selectedArklineCategory
      if (!matchesCategory) {
        return false
      }

      if (!keyword) {
        return true
      }

      const haystack = [
        item.model_name,
        item.category_name,
        item.procurement_category,
        item.parent_sku,
      ]
        .filter(Boolean)
        .join(' ')
        .toUpperCase()

      return haystack.includes(keyword)
    })
  }, [arklineProductSearch, arklineProducts, selectedArklineCategory])
  const selectedArklineProduct =
    arklineProducts.find((item) => String(item.id) === String(selectedArklineProductId)) || null
  const selectedArklinePo =
    arklinePurchaseOrders.find((item) => String(item.id) === String(selectedArklinePoId)) || null
  const arklinePoOptions = useMemo(
    () => [...arklinePurchaseOrders].sort((a, b) => a.po_number.localeCompare(b.po_number, undefined, { numeric: true })),
    [arklinePurchaseOrders]
  )
  const reworkPoItemIds = useMemo(
    () => new Set(arklineReworkReceipts.map((receipt) => String(receipt.arkline_po_item_id || '')).filter(Boolean)),
    [arklineReworkReceipts]
  )
  const reworkPoIds = useMemo(
    () =>
      new Set(
        arklinePoItems
          .filter((item) => reworkPoItemIds.has(String(item.id || '')))
          .map((item) => String(item.po_id || '').trim().toUpperCase())
          .filter(Boolean)
      ),
    [arklinePoItems, reworkPoItemIds]
  )
  const financeSettledArklinePoIds = useMemo(() => {
    const receivedQtyByItem = new Map()
    arklineInitialReceipts.forEach((receipt) => {
      const itemId = String(receipt.arkline_po_item_id || '')
      if (!itemId) return
      receivedQtyByItem.set(itemId, Number(receivedQtyByItem.get(itemId) || 0) + Number(receipt.received_qty || 0))
    })
    const shortQtyByItem = new Map()
    arklineReturnBatches.forEach((batch) => {
      const itemId = String(batch.arkline_po_item_id || '')
      if (!itemId) return
      shortQtyByItem.set(itemId, Number(shortQtyByItem.get(itemId) || 0) + Number(batch.short_qty || 0))
    })
    const paidByPo = new Map()
    arklinePaidPayments.filter(isPaidArklinePayment).forEach((payment) => {
      const poId = String(payment.po_number || '').trim().toUpperCase()
      if (!poId) return
      paidByPo.set(poId, Number(paidByPo.get(poId) || 0) + Number(payment.amount || 0))
    })

    return new Set(arklinePurchaseOrders.filter((po) => {
      const items = arklinePoItems.filter((item) => String(item.po_id || '').trim().toUpperCase() === po.id)
      if (!items.length) return false
      let completedItems = 0
      let hasReceipts = false
      let financeDue = 0
      items.forEach((item) => {
        const itemId = String(item.id || '')
        const totalQty = Number(item.total_qty || 0)
        const actualQty = receivedQtyByItem.has(itemId) ? Number(receivedQtyByItem.get(itemId)) : Number(item.actual_qty || 0)
        const shortQty = Number(shortQtyByItem.get(itemId) || 0)
        const savedStatus = normalizeArklineProgressStatus(item.status)
        const itemStatus = savedStatus === 'Completed' || (totalQty > 0 && actualQty >= totalQty)
          ? 'Completed'
          : actualQty > 0
            ? 'On Progress'
            : savedStatus
        if (itemStatus === 'Completed') completedItems += 1
        if (actualQty > 0) hasReceipts = true
        const financeQty = itemStatus === 'Initiated' ? totalQty : Math.max(actualQty - shortQty, 0)
        financeDue += financeQty * Number(item.price || 0)
      })
      const boardStatus = completedItems === items.length ? 'Completed' : hasReceipts ? 'On Progress' : normalizeArklineProgressStatus(po.status)
      const dueWithPpn = Math.round(financeDue * (po.include_ppn ? 1.11 : 1))
      const paid = Math.round(Number(paidByPo.get(po.id) || 0))
      const outstanding = Math.max(dueWithPpn - paid, 0)
      return boardStatus === 'Completed' && dueWithPpn > 0 && (outstanding === 0 || po.finance_resolved)
    }).map((po) => po.id))
  }, [arklineInitialReceipts, arklinePaidPayments, arklinePoItems, arklinePurchaseOrders, arklineReturnBatches])
  const visibleArklinePoOptions = useMemo(
    () => qcMode === 're_qc'
      ? [
          ...arklinePoOptions.filter((po) => reworkPoIds.has(String(po.id).trim().toUpperCase())),
          ...(arklineReworkReceipts.some((receipt) => !receipt.po_id && !receipt.arkline_po_item_id) ? [{ id: '__NO_PO__', po_number: 'No PO' }] : []),
        ]
      : qcMode === 'arkline'
        ? arklinePoOptions.filter((po) => !financeSettledArklinePoIds.has(po.id))
        : arklinePoOptions,
    [arklinePoOptions, arklineReworkReceipts, qcMode, reworkPoIds, financeSettledArklinePoIds]
  )
  const arklinePoItemOptions = useMemo(() => {
    if (qcMode === 're_qc' && selectedArklinePoId === '__NO_PO__') {
      const productsBySku = new Map(arklineProducts.map((product) => [String(product.parent_sku || '').trim().toUpperCase(), product]))
      const batchesById = new Map(arklineReturnBatches.map((batch) => [String(batch.id), batch]))
      const products = new Map()
      arklineReworkReceipts.filter((receipt) => !receipt.po_id && !receipt.arkline_po_item_id).forEach((receipt) => {
        const batch = batchesById.get(String(receipt.source_return_batch_id || ''))
        const sku = String(receipt.sku_induk || batch?.sku_induk || '').trim().toUpperCase()
        if (!sku || products.has(sku)) return
        const product = productsBySku.get(sku)
        products.set(sku, {
          key: `no-po:${sku}`,
          id: null,
          sku_induk: sku,
          model_name: product?.model_name || batch?.model_name_snapshot || sku,
          model_color: product?.model_color || 'ARKLINE PRODUCT',
          photo_url: product?.photo_url || '',
          po_label: 'No PO',
        })
      })
      return [...products.values()].sort((a, b) => a.model_name.localeCompare(b.model_name))
    }
    if (!selectedArklinePo) {
      return []
    }

    const poId = String(selectedArklinePo.id).trim().toUpperCase()
    const receivedItemIds = new Set(arklinePoQcReceivedItemIds.map(String))
    const shouldRequireReceipt = qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'garment'

    return arklinePoItems
      .filter((row) => {
        const candidatePoId = String(
          row.po_id || row.arkline_po_id || row.purchase_order_id || row.dir_arkline_po_id || ''
        )
          .trim()
          .toUpperCase()
        return candidatePoId === poId &&
          (qcMode !== 're_qc' || reworkPoItemIds.has(String(row.id || ''))) &&
          (!shouldRequireReceipt || receivedItemIds.has(String(row.id || '')))
      })
      .map((row) => normalizeArklinePoItem(row, arklineProductsById, selectedArklinePo.po_number))
      .filter(Boolean)
      .sort((a, b) => a.model_name.localeCompare(b.model_name))
  }, [arklinePoItems, arklinePoQcReceivedItemIds, arklineProducts, arklineProductsById, arklineReturnBatches, arklinePlannerMode, arklineQcTarget, arklineReworkReceipts, qcMode, reworkPoItemIds, selectedArklinePo, selectedArklinePoId])
  const selectedArklinePoItem =
    arklinePoItemOptions.find((item) => item.key === selectedArklinePoItemKey) || null
  const selectedArklinePoQcSource =
    arklinePoQcSources.find((source) => source.source_key === selectedArklinePoQcSourceId) || null
  const isMaterialQcMode = qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'material'
  const eligibleMaterialQcIds = useMemo(
    () => new Set(arklineMaterialsDirectory
      .filter((item) => item.is_qc_required === true && String(item.material_type || '').toUpperCase() === 'ACCESSORIES')
      .map((item) => String(item.id))),
    [arklineMaterialsDirectory]
  )
  const materialQcReceivedByItem = useMemo(() => {
    const totals = new Map()
    arklineMaterialReceipts.forEach((receipt) => {
      const itemId = String(receipt.material_po_ordered_item_id || '')
      totals.set(itemId, Number(totals.get(itemId) || 0) + Number(receipt.received_qty || 0))
    })
    return totals
  }, [arklineMaterialReceipts])
  const materialQcEligibleLines = useMemo(() => arklineMaterialLines
    .filter((line) => eligibleMaterialQcIds.has(String(line.material_id || '')) && Number(materialQcReceivedByItem.get(String(line.id)) || 0) > 0),
  [arklineMaterialLines, eligibleMaterialQcIds, materialQcReceivedByItem])
  const materialQcPoOptions = useMemo(() => arklineMaterialHeaders
    .filter((header) => materialQcEligibleLines.some((line) => String(line.material_po_ordered_id) === String(header.id)))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))),
  [arklineMaterialHeaders, materialQcEligibleLines])
  const selectedMaterialPo = materialQcPoOptions.find((po) => String(po.id) === String(selectedMaterialPoId)) || null
  const materialQcLineOptions = materialQcEligibleLines.filter((line) => String(line.material_po_ordered_id) === String(selectedMaterialPoId))
  const selectedMaterialPoItem = materialQcLineOptions.find((line) => String(line.id) === String(selectedMaterialPoItemId)) || null
  const arklineReturnBatchById = useMemo(
    () => new Map(arklineReturnBatches.map((batch) => [String(batch.id), batch])),
    [arklineReturnBatches]
  )
  const arklineReworkSources = useMemo(() => {
    if (!selectedArklinePoItem) return []

    const groups = new Map()
    arklineReworkReceipts
      .filter((receipt) => selectedArklinePoId === '__NO_PO__'
        ? !receipt.po_id && !receipt.arkline_po_item_id && String(receipt.sku_induk || '').trim().toUpperCase() === selectedArklinePoItem.sku_induk
        : String(receipt.arkline_po_item_id || '') === String(selectedArklinePoItem.id))
      .forEach((receipt) => {
        const groupId = String(receipt.receipt_group_id || receipt.id || '')
        if (!groupId) return
        const current = groups.get(groupId) || {
          id: groupId,
          returnBatchId: receipt.source_return_batch_id || null,
          roundNumber: Number(receipt.round_number || 2),
          receiveDate: receipt.receive_date,
          totalQty: 0,
        }
        current.totalQty += Number(receipt.received_qty || 0)
        groups.set(groupId, current)
      })

    return Array.from(groups.values())
      .map((source) => {
        const sourceTasks = arklineQcItems.filter(
          (task) => String(task.source_receipt_group_id || '') === source.id
        )
        const allocatedQty = sourceTasks.reduce((sum, task) => sum + Number(task.allocated_qty || 0), 0)
        const queuedQty = sourceTasks
          .filter((task) => task.status === 'queued')
          .reduce((sum, task) => sum + Number(task.allocated_qty || 0), 0)
        const batch = arklineReturnBatchById.get(String(source.returnBatchId || '')) || null
        return {
          ...source,
          returnNumber: batch?.return_number || 'RETURN BATCH',
          pendingQty: Math.max(0, source.totalQty - allocatedQty),
          editableQty: Math.max(0, source.totalQty - allocatedQty + queuedQty),
        }
      })
      .sort((a, b) => Number(a.roundNumber || 0) - Number(b.roundNumber || 0))
  }, [arklineQcItems, arklineReturnBatchById, arklineReworkReceipts, selectedArklinePoId, selectedArklinePoItem])
  const selectedArklineReworkSource =
    arklineReworkSources.find((source) => source.id === selectedArklineReworkSourceId) || null
  const isArklineMode = qcMode === 'arkline' || qcMode === 're_qc'
  const isReQcMode = qcMode === 're_qc'
  const selectedArklineProductSku = String(selectedArklineProduct?.parent_sku || selectedArklineProduct?.id || '')
    .trim()
    .toUpperCase()
  const selectedArklinePoCode = String(selectedArklinePo?.id || '').trim().toUpperCase()
  const selectedArklinePoItemId = String(selectedArklinePoItem?.id || '').trim()

  const qcInQty = modelRows.reduce((sum, row) => sum + Number(row.qty_qc || 0), 0)
  const allocationTotal = modelRows.reduce(
    (sum, row) =>
      sum +
      (row.allocations || []).reduce((allocationSum, split) => allocationSum + Number(split.qty || 0), 0),
    0
  )
  const inboundModelLookup = useMemo(() => {
    const lookup = new Map()
    unloadRows.forEach((row) => {
      const modelName = String(row.model_name || '').trim().toUpperCase()
      if (!modelName) return
      const current = lookup.get(modelName) || []
      current.push(row)
      lookup.set(modelName, current)
    })
    return lookup
  }, [unloadRows])
  const catalogBrandNameById = useMemo(
    () => new Map(brands.map((brand) => [Number(brand.id), String(brand.brand_name || '').trim().toUpperCase()])),
    [brands]
  )
  const catalogCategoryById = useMemo(
    () => new Map(categories.map((category) => [Number(category.id), category])),
    [categories]
  )
  const modelOptions = productModels
    .flatMap((model) => {
      const variants = productModelVariants.filter((variant) => Number(variant.product_model_id || 0) === Number(model.id || 0))
      const inboundMatches = inboundModelLookup.get(String(model.model_name || '').trim().toUpperCase()) || []
      const compatibleInboundMatches = inboundMatches.filter((row) => {
        const brandMatches = !row.brand_id || !model.brand_id || Number(row.brand_id) === Number(model.brand_id)
        const categoryMatches = !row.category_id || !model.category_id || Number(row.category_id) === Number(model.category_id)
        return brandMatches && categoryMatches
      })
      if (selectedInboundId && !compatibleInboundMatches.length) {
        return []
      }

      const firstInboundMatch = compatibleInboundMatches[0] || inboundMatches[0] || {}
      const catalogBrandName = catalogBrandNameById.get(Number(model.brand_id)) || firstInboundMatch.brand_name || ''
      const catalogCategoryName = getItemTypeSubcategoryLabel(model.category_id, catalogCategoryById, firstInboundMatch.category_name)

      if (!variants.length) {
        return [
          {
            ...model,
            option_id: `model-${model.id}`,
            model_id: model.id,
            model_color: '',
            photo_url: firstInboundMatch.photo_url || '',
            brand_name: catalogBrandName,
            category_name: catalogCategoryName,
            pic_name: firstInboundMatch.pic_name || '',
          },
        ]
      }

      return variants.map((variant) => ({
        ...model,
        option_id: `variant-${variant.id}`,
        model_id: model.id,
        variant_id: variant.id,
        model_color: getCatalogVariantLabel(variant).toUpperCase(),
        photo_url: variant.variant_photo_url || firstInboundMatch.photo_url || '',
        brand_name: catalogBrandName,
        category_name: catalogCategoryName,
        pic_name: firstInboundMatch.pic_name || '',
      }))
    })
    .filter((item) => {
      if (selectedInboundId && !inboundModelLookup.has(String(item.model_name || '').trim().toUpperCase())) {
        return false
      }
      if (!modelSearch.trim()) return true
      const label = item.model_color ? `${item.model_name} / ${item.model_color}` : item.model_name
      const metaLabel = [label, item.brand_name, item.category_name].filter(Boolean).join(' ')
      return metaLabel.toUpperCase().includes(modelSearch.trim().toUpperCase())
    })
  const currentPlanRows = isArklineMode
    ? isMaterialQcMode && selectedMaterialPoItem
      ? arklineMaterialQcItems.filter((task) => String(task.material_po_ordered_item_id) === String(selectedMaterialPoItem.id))
      : !isReQcMode && arklinePlannerMode === 'product' && selectedArklineProduct
      ? arklineQcItems.filter(
          (item) =>
            !item.po_id &&
            String(item.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC' &&
            String(item.sku_induk || '').trim().toUpperCase() === selectedArklineProductSku
        )
      : arklinePlannerMode === 'po' && selectedArklinePoItem
        ? arklineQcItems.filter(
          (item) =>
              String(item.po_id || '').trim().toUpperCase() === (selectedArklinePoId === '__NO_PO__' ? '' : selectedArklinePoCode) &&
              String(item.arkline_po_item_id || '').trim() === selectedArklinePoItemId &&
              (isReQcMode && selectedArklineReworkSourceId
                ? String(item.source_receipt_group_id || '') === selectedArklineReworkSourceId
                : selectedArklinePoQcSource
                  ? item.source_type === selectedArklinePoQcSource.source_type &&
                    String(item.source_size || '').trim().toUpperCase() === String(selectedArklinePoQcSource.size || '').trim().toUpperCase() &&
                    (selectedArklinePoQcSource.source_type === 'PO_RECEIPT_QUEUE'
                      ? String(item.source_receipt_group_id || '') === String(selectedArklinePoQcSource.receipt_group_id || '')
                      : String(item.source_rack_location_id || '') === String(selectedArklinePoQcSource.rack_location_id || ''))
                  : !item.source_type && !item.source_receipt_group_id && String(item.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC')
          )
        : []
    : selectedSourceId
      ? qcItems.filter((item) => {
          const sourceRowIds = new Set((selectedSource?.rows || []).map((row) => Number(row.id)).filter(Boolean))
          sourceRowIds.add(Number(selectedSourceId))
          return sourceRowIds.has(Number(item.inbound_unload_id))
        })
      : []
  const selectedSourceStatus = isArklineMode
    ? !isReQcMode && arklinePlannerMode === 'product'
      ? currentPlanRows.some((item) => item.status !== 'queued' && item.status !== 'done')
        ? 'started'
        : 'planned'
      : !currentPlanRows.length
        ? 'idle'
        : currentPlanRows.every((item) => item.status === 'done')
          ? 'completed'
          : currentPlanRows.some((item) => item.status !== 'queued')
            ? 'started'
            : 'planned'
    : selectedSource
      ? getSourceStatus(selectedSource, qcItems)
      : 'idle'
  const selectedSourceCoverage = !isArklineMode && selectedSource
    ? getSourceAllocationCoverage(selectedSource, qcItems)
    : null
  const selectedSourceDraftSummary = !isArklineMode && selectedSource && modelRows.length
    ? getModelRowsQuantitySummary(modelRows)
    : null
  const selectedSourceQuantitySummary = selectedSourceDraftSummary
    ? {
        ...(selectedSourceCoverage || {}),
        ...selectedSourceDraftSummary,
        hasShortage: selectedSourceDraftSummary.expectedQty > 0 && selectedSourceDraftSummary.qcInQty < selectedSourceDraftSummary.expectedQty,
        shortageClosed:
          !(selectedSourceDraftSummary.expectedQty > 0 && selectedSourceDraftSummary.qcInQty < selectedSourceDraftSummary.expectedQty) ||
          Boolean(selectedSourceCoverage?.sourceRowsClosed),
      }
    : selectedSourceCoverage
  const regularGrnUnallocatedSummary = (() => {
    if (qcMode !== 'regular' || !selectedInboundId || sourceLoading || !sourceOptions.length) return null

    let sourceCount = 0
    let qty = 0
    sourceOptions.forEach((source) => {
      const isActiveDraft = source.key === selectedSourceKey && modelRows.length > 0
      const rows = isActiveDraft ? modelRows : buildModelRowsForSource(source, unloadRows, qcItems)
      const plannedQty = getModelRowsQuantitySummary(rows).qcInQty
      const allocatedQty = rows.reduce((sum, row) => sum + getAllocationTotalForRow(row), 0)
      const remainingQty = Math.max(0, Number(plannedQty || 0) - Number(allocatedQty || 0))
      if (remainingQty <= 0) return

      sourceCount += 1
      qty += remainingQty
    })

    return { sourceCount, qty }
  })()
  const isSelectedSourceStarted =
    isArklineMode && !isReQcMode && arklinePlannerMode === 'product'
      ? currentPlanRows.some((item) => item.status !== 'queued' && item.status !== 'done')
      : selectedSourceStatus === 'started' || selectedSourceStatus === 'completed'
  const isSelectedSourceCompleted =
    isArklineMode ? false : selectedSourceStatus === 'completed'
  const isSelectedInboundCompleted =
    !isArklineMode &&
    Boolean(selectedInboundId) &&
    !sourceLoading &&
    sourceOptions.length > 0 &&
    sourceOptions.every((source) => getSourceStatus(source, qcItems) === 'completed')
  const canEditSavedPlan = isArklineMode ? true : !isSelectedSourceStarted
  const canAdjustAllocations = isArklineMode ? true : !isSelectedSourceCompleted
  function handleGrnChange(value) {
    setGrnSearch(value)
    const match = pendingInbounds.find((item) => item.grn_number === value)
    setSelectedInboundId(match ? String(match.id) : '')
    setSourceLoading(Boolean(match))
    setSelectedSourceKey('')
    setBulkAllocationInspector('')
    setModelRows([])
    setError('')
    setSuccess('')
  }

  function handleGrnInputClick() {
    if (!selectedInboundId) {
      setShowGrnOptions(true)
      return
    }

    handleGrnChange('')
    setShowGrnOptions(true)
  }

  function handleGrnOptionSelect(item) {
    handleGrnChange(item.grn_number || '')
    setShowGrnOptions(false)
  }

  function handleQcModeChange(nextMode) {
    setQcMode(nextMode)
    if (nextMode === 're_qc') setArklinePlannerMode('po')
    setError('')
    setSuccess('')
    setModelRows([])
    setSelectedSourceKey('')
    setBulkAllocationInspector('')
    setSelectedArklineProductId('')
    setSelectedArklineCategory('')
    setArklineProductSearch('')
    setShowArklineProductOptions(false)
    setSelectedArklinePoId('')
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcReceivedItemsLoading(false)
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setArklinePoQcSourceLoading(false)
    setSelectedArklineReworkSourceId('')
  }

  function handleSourceChange(nextSourceKey) {
    setSelectedSourceKey(nextSourceKey)
    setBulkAllocationInspector('')
    setError('')
    setSuccess('')

    if (!nextSourceKey) {
      setModelRows([])
      return
    }

    const nextSource = sourceOptions.find((item) => item.key === nextSourceKey)

    if (!nextSource) {
      setModelRows([])
      setSourceDetailsExpanded(true)
      return
    }

    setSourceDetailsExpanded(getSourceStatus(nextSource, qcItems) !== 'completed')
    setModelRows(buildModelRowsForSource(nextSource, unloadRows, qcItems))
  }

  function handleArklinePlannerModeChange(nextMode) {
    setArklinePlannerMode(nextMode)
    setArklineQcTarget('garment')
    setError('')
    setSuccess('')
    setModelRows([])
    setSelectedArklineProductId('')
    setSelectedArklineCategory('')
    setArklineProductSearch('')
    setShowArklineProductOptions(false)
    setSelectedArklinePoId('')
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcReceivedItemsLoading(false)
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setSelectedMaterialPoId('')
    setSelectedMaterialPoItemId('')
  }

  function handleArklineQcTargetChange(nextTarget) {
    if (nextTarget === 'material' && arklinePlannerMode !== 'po') {
      handleArklinePlannerModeChange('po')
      setArklineQcTarget('material')
      return
    }
    setArklineQcTarget(nextTarget)
    setSelectedMaterialPoId('')
    setSelectedMaterialPoItemId('')
    setSelectedArklinePoId('')
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcReceivedItemsLoading(false)
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setArklinePoQcSourceLoading(false)
    setModelRows([])
    setError('')
    setSuccess('')
  }

  function handleMaterialQcPoChange(nextPoId) {
    setSelectedMaterialPoId(nextPoId)
    setSelectedMaterialPoItemId('')
    setModelRows([])
    setError('')
    setSuccess('')
  }

  function handleMaterialQcItemChange(nextItemId) {
    setSelectedMaterialPoItemId(nextItemId)
    setError('')
    setSuccess('')
    const line = materialQcEligibleLines.find((item) => String(item.id) === String(nextItemId))
    if (!line) {
      setModelRows([])
      return
    }
    const material = arklineMaterialsDirectory.find((item) => String(item.id) === String(line.material_id))
    const materialName = line.material_name_snapshot || material?.material_name || 'MATERIAL'
    const variant = [line.size_variant, line.color_variant].filter(Boolean).join(' / ')
    const receivedQty = Number(materialQcReceivedByItem.get(String(line.id)) || 0)
    const existingTasks = arklineMaterialQcItems
      .filter((task) => String(task.material_po_ordered_item_id) === String(line.id))
      .map((task) => ({ ...task, model_name: materialName, model_color: variant }))
    setModelRows(buildModelRowsFromPersisted([{
      id: `material-qc-${line.id}`,
      source_id: line.id,
      model_id: line.material_id || '',
      model_name: materialName,
      model_color: variant,
      qty_in: Number(line.qty || 0),
      qty_qc: String(receivedQty),
      photo_url: '',
      allocations: [],
      startedAllocations: [],
    }], existingTasks))
  }

  function handleArklineCategoryChange(nextCategory) {
    setSelectedArklineCategory(nextCategory)
    setSelectedArklineProductId('')
    setArklineProductSearch('')
    setShowArklineProductOptions(false)
    setModelRows([])
    setError('')
    setSuccess('')
  }

  function handleArklineProductSearchChange(nextValue) {
    setArklineProductSearch(nextValue)
    setShowArklineProductOptions(true)
    setError('')
    setSuccess('')

    const normalizedValue = nextValue.trim().toUpperCase()
    const exactMatch = arklineFilteredProducts.find((item) => getArklineProductLabel(item) === normalizedValue)

    if (exactMatch) {
      handleArklineProductChange(String(exactMatch.id))
      return
    }

    if (!nextValue.trim()) {
      setSelectedArklineProductId('')
      setModelRows([])
      return
    }

    if (selectedArklineProduct && getArklineProductLabel(selectedArklineProduct) !== normalizedValue) {
      setSelectedArklineProductId('')
      setModelRows([])
    }
  }

  function handleArklineProductFieldClick() {
    if (selectedArklineProductId || arklineProductSearch) {
      setSelectedArklineProductId('')
      setArklineProductSearch('')
      setModelRows([])
    }

    setShowArklineProductOptions(true)
    setError('')
    setSuccess('')
  }

  function handleArklineProductChange(productId) {
    setSelectedArklineProductId(productId)
    const product = arklineProducts.find((item) => String(item.id) === String(productId))
    setArklineProductSearch(product ? getArklineProductLabel(product) : '')
    setShowArklineProductOptions(false)
    setSelectedArklinePoId('')
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcReceivedItemsLoading(false)
    setError('')
    setSuccess('')

    if (!product) {
      setModelRows([])
      return
    }

    const productSku = String(product.parent_sku || product.id || '').trim().toUpperCase()
    const matchingPlanRows = arklineQcItems.filter(
      (item) =>
        !item.po_id &&
        String(item.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC' &&
        String(item.sku_induk || '').trim().toUpperCase() === productSku
    )
    const hydratedPlanRows = hydrateArklinePlanRows(matchingPlanRows, product.model_color || 'ARKLINE PRODUCT')

    const baseRows = [
      {
        id: `arkline-product-${product.id}`,
        source_id: null,
        model_id: String(product.id),
        model_name: product.model_name,
        model_color: product.model_color || 'ARKLINE PRODUCT',
        qty_in: 0,
        qty_qc: '',
        photo_url: product.photo_url || '',
        allocations: [],
      },
    ]

    setModelRows(buildArklineProductRows(baseRows, hydratedPlanRows))
  }

  async function handleArklinePoChange(poId) {
    setSelectedArklinePoId(poId)
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setArklinePoQcSourceLoading(false)
    setSelectedArklineReworkSourceId('')
    setModelRows([])
    setError('')
    setSuccess('')
    const shouldRequireReceipt = qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'garment'
    if (!poId || !shouldRequireReceipt) {
      setArklinePoQcReceivedItemsLoading(false)
      return
    }

    setArklinePoQcReceivedItemsLoading(true)
    const { data, error: receivedItemsError } = await supabase.rpc('arkline_po_qc_received_items', {
      p_po_id: poId,
    })
    setArklinePoQcReceivedItemsLoading(false)
    if (receivedItemsError) {
      setError(receivedItemsError.message)
      return
    }
    setArklinePoQcReceivedItemIds((data || []).map((item) => String(item.arkline_po_item_id || '')).filter(Boolean))
  }

  async function handleArklinePoItemChange(itemKey) {
    setSelectedArklinePoItemKey(itemKey)
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setSelectedArklineReworkSourceId('')
    setError('')
    setSuccess('')

    const item = arklinePoItemOptions.find((entry) => entry.key === itemKey)
    if (!item) {
      setArklinePoQcSourceLoading(false)
      setModelRows([])
      return
    }

    if (qcMode === 're_qc') {
      setModelRows([])
      return
    }

    if (qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'garment') {
      setModelRows([])
      setArklinePoQcSourceLoading(true)
      const { data, error: sourceError } = await supabase.rpc('arkline_po_qc_sources', {
        p_arkline_po_item_id: item.id,
      })
      setArklinePoQcSourceLoading(false)
      if (sourceError) {
        setError(sourceError.message)
        return
      }
      setArklinePoQcSources(data || [])
      const legacyPlanRows = arklineQcItems.filter(
        (planItem) =>
          String(planItem.po_id || '').trim().toUpperCase() === String(selectedArklinePo?.id || '').trim().toUpperCase() &&
          String(planItem.arkline_po_item_id || '').trim() === String(item.id) &&
          String(planItem.qc_type || 'INITIAL').toUpperCase() === 'INITIAL' &&
          !planItem.source_type &&
          !planItem.source_receipt_group_id
      )
      const legacyBaseRows = [{
        id: `arkline-po-legacy-${item.id}`,
        source_id: item.id,
        model_id: '',
        model_name: item.model_name,
        model_color: item.model_color || `PO ${item.po_label}`,
        qty_in: Number(item.qty_in || 0),
        qty_qc: String(item.qty_in || 0),
        photo_url: item.photo_url || '',
        allocations: [],
      }]
      setModelRows(buildModelRowsFromPersisted(
        legacyBaseRows,
        hydrateArklinePlanRows(legacyPlanRows, item.model_color || `PO ${item.po_label}`)
      ))
      return
    }

    const matchingPlanRows = arklineQcItems.filter(
      (planItem) =>
        String(planItem.po_id || '').trim().toUpperCase() === String(selectedArklinePo?.id || '').trim().toUpperCase() &&
        String(planItem.arkline_po_item_id || '').trim() === String(item.id) &&
        String(planItem.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC' &&
        !planItem.source_receipt_group_id
    )
    const hydratedPlanRows = hydrateArklinePlanRows(matchingPlanRows, item.model_color || `PO ${item.po_label}`)

    const baseRows = [
      {
        id: `arkline-po-${item.id}`,
        source_id: null,
        model_id: '',
        model_name: item.model_name,
        model_color: item.model_color || `PO ${item.po_label}`,
        qty_in: Number(item.qty_in || 0),
        qty_qc: String(item.qty_in || 0),
        photo_url: item.photo_url || '',
        allocations: [],
      },
    ]

    setModelRows(buildModelRowsFromPersisted(baseRows, hydratedPlanRows))
  }

  function handleArklinePoQcSourceChange(sourceKey) {
    setSelectedArklinePoQcSourceId(sourceKey)
    setError('')
    setSuccess('')
    if (!sourceKey || !selectedArklinePoItem) {
      setModelRows([])
      return
    }
    const source = arklinePoQcSources.find((item) => item.source_key === sourceKey)
    if (!source) {
      setModelRows([])
      return
    }
    const matchingPlanRows = arklineQcItems.filter((task) =>
      String(task.arkline_po_item_id || '') === String(selectedArklinePoItem.id || '') &&
      String(task.qc_type || 'INITIAL').toUpperCase() === 'INITIAL' &&
      task.source_type === source.source_type &&
      String(task.source_size || '').trim().toUpperCase() === String(source.size || '').trim().toUpperCase() &&
      (source.source_type === 'PO_RECEIPT_QUEUE'
        ? String(task.source_receipt_group_id || '') === String(source.receipt_group_id || '')
        : String(task.source_rack_location_id || '') === String(source.rack_location_id || ''))
    )
    const sourceLabel = source.source_label || `Size ${source.size}`
    const savedAllocatedQty = matchingPlanRows.reduce((sum, task) => sum + Number(task.allocated_qty || 0), 0)
    const sourceCapacity = Number(source.qty || 0) + savedAllocatedQty
    const baseRows = [{
      id: `arkline-po-source-${sourceKey}`,
      source_id: selectedArklinePoItem.id,
      source_type: source.source_type,
      source_receipt_group_id: source.receipt_group_id || null,
      source_rack_location_id: source.rack_location_id || null,
      source_size: source.size,
      model_name: selectedArklinePoItem.model_name,
      model_color: sourceLabel,
      qty_in: sourceCapacity,
      qty_qc: String(sourceCapacity),
      photo_url: selectedArklinePoItem.photo_url || '',
      allocations: [],
    }]
    setModelRows(buildModelRowsFromPersisted(
      baseRows,
      hydrateArklinePlanRows(matchingPlanRows, sourceLabel)
    ))
  }

  function handleArklineQcSourceChange(sourceId) {
    setSelectedArklineReworkSourceId(sourceId)
    setError('')
    setSuccess('')

    if (!selectedArklinePoItem) {
      setModelRows([])
      return
    }

    if (!sourceId) {
      if (qcMode === 're_qc') {
        setModelRows([])
      } else {
        handleArklinePoItemChange(selectedArklinePoItemKey)
      }
      return
    }

    const source = arklineReworkSources.find((item) => item.id === sourceId)
    if (!source) {
      setModelRows([])
      return
    }

    const matchingPlanRows = arklineQcItems.filter(
      (task) =>
        String(task.arkline_po_item_id || '') === String(selectedArklinePoItem.id || '') &&
        String(task.source_receipt_group_id || '') === source.id
    )
    const hydratedPlanRows = hydrateArklinePlanRows(
      matchingPlanRows,
      `RE-QC ROUND ${source.roundNumber}`
    )
    const baseRows = [
      {
        id: `arkline-rework-${source.id}`,
        source_id: selectedArklinePoItem.id,
        source_receipt_group_id: source.id,
        source_return_batch_id: source.returnBatchId,
        qc_round_number: source.roundNumber,
        model_id: '',
        model_name: selectedArklinePoItem.model_name,
        model_color: `RE-QC ROUND ${source.roundNumber}`,
        qty_in: source.totalQty,
        qty_qc: String(source.totalQty),
        photo_url: selectedArklinePoItem.photo_url || '',
        allocations: [],
      },
    ]

    setModelRows(buildModelRowsFromPersisted(baseRows, hydratedPlanRows))
  }

  function addModelRow() {
    if (!canEditSavedPlan) {
      return
    }

    newRowCounterRef.current += 1
    const rowId = `new-${newRowCounterRef.current}-${modelRows.length}`
    const sourceRow = selectedSource?.rows?.[0] || null
    setModelRows((prev) => [
      ...prev,
      {
        id: rowId,
        source_id: sourceRow?.id || selectedSourceId || '',
        model_id: '',
        product_model_variant_id: null,
        model_name: '',
        model_color: '',
        original_model_name: sourceRow?.model_name || '',
        original_model_color: sourceRow?.model_color || '',
        brand_name: sourceRow?.brand_name || '',
        category_name: sourceRow?.category_name || '',
        pic_name: sourceRow?.pic_name || '',
        model_replaced: false,
        qty_in: 0,
        qty_qc: '',
        photo_url: '',
        allocations: [],
      },
    ])
    setActiveModelRowId(rowId)
    setModelSearch('')
    setShowChooseModelModal(true)
  }

  function handleCloseChooseModelModal() {
    if (activeModelRowId) {
      setModelRows((prev) =>
        prev.filter((row) => {
          if (row.id !== activeModelRowId || !String(row.id || '').startsWith('new-')) {
            return true
          }

          return Boolean(
            row.model_id ||
              row.model_name ||
              row.model_color ||
              row.photo_url ||
              Number(row.qty_in || 0) > 0 ||
              Number(row.qty_qc || 0) > 0 ||
              (row.allocations || []).length
          )
        })
      )
    }

    setShowChooseModelModal(false)
    setActiveModelRowId('')
    setModelSearch('')
  }

  function updateModelRow(rowId, updates) {
    setModelRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, ...updates } : row)))
  }

  function handleChooseModel(item) {
    if (!activeModelRowId) return

    setModelRows((prev) =>
      prev.map((row) => {
        if (row.id !== activeModelRowId) return row

        const nextModelName = String(item.model_name || '').trim().toUpperCase()
        const nextModelColor = String(item.model_color || '').trim().toUpperCase()
        const originalModelName = row.original_model_name || row.model_name || nextModelName
        const originalModelColor = row.original_model_color || row.model_color || nextModelColor
        const isReplacement =
          Boolean(originalModelName || originalModelColor) &&
          (String(originalModelName || '').trim().toUpperCase() !== nextModelName ||
            String(originalModelColor || '').trim().toUpperCase() !== nextModelColor)

        return {
          ...row,
          model_id: String(item.model_id || item.id),
          product_model_variant_id: item.variant_id || null,
          model_name: nextModelName,
          model_color: nextModelColor,
          original_model_name: originalModelName,
          original_model_color: originalModelColor,
          brand_name: item.brand_name || row.brand_name || '',
          category_name: item.category_name || row.category_name || '',
          pic_name: item.pic_name || row.pic_name || '',
          model_replaced: row.model_replaced || isReplacement,
          photo_url: item.photo_url || row.photo_url || '',
        }
      })
    )
    setShowChooseModelModal(false)
    setActiveModelRowId('')
  }

  function isAllocationRowOpen(row) {
    if (Object.prototype.hasOwnProperty.call(allocationOpenRows, row.id)) {
      return allocationOpenRows[row.id]
    }
    return Boolean((row.allocations || []).length)
  }

  function toggleAllocationRow(rowId) {
  const row = modelRows.find((item) => item.id === rowId)
  const currentOpen = row ? isAllocationRowOpen(row) : false
  const nextOpen = !currentOpen

  setAllocationOpenRows((prev) => ({
    ...prev,
    [rowId]: nextOpen,
  }))

  if (nextOpen && row && !(row.allocations || []).length) {
    if (!canAdjustAllocations) {
      setError('Allocation is locked because QC for this source has already finished.')
      return
    }

    if (!qcMembers.length) {
      setError('No active QC user found')
      return
    }

    setError('')
    setModelRows((prev) =>
      prev.map((item) =>
        item.id === rowId
          ? {
              ...item,
              allocations: [
                {
                  id: `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  task_id: null,
                  member_email: '',
                  qty: '',
                  existing_status: 'queued',
                  locked_qty: 0,
                },
              ],
            }
          : item
      )
    )
  }
}

  function addAllocationSplit(rowId) {
    if (!canAdjustAllocations) {
      setError('Allocation is locked because QC for this source has already finished.')
      return
    }

    if (!qcMembers.length) {
      setError('No active QC user found')
      return
    }

    setError('')
    setAllocationOpenRows((prev) => ({
      ...prev,
      [rowId]: true,
    }))
    setModelRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              allocations: [
                ...(row.allocations || []),
                {
                  id: `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  task_id: null,
                  member_email: '',
                  qty: '',
                  existing_status: 'queued',
                  locked_qty: 0,
                },
              ],
            }
          : row
      )
    )
  }

  function updateAllocationSplit(rowId, splitId, updates) {
    setModelRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              allocations: (row.allocations || []).map((split) => (split.id === splitId ? { ...split, ...updates } : split)),
            }
          : row
      )
    )
  }

  function applyBulkAllocationToSelectedSource() {
    if (qcMode !== 'regular') {
      return
    }

    if (!selectedSource) {
      setError('Choose GRN and Koli/Sample first.')
      return
    }

    if (!canEditSavedPlan) {
      setError('Shortcut allocation is only available before QC has started for this source.')
      return
    }

    if (!canAdjustAllocations) {
      setError('Allocation is locked because QC for this source has already finished.')
      return
    }

    if (!qcMembers.length) {
      setError('No active QC user found')
      return
    }

    const inspectorEmail = String(bulkAllocationInspector || '').trim().toLowerCase()
    if (!inspectorEmail) {
      setError('Choose inspector first.')
      return
    }

    setError('')
    setSuccess('')
    setAllocationOpenRows((prev) => {
      const next = { ...prev }
      modelRows.forEach((row) => {
        next[row.id] = true
      })
      return next
    })
    setModelRows((prev) =>
      prev.map((row) => {
        const inboundQty = Number(row.qty_in || 0)
        const existingSplit = (row.allocations || []).find((split) => !isDoneAllocation(split)) || null

        return {
          ...row,
          qty_qc: String(inboundQty),
          allocations:
            inboundQty > 0
              ? [
                  {
                    id: existingSplit?.id || `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    task_id: existingSplit?.task_id || null,
                    member_email: inspectorEmail,
                    qty: String(inboundQty),
                    existing_status: existingSplit?.existing_status || 'queued',
                    locked_qty: Number(existingSplit?.locked_qty || 0),
                  },
                ]
              : [],
        }
      })
    )
    setSuccess('Shortcut allocation applied. Review and save QC plan.')
  }

  function removeAllocationSplit(rowId, splitId) {
    setModelRows((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              allocations: (row.allocations || []).filter((split) => split.id !== splitId),
            }
          : row
      )
    )
  }

  function canEditAllocationMember(split) {
    return canAdjustAllocations && (!split.existing_status || split.existing_status === 'queued')
  }

  function canEditAllocationQty(split) {
    return canAdjustAllocations && (!split.existing_status || split.existing_status === 'queued')
  }

  function canRemoveAllocationSplit(split) {
    return canAdjustAllocations && Number(split.locked_qty || 0) <= 0 && (!split.existing_status || split.existing_status === 'queued')
  }

  function isDoneAllocation(split) {
    return String(split?.existing_status || '').trim().toLowerCase() === 'done'
  }

  function getVisibleAllocations(row) {
    return (row.allocations || []).filter((split) => !isDoneAllocation(split))
  }

  function getVisibleStartedAllocations(row) {
    return (row.startedAllocations || []).filter((split) => !isDoneAllocation(split))
  }

  function getEditableAllocationTotal(row) {
    return (row.allocations || []).reduce((sum, split) => sum + Number(split.qty || 0), 0)
  }

  function getStartedAllocationTotal(row) {
    return (row.startedAllocations || []).reduce((sum, split) => sum + Number(split.qty || 0), 0)
  }

  function getAllocationTotalForRow(row) {
    return getEditableAllocationTotal(row) + getStartedAllocationTotal(row)
  }

  function isRowFullyGraded(row) {
    const allocations = [...(row.allocations || []), ...(row.startedAllocations || [])]
    const qcIn = Number(row.qty_qc || 0)
    return qcIn > 0 && allocations.length > 0 &&
      allocations.every((split) => split.task_id && isDoneAllocation(split)) &&
      getAllocationTotalForRow(row) >= qcIn
  }

  function removeModelRow(rowId) {
    const rowIndex = modelRows.findIndex((row) => row.id === rowId)
    if (rowIndex <= 0 || modelRows.length <= 1) {
      return
    }

    if (typeof window !== 'undefined') {
      const confirmed = window.confirm('Remove this model row?')
      if (!confirmed) return
    }
    setModelRows((prev) => prev.filter((row) => row.id !== rowId))
  }

  async function handleModelPhotoChange(event) {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      setModelPhotoFile(file)
      const dataUrl = await readFileAsDataUrl(file)
      setModelDraft((prev) => ({
        ...prev,
        photo_url: dataUrl,
      }))
    } catch (photoError) {
      setModelModalError(photoError.message)
    }
  }

  async function handleSaveModel() {
    setModelModalError('')

    if (!modelDraft.model_name.trim()) {
      setModelModalError('Model name is required.')
      return
    }

    let photoUrl = modelDraft.photo_url || ''

    if (modelPhotoFile) {
      const fileExt = modelPhotoFile.name.split('.').pop()?.toLowerCase() || 'jpg'
      const activeRow = modelRows.find((row) => row.id === activeModelRowId) || {}
      const storageRow = {
        ...activeRow,
        model_name: modelDraft.model_name.trim().toUpperCase(),
      }
      const fileName = getStablePhotoFileName(modelDraft.model_color || modelDraft.model_name, fileExt)
      const filePath = [getProductPhotoBasePathFromRow(storageRow, catalogCategoryById), fileName].join('/')

      const { error: uploadError } = await supabase.storage
        .from(PRODUCT_PHOTOS_BUCKET)
        .upload(filePath, modelPhotoFile, { upsert: true })

      if (uploadError) {
        setModelModalError(uploadError.message)
        return
      }

      const { data: publicUrlData } = supabase.storage
        .from(PRODUCT_PHOTOS_BUCKET)
        .getPublicUrl(filePath)

      photoUrl = publicUrlData.publicUrl || ''
    }

    const { data: insertedModel, error: insertError } = await supabase
      .from('dir_product_models')
      .insert([
        {
          model_name: modelDraft.model_name.trim().toUpperCase(),
          is_active: true,
        },
      ])
      .select('id, model_name')
      .single()

    if (insertError) {
      setModelModalError(insertError.message)
      return
    }

    setProductModels((prev) => [...prev, insertedModel])

    if (activeModelRowId) {
      updateModelRow(activeModelRowId, {
        model_id: String(insertedModel.id),
        model_name: insertedModel.model_name,
        model_color: modelDraft.model_color.trim().toUpperCase() || '',
        photo_url: photoUrl || '',
      })
    }

    setShowModelModal(false)
    setShowChooseModelModal(false)
    setModelDraft({
      model_name: '',
      model_color: '',
      photo_url: '',
    })
    setModelPhotoFile(null)
    setSuccess('Model added successfully.')
  }

  function resetRegularPlanner() {
    setGrnSearch('')
    setSelectedInboundId('')
    setSelectedSourceKey('')
    setBulkAllocationInspector('')
    setUnloadRows([])
    setModelRows([])
  }

  function resetArklinePlanner() {
    setSelectedArklineProductId('')
    setSelectedArklineCategory('')
    setArklineProductSearch('')
    setShowArklineProductOptions(false)
    setSelectedArklinePoId('')
    setSelectedArklinePoItemKey('')
    setArklinePoQcReceivedItemIds([])
    setArklinePoQcReceivedItemsLoading(false)
    setArklinePoQcSources([])
    setSelectedArklinePoQcSourceId('')
    setArklinePoQcSourceLoading(false)
    setSelectedArklineReworkSourceId('')
    setModelRows([])
  }

  async function getCurrentUserEmail() {
    const { data: authData } = await supabase.auth.getUser()
    return authData?.user?.email || ''
  }

  async function handleCloseSelectedSourceShortage() {
    if (!selectedSource || !selectedSourceCoverage?.hasShortage) {
      return
    }

    if (selectedSourceCoverage.allocatedQty < selectedSourceCoverage.qcInQty) {
      setError('Allocate all QC In before closing this shortage.')
      return
    }

    const shortageQty = Math.abs(Number(selectedSourceCoverage.varianceQty || 0))
    const confirmed = window.confirm(`QC In is ${shortageQty} pcs less than inbound qty. Close this Koli/Sample as shortage?`)
    if (!confirmed) {
      return
    }

    setSaving(true)
    setError('')
    setSuccess('')

    const closedAt = new Date().toISOString()
    const closedBy = await getCurrentUserEmail()
    const sourceRowIds = (selectedSource.rows || []).map((row) => Number(row.id || 0)).filter(Boolean)

    if (sourceRowIds.length) {
      const { error: sourceCloseError } = await supabase
        .from('inbound_unload')
        .update({
          qc_receiving_status: 'CLOSED',
          qc_receiving_closed_at: closedAt,
          qc_receiving_closed_by: closedBy || null,
        })
        .in('id', sourceRowIds)

      if (sourceCloseError) {
        setError(sourceCloseError.message)
        setSaving(false)
        return
      }
    }

    setUnloadRows((prev) =>
      prev.map((row) =>
        sourceRowIds.includes(Number(row.id || 0))
          ? {
              ...row,
              qc_receiving_status: 'CLOSED',
              qc_receiving_closed_at: closedAt,
              qc_receiving_closed_by: closedBy || null,
            }
          : row
      )
    )

    const sourceRowsAfterClose = (selectedSource.rows || []).map((row) => ({
      ...row,
      qc_receiving_status: 'CLOSED',
      qc_receiving_closed_at: closedAt,
      qc_receiving_closed_by: closedBy || null,
    }))
    const selectedSourceAfterClose = {
      ...selectedSource,
      rows: sourceRowsAfterClose,
    }

    setModelRows(buildModelRowsForSource(selectedSourceAfterClose, unloadRows, qcItems))
    setSourceDetailsExpanded(getSourceStatus(selectedSourceAfterClose, qcItems) !== 'completed')
    setSuccess('Shortage closed. This Koli/Sample can be completed once QC grading is done.')
    setSaving(false)
  }

  async function updateSelectedSourceReceivingStatus({ receivingStatus, receivingClosedAt, receivingClosedBy }) {
    const sourceRowIds = (selectedSource?.rows || []).map((row) => Number(row.id || 0)).filter(Boolean)
    if (!sourceRowIds.length) {
      return null
    }

    const sourcePayload = receivingStatus === 'CLOSED'
      ? {
          qc_receiving_status: 'CLOSED',
          qc_receiving_closed_at: receivingClosedAt,
          qc_receiving_closed_by: receivingClosedBy || null,
        }
      : {
          qc_receiving_status: 'OPEN',
          qc_receiving_closed_at: null,
          qc_receiving_closed_by: null,
        }

    const { error: sourceStatusError } = await supabase
      .from('inbound_unload')
      .update(sourcePayload)
      .in('id', sourceRowIds)

    if (sourceStatusError) {
      return sourceStatusError
    }

    setUnloadRows((prev) =>
      prev.map((row) =>
        sourceRowIds.includes(Number(row.id || 0))
          ? {
              ...row,
              ...sourcePayload,
            }
          : row
      )
    )

    return null
  }

  async function handleSavePlan() {
    setError('')
    setSuccess('')

    if (qcMode === 'arkline' || qcMode === 're_qc') {
      if (!modelRows.length) {
        setError(qcMode === 're_qc' ? 'Choose a returned-goods source first.' : 'Choose Arkline product or PO item first.')
        return
      }

      if (qcMode === 're_qc' && !selectedArklineReworkSource) {
        setError('Choose a Re-QC returned-goods source first.')
        return
      }
      if (qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'garment' &&
        selectedArklinePoItem && !selectedArklinePoQcSource) {
        setError('Choose a received PO receipt or PO-linked pallet source before allocating QC.')
        return
      }

      const invalidRow = modelRows.find((row) => {
        const rowQcIn = Number(row.qty_qc || 0)
        const hasInvalidSplit = (row.allocations || []).some(
          (split) => !String(split.member_email || '').trim() || Number(split.qty || 0) <= 0
        )
        const exceedsQcIn = rowQcIn > 0 && getAllocationTotalForRow(row) > rowQcIn

        if (!row.model_name.trim() || hasInvalidSplit || exceedsQcIn) {
          return true
        }

        return false
      })

      if (invalidRow) {
        setError('Every allocation must have a product, inspector, and qty. Allocated qty cannot be greater than QC In.')
        return
      }

      if (isMaterialQcMode) {
        if (!selectedMaterialPo || !selectedMaterialPoItem) {
          setError('Choose a received Material PO and material first.')
          return
        }
        if (!qcMembers.length) {
          setError('No active QC user found')
          return
        }
        setSaving(true)
        const updates = []
        const inserts = []
        let materialError = ''
        modelRows.forEach((row) => {
          ;(row.allocations || []).forEach((split) => {
            if (!split.member_email || Number(split.qty || 0) <= 0) return
            const persisted = split.task_id ? currentPlanRows.find((task) => task.id === split.task_id) : null
            const payload = {
              material_po_ordered_item_id: selectedMaterialPoItem.id,
              material_po_receipt_id: arklineMaterialReceipts.find((receipt) => String(receipt.material_po_ordered_item_id) === String(selectedMaterialPoItem.id))?.id || null,
              material_po_number: selectedMaterialPo.material_po_number,
              material_name: row.model_name,
              material_variant: row.model_color || null,
              assigned_to: String(split.member_email).trim().toLowerCase(),
              allocated_qty: Number(split.qty || 0),
              locked_qty: Number(persisted?.locked_qty ?? split.locked_qty ?? 0),
            }
            if (persisted) {
              updates.push({ id: persisted.id, ...payload, status: persisted.status, finished_at: persisted.finished_at })
            } else {
              inserts.push({ ...payload, status: 'queued', qty_a: 0, qty_b: 0, qty_c: 0, stopwatch_seconds: 0 })
            }
          })
        })
        for (const update of updates) {
          const { error: updateError } = await supabase.from('arkline_material_qc').update(update).eq('id', update.id)
          if (updateError) { materialError = updateError.message; break }
        }
        if (!materialError && inserts.length) {
          const { error: insertError } = await supabase.from('arkline_material_qc').insert(inserts)
          if (insertError) materialError = insertError.message
        }
        if (!materialError) {
          const { data, error: refreshError } = await supabase.from('arkline_material_qc').select('*').order('created_at', { ascending: true })
          if (refreshError) materialError = refreshError.message
          else {
            setArklineMaterialQcItems(data || [])
            setSuccess('Material QC allocation saved.')
          }
        }
        if (materialError) setError(materialError)
        setSaving(false)
        return
      }

      if (selectedArklineReworkSource) {
        const committedQty = arklineQcItems
          .filter(
            (task) =>
              String(task.source_receipt_group_id || '') === selectedArklineReworkSource.id &&
              task.status !== 'queued'
          )
          .reduce((sum, task) => sum + Number(task.allocated_qty || 0), 0)
        const editableCapacity = Math.max(0, selectedArklineReworkSource.totalQty - committedQty)
        if (allocationTotal > editableCapacity) {
          setError(`Re-QC allocation cannot exceed the editable returned qty (${editableCapacity}).`)
          return
        }
      }

      if (!qcMembers.length) {
        setError('No active QC user found')
        return
      }

      setSaving(true)

      const qcCycleId = currentPlanRows.find((task) => task.qc_cycle_id)?.qc_cycle_id || crypto.randomUUID()
      const nextQcCycleId = arklinePlannerMode === 'po' && !selectedArklineReworkSource &&
        currentPlanRows.some((task) => task.status === 'done') ? crypto.randomUUID() : qcCycleId
      const referencedPersistedTaskIds = new Set()
      const insertPayload = []
      const updatesForPersistedRows = []
      let blockingError = ''

      modelRows.forEach((row) => {
        ;(row.allocations || []).forEach((split) => {
          if (blockingError) return
          if (!split.member_email || Number(split.qty || 0) <= 0) return

          const persistedRow = split.task_id ? currentPlanRows.find((item) => item.id === split.task_id) || null : null
          if (persistedRow?.id) {
            referencedPersistedTaskIds.add(persistedRow.id)
          }
          const lockedQty = Number(persistedRow?.locked_qty ?? split.locked_qty ?? 0)
          const allocatedQty = Number(split.qty || 0)

          // Completed tasks are immutable once finalized; leave them untouched when adding a batch.
          if (arklinePlannerMode === 'po' && !selectedArklineReworkSource && persistedRow?.status === 'done') {
            if (allocatedQty !== Number(persistedRow.allocated_qty) ||
                String(split.member_email).trim().toLowerCase() !== String(persistedRow.assigned_to).trim().toLowerCase()) {
              blockingError = 'Completed QC tasks cannot be changed. Add a new allocation instead.'
            }
            return
          }

          if (allocatedQty < lockedQty) {
            blockingError = `Allocated qty for ${split.member_email} on ${row.model_name} cannot be less than the committed qty (${lockedQty}).`
            return
          }

          const basePayload = {
            po_id: arklinePlannerMode === 'po' && selectedArklinePoId !== '__NO_PO__' ? String(selectedArklinePo?.id || '').trim().toUpperCase() || null : null,
            arkline_po_item_id: arklinePlannerMode === 'po' ? row.source_id || selectedArklinePoItem?.id || null : null,
            sku_induk:
              arklinePlannerMode === 'po'
                ? String(selectedArklinePoItem?.sku_induk || '').trim().toUpperCase() || null
                : String(selectedArklineProduct?.parent_sku || selectedArklineProduct?.id || '').trim().toUpperCase() || null,
            assigned_to: String(split.member_email || '').trim().toLowerCase(),
            allocated_qty: allocatedQty,
            model_name: row.model_name.trim(),
            photo_url: row.photo_url || null,
            locked_qty: lockedQty,
            source_type: selectedArklineReworkSource
              ? null
              : selectedArklinePoQcSource?.source_type || null,
            source_receipt_group_id: selectedArklineReworkSource?.id || selectedArklinePoQcSource?.receipt_group_id || null,
            source_size: selectedArklineReworkSource ? null : selectedArklinePoQcSource?.size || null,
            source_rack_location_id: selectedArklineReworkSource
              ? null
              : selectedArklinePoQcSource?.rack_location_id || null,
            source_return_batch_id: selectedArklineReworkSource?.returnBatchId || null,
            qc_round_number: Number(selectedArklineReworkSource?.roundNumber || 1),
            qc_type: selectedArklineReworkSource ? 'RE_QC' : 'INITIAL',
            qc_cycle_id: persistedRow?.qc_cycle_id || nextQcCycleId,
          }

          if (persistedRow) {
            updatesForPersistedRows.push({
              id: persistedRow.id,
              ...basePayload,
              status: persistedRow.status,
              finished_at: persistedRow.finished_at,
            })
          } else {
            insertPayload.push({
              ...basePayload,
              status: 'queued',
              qty_a: 0,
              qty_b: 0,
              qty_c: 0,
              stopwatch_seconds: 0,
            })
          }
        })
      })

      if (blockingError) {
        setError(blockingError)
        setSaving(false)
        return
      }

      updatesForPersistedRows.sort((left, right) => {
        const leftOldQty = Number(currentPlanRows.find((task) => task.id === left.id)?.allocated_qty || 0)
        const rightOldQty = Number(currentPlanRows.find((task) => task.id === right.id)?.allocated_qty || 0)
        return (left.allocated_qty - leftOldQty) - (right.allocated_qty - rightOldQty)
      })

      for (const updateRow of updatesForPersistedRows) {
        const { error: updateError } = await supabase
          .from('arkline_qc')
          .update(updateRow)
          .eq('id', updateRow.id)

        if (updateError) {
          setError(updateError.message)
          setSaving(false)
          return
        }
      }

      if (insertPayload.length) {
        const { error: insertError } = await supabase.from('arkline_qc').insert(insertPayload)

        if (insertError) {
          setError(insertError.message)
          setSaving(false)
          return
        }
      }

      const { data: nextQcItems, error: refreshError } = await supabase
        .from('arkline_qc')
          .select('*')
          .order('created_at', { ascending: false })

      if (refreshError) {
        setError(refreshError.message)
        setSaving(false)
        return
      }

      setArklineQcItems(nextQcItems || [])

      if (qcMode === 'arkline' && arklinePlannerMode === 'product' && selectedArklineProduct) {
        const matchingPlanRows = hydrateArklinePlanRows(
          (nextQcItems || []).filter(
          (item) =>
            !item.po_id &&
              String(item.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC' &&
              String(item.sku_induk || '').trim().toUpperCase() === selectedArklineProductSku
          ),
          selectedArklineProduct.model_color || 'ARKLINE PRODUCT'
        )

        setModelRows(
          buildModelRowsFromPersisted(
            [
              {
                id: `arkline-product-${selectedArklineProduct.id}`,
                source_id: null,
                model_id: String(selectedArklineProduct.id),
                model_name: selectedArklineProduct.model_name,
                model_color: selectedArklineProduct.model_color || 'ARKLINE PRODUCT',
                qty_in: 0,
                qty_qc: modelRows[0]?.qty_qc || '',
                photo_url: selectedArklineProduct.photo_url || '',
                allocations: [],
              },
            ],
            matchingPlanRows
          )
        )
      }

      if (arklinePlannerMode === 'po' && selectedArklinePoItem) {
        const matchingPlanRows = hydrateArklinePlanRows(
          (nextQcItems || []).filter(
            (item) =>
              String(item.po_id || '').trim().toUpperCase() === String(selectedArklinePo?.id || '').trim().toUpperCase() &&
              String(item.arkline_po_item_id || '').trim() === String(selectedArklinePoItem.id) &&
              (selectedArklineReworkSource
                ? String(item.source_receipt_group_id || '') === selectedArklineReworkSource.id
                : selectedArklinePoQcSource
                  ? item.source_type === selectedArklinePoQcSource.source_type &&
                    String(item.source_receipt_group_id || '') === String(selectedArklinePoQcSource.receipt_group_id || '') &&
                    String(item.source_size || '').trim().toUpperCase() === String(selectedArklinePoQcSource.size || '').trim().toUpperCase() &&
                    String(item.source_rack_location_id || '') === String(selectedArklinePoQcSource.rack_location_id || '')
                  : !item.source_type && !item.source_receipt_group_id && String(item.qc_type || 'INITIAL').toUpperCase() !== 'RE_QC')
          ),
          selectedArklinePoItem.model_color || `PO ${selectedArklinePoItem.po_label}`
        )

        setModelRows(
          buildModelRowsFromPersisted(
            [
              {
                id: `arkline-po-${selectedArklinePoItem.id}`,
                source_id: selectedArklinePoItem.id,
                model_id: '',
                model_name: selectedArklinePoItem.model_name,
                model_color: selectedArklinePoItem.model_color,
                qty_in: Number(selectedArklinePoItem.qty_in || 0),
                photo_url: selectedArklinePoItem.photo_url || '',
                allocations: [],
                startedAllocations: [],
              },
            ],
            matchingPlanRows
          )
        )
      }

      resetArklinePlanner()
      setSuccess(qcMode === 're_qc' ? 'Re-QC plan saved.' : 'Arkline QC plan saved.')
      setSaving(false)
      return
    }

    if (!selectedInbound || !selectedSourceId) {
      setError('Choose GRN and Koli/Sample first.')
      return
    }

    const receivingSummary = getModelRowsQuantitySummary(modelRows)
    const hasReceivingShortage = receivingSummary.expectedQty > 0 && receivingSummary.qcInQty < receivingSummary.expectedQty
    const alreadyClosed = Boolean(selectedSourceCoverage?.sourceRowsClosed)
    let receivingStatus = receivingSummary.qcInQty >= receivingSummary.expectedQty || alreadyClosed ? 'CLOSED' : 'OPEN'
    let receivingClosedAt = receivingStatus === 'CLOSED' ? new Date().toISOString() : null
    let receivingClosedBy = ''

    const invalidRow = modelRows.find((row) => {
      const splitTotal = getAllocationTotalForRow(row)
      const hasInvalidSplit = (row.allocations || []).some(
        (split) => !String(split.member_email || '').trim() || Number(split.qty || 0) <= 0
      )

      return !row.model_name.trim() || Number(row.qty_qc || 0) < 0 || hasInvalidSplit || splitTotal > Number(row.qty_qc || 0)
    })
    if (invalidRow) {
      setError('Every model row must have a model. Allocated qty cannot be greater than QC In.')
      return
    }

    if (qcInQty <= 0) {
      const confirmed = receivingSummary.expectedQty > 0
        ? window.confirm('QC In is 0 pcs. Close this Koli/Sample as full shortage?')
        : false

      if (!confirmed) {
        setError('QC In must be greater than 0, unless this Koli/Sample is closed as shortage.')
        return
      }

      receivingStatus = 'CLOSED'
      receivingClosedAt = new Date().toISOString()
      receivingClosedBy = await getCurrentUserEmail()
      setSaving(true)

      const sourceStatusError = await updateSelectedSourceReceivingStatus({
        receivingStatus,
        receivingClosedAt,
        receivingClosedBy,
      })

      if (sourceStatusError) {
        setError(sourceStatusError.message)
        setSaving(false)
        return
      }

      resetRegularPlanner()
      setSuccess('Receiving shortage closed. This Koli/Sample still needs QC grading.')
      setSaving(false)
      return
    }

    if (!qcMembers.length) {
      setError('No active QC user found')
      return
    }

    if (hasReceivingShortage && !alreadyClosed) {
      const shortageQty = Math.abs(Number(receivingSummary.varianceQty || 0))
      const confirmed = window.confirm(`QC In is ${shortageQty} pcs less than inbound qty. Close this Koli/Sample as shortage?`)
      if (confirmed) {
        receivingStatus = 'CLOSED'
        receivingClosedAt = new Date().toISOString()
      }
    }

    if (receivingStatus === 'CLOSED') {
      receivingClosedBy = await getCurrentUserEmail()
    }

    setSaving(true)

    const insertPayload = []
    const updatesForPersistedRows = []
    let blockingError = ''
    modelRows.forEach((row) => {
      ;(row.allocations || []).forEach((split) => {
        if (blockingError) {
          return
        }
        if (!split.member_email || Number(split.qty || 0) <= 0) {
          return
        }

        const persistedRow = split.task_id ? currentPlanRows.find((item) => item.id === split.task_id) || null : null
        const lockedQty = Number(persistedRow?.locked_qty ?? split.locked_qty ?? 0)
        const allocatedQty = Number(split.qty || 0)

        if (persistedRow && persistedRow.status !== 'queued') {
          blockingError = `Allocation for ${split.member_email} on ${row.model_name} has already started and cannot be changed.`
          return
        }

        if (allocatedQty < lockedQty) {
          blockingError = `Allocated qty for ${split.member_email} on ${row.model_name} cannot be less than the committed qty (${lockedQty}).`
          return
        }

        const basePayload = {
          inbound_id: selectedInbound.id,
          inbound_unload_id: row.source_id || selectedSourceId,
          assigned_to: String(split.member_email || '').trim().toLowerCase(),
          allocated_qty: allocatedQty,
          expected_qty: Number(row.qty_in || 0),
          qty_in: Number(row.qty_qc || 0),
          model_name: row.model_name.trim(),
          variant_name: row.model_color.trim() || null,
          product_model_id: Number(row.model_id || 0) || null,
          product_model_variant_id: Number(row.product_model_variant_id || 0) || null,
          original_model_name: row.model_replaced ? row.original_model_name || null : null,
          original_variant_name: row.model_replaced ? row.original_model_color || null : null,
          model_replaced: Boolean(row.model_replaced),
          photo_url: row.photo_url || null,
          locked_qty: lockedQty,
        }

        if (persistedRow) {
          updatesForPersistedRows.push({
            id: persistedRow.id,
            ...basePayload,
            status: persistedRow.status,
            finished_at: persistedRow.finished_at,
            started_at: persistedRow.started_at,
            paused_at: persistedRow.paused_at,
            pause_reason: persistedRow.pause_reason,
          })
          return
        }

        insertPayload.push({
          ...basePayload,
          is_confirmed: true,
          status: 'queued',
        })
      })
    })

    if (blockingError) {
      setError(blockingError)
      setSaving(false)
      return
    }

    let insertedRows = []
    if (insertPayload.length) {
      const insertResponse = await supabase
        .from('qc_items')
        .insert(insertPayload)
        .select('*')

      if (insertResponse.error) {
        setError(insertResponse.error.message)
        setSaving(false)
        return
      }

      insertedRows = (insertResponse.data || []).map(normalizeQcItemRow)
    }

    const updatedRows = []
    for (const row of updatesForPersistedRows) {
      const { data: updatedRow, error: updateError } = await supabase
        .from('qc_items')
        .update({
          inbound_id: row.inbound_id,
          inbound_unload_id: row.inbound_unload_id,
          assigned_to: row.assigned_to,
          allocated_qty: row.allocated_qty,
          expected_qty: row.expected_qty,
          qty_in: row.qty_in,
          model_name: row.model_name,
          variant_name: row.variant_name,
          product_model_id: row.product_model_id,
          product_model_variant_id: row.product_model_variant_id,
          original_model_name: row.original_model_name,
          original_variant_name: row.original_variant_name,
          model_replaced: row.model_replaced,
          photo_url: row.photo_url,
          locked_qty: row.locked_qty,
          status: row.status,
          finished_at: row.finished_at,
          started_at: row.started_at,
          paused_at: row.paused_at,
          pause_reason: row.pause_reason,
        })
        .eq('id', row.id)
        .select('*')
        .single()

      if (updateError) {
        setError(updateError.message)
        setSaving(false)
        return
      }

      updatedRows.push(normalizeQcItemRow(updatedRow))
    }

    const sourceStatusError = await updateSelectedSourceReceivingStatus({
      receivingStatus,
      receivingClosedAt,
      receivingClosedBy,
    })

    if (sourceStatusError) {
      setError(sourceStatusError.message)
      setSaving(false)
      return
    }

    const nextQcItems = [
      ...qcItems.filter((item) => !updatedRows.some((updated) => updated.id === item.id)),
      ...updatedRows,
      ...insertedRows,
    ]

    setQcItems(nextQcItems)
    resetRegularPlanner()
    setSuccess('QC plan saved.')
    setSaving(false)
  }

  if (loading) {
    return <p style={styles.emptyText}>Loading QC receiving setup...</p>
  }

  if (qcMode === 're_qc' && reQcSource === 'regular') {
    return (
      <div style={styles.wrapper}>
        <div style={shellCardStyle}>
          <h2 style={styles.sectionTitle}>QC Receiving & Allocation</h2>
          <ReceivingModePicker qcMode={qcMode} reQcSource={reQcSource} arklinePlannerMode={arklinePlannerMode} isMobileLayout={isMobileLayout} onModeChange={handleQcModeChange} onReQcSourceChange={setReQcSource} onArklinePlannerModeChange={handleArklinePlannerModeChange} />
          <RegularReQcWorkflow view="queue" source={reQcSource} />
        </div>
      </div>
    )
  }

  return (
    <div style={{ ...styles.wrapper, paddingBottom: isMobileLayout ? '20px' : 0 }}>
      <div style={shellCardStyle}>
        <h2 style={styles.sectionTitle}>QC Receiving & Allocation</h2>

        <ReceivingModePicker qcMode={qcMode} reQcSource={reQcSource} arklinePlannerMode={arklinePlannerMode} isMobileLayout={isMobileLayout} onModeChange={handleQcModeChange} onReQcSourceChange={setReQcSource} onArklinePlannerModeChange={handleArklinePlannerModeChange} />

        {qcMode === 'arkline' || qcMode === 're_qc' ? (
          <>
            {qcMode === 're_qc' ? (
              <div style={arklineChoiceGridStyle}>
                <div style={styles.field}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label style={styles.label}>{reQcSource === 'arkline-loan' ? 'Loan Number' : 'PO ID'}</label>
                    <ArklineReQcSourceSwitch loanMode={reQcSource === 'arkline-loan'} onChange={setReQcSource} showLabels />
                  </div>
                  <select
                    value={reQcSource === 'arkline-loan' ? selectedLoanId : selectedArklinePoId}
                    onChange={(event) => {
                      if (reQcSource === 'arkline-loan') setSelectedLoanId(event.target.value)
                      else handleArklinePoChange(event.target.value)
                    }}
                    style={styles.select}
                  >
                    {reQcSource === 'arkline-loan' ? (
                      <>
                        <option value="">Choose Loan Number</option>
                        {loanSources.map((loan) => <option key={loan.loan_id} value={loan.loan_id}>{loan.loan_number}</option>)}
                      </>
                    ) : (
                      <>
                        <option value="">{visibleArklinePoOptions.length ? 'Choose PO' : 'No returned goods ready for Re-QC'}</option>
                        {visibleArklinePoOptions.map((item) => <option key={item.id} value={item.id}>{item.po_number}</option>)}
                      </>
                    )}
                  </select>
                  {reQcSource === 'arkline-loan' && loanSourceError ? <span style={styles.helperText}>{loanSourceError}</span> : null}
                </div>
              </div>
            ) : null}
            {qcMode === 're_qc' && reQcSource === 'arkline-loan' ? null : (
              <>
            {qcMode === 'arkline' ? (
              <>
                <div style={styles.field}>
                  <label style={styles.label}>QC Mode</label>
                  <div style={{ ...styles.modeRow, width: isMobileLayout ? '100%' : 'auto' }}>
                    {[
                      ['garment', 'Garment'],
                      ['material', 'Material'],
                    ].map(([target, label]) => (
                      <button
                        key={target}
                        type="button"
                        onClick={() => handleArklineQcTargetChange(target)}
                        style={{ ...styles.modeButton, ...(arklineQcTarget === target ? styles.modeButtonActive : {}), ...(isMobileLayout ? { flex: 1 } : {}) }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p style={styles.infoText}>Allocate only returned repair goods that are ready for another QC round.</p>
            )}

            {qcMode === 'arkline' && arklinePlannerMode === 'product' ? (
              <div style={arklineChoiceGridStyle}>
                <div style={styles.field}>
                  <label style={styles.label}>Product Category</label>
                  <select
                    value={selectedArklineCategory}
                    onChange={(event) => handleArklineCategoryChange(event.target.value)}
                    style={styles.select}
                  >
                    <option value="">{arklineProductCategories.length ? 'All categories' : 'No category found'}</option>
                    {arklineProductCategories.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Product</label>
                  <div style={styles.comboBox}>
                    <input
                      value={arklineProductSearch}
                      onChange={(event) => handleArklineProductSearchChange(event.target.value)}
                      onFocus={() => setShowArklineProductOptions(true)}
                      onClick={handleArklineProductFieldClick}
                      style={styles.input}
                      placeholder={
                        arklineFilteredProducts.length
                          ? 'Type product name'
                          : arklineProducts.length
                            ? 'No product in this category'
                            : 'No Arkline product found'
                      }
                    />
                    {showArklineProductOptions && arklineFilteredProducts.length ? (
                      <div style={styles.comboList}>
                        {arklineFilteredProducts.map((item) => (
                          <button
                            key={`${item.id}-${getArklineProductLabel(item)}`}
                            type="button"
                            onMouseDown={(event) => {
                              event.preventDefault()
                              handleArklineProductChange(String(item.id))
                            }}
                            style={styles.comboOption}
                          >
                            <strong>{getArklineProductLabel(item)}</strong>
                            <span style={styles.comboOptionMeta}>
                              {item.category_name || 'NO CATEGORY'}
                              {item.parent_sku ? ` · ${item.parent_sku}` : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <span style={styles.helperText}>
                    {selectedArklineCategory ? `Filtered by ${selectedArklineCategory}` : 'Type nama_produk untuk memilih produk.'}
                  </span>
                </div>
              </div>
            ) : isMaterialQcMode ? (
              <div style={arklineChoiceGridStyle}>
                <div style={styles.field}>
                  <label style={styles.label}>Material PO</label>
                  <select value={selectedMaterialPoId} onChange={(event) => handleMaterialQcPoChange(event.target.value)} style={styles.select}>
                    <option value="">{materialQcPoOptions.length ? 'Choose received Material PO' : 'No received Accessories PO requiring QC'}</option>
                    {materialQcPoOptions.map((item) => <option key={item.id} value={item.id}>{item.material_po_number}</option>)}
                  </select>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Material in PO</label>
                  <select
                    value={selectedMaterialPoItemId}
                    onChange={(event) => handleMaterialQcItemChange(event.target.value)}
                    style={{ ...styles.select, ...(!selectedMaterialPoId ? styles.selectDisabled : {}) }}
                    disabled={!selectedMaterialPoId}
                  >
                    <option value="">{selectedMaterialPoId ? 'Choose received material' : 'Choose PO first'}</option>
                    {materialQcLineOptions.map((line) => (
                      <option key={line.id} value={line.id}>
                        {line.material_name_snapshot || 'Material'}{line.color_variant ? ` / ${line.color_variant}` : ''} · Received {Number(materialQcReceivedByItem.get(String(line.id)) || 0).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div style={arklineChoiceGridStyle}>
                {qcMode !== 're_qc' ? <div style={styles.field}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label style={styles.label}>PO ID</label>
                  </div>
                  <select value={selectedArklinePoId} onChange={(event) => handleArklinePoChange(event.target.value)} style={styles.select}>
                    <option value="">
                      {visibleArklinePoOptions.length
                        ? 'Choose PO'
                        : qcMode === 're_qc'
                          ? 'No returned goods ready for Re-QC'
                          : 'No Arkline PO found'}
                    </option>
                    {visibleArklinePoOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.po_number}
                      </option>
                    ))}
                  </select>
                </div> : null}

                <div style={styles.field}>
                  <label style={styles.label}>Product in PO</label>
                  <select
                    value={selectedArklinePoItemKey}
                    onChange={(event) => handleArklinePoItemChange(event.target.value)}
                    style={{ ...styles.select, ...(!selectedArklinePoId ? styles.selectDisabled : {}) }}
                    disabled={!selectedArklinePoId || arklinePoQcReceivedItemsLoading}
                  >
                    <option value="">
                      {!selectedArklinePoId
                        ? 'Choose PO first'
                        : arklinePoQcReceivedItemsLoading
                          ? 'Checking received products...'
                          : arklinePoItemOptions.length
                            ? 'Choose received product in PO'
                            : 'No products received for this PO'}
                    </option>
                    {arklinePoItemOptions.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.model_color ? `${item.model_name} / ${item.model_color}` : item.model_name}
                      </option>
                    ))}
                  </select>
                </div>

                {qcMode === 're_qc' && selectedArklinePoItem ? (
                  <div style={styles.field}>
                    <label style={styles.label}>Returned Goods Source</label>
                    <select
                      value={selectedArklineReworkSourceId}
                      onChange={(event) => handleArklineQcSourceChange(event.target.value)}
                      style={styles.select}
                    >
                      <option value="">Choose returned-goods receipt</option>
                      {arklineReworkSources.map((source) => (
                        <option key={source.id} value={source.id} disabled={source.editableQty <= 0}>
                          Re-QC Round {source.roundNumber} - {source.returnNumber} - {source.editableQty} qty available
                        </option>
                      ))}
                    </select>
                    <span style={styles.helperText}>
                      Each receipt remains linked to its return batch and Re-QC round.
                    </span>
                  </div>
                ) : null}

                {qcMode === 'arkline' && arklinePlannerMode === 'po' && arklineQcTarget === 'garment' && selectedArklinePoItem ? (
                  <div style={styles.field}>
                    <label style={styles.label}>QC Source</label>
                    <select
                      value={selectedArklinePoQcSourceId}
                      onChange={(event) => handleArklinePoQcSourceChange(event.target.value)}
                      style={styles.select}
                      disabled={arklinePoQcSourceLoading}
                    >
                      <option value="">
                        {arklinePoQcSourceLoading
                          ? 'Loading available sources...'
                          : arklinePoQcSources.length
                            ? 'Choose PO receipt queue or pallet'
                            : 'No unallocated receipt or pallet stock'}
                      </option>
                      {arklinePoQcSources.map((source) => (
                        <option key={source.source_key} value={source.source_key}>
                          {source.source_label} · {Number(source.qty || 0).toLocaleString()} pcs available
                        </option>
                      ))}
                    </select>
                    <span style={styles.helperText}>
                      QC allocation reserves this size from the selected receipt or deducts it from the selected pallet.
                    </span>
                  </div>
                ) : null}
              </div>
            )}

            {selectedArklinePoQcSource ? (
              <div style={arklineSummaryGridStyle}>
                <div style={styles.summaryCard}>
                  <span style={styles.summaryLabel}>Source Available</span>
                  <strong style={styles.summaryValue}>{Number(selectedArklinePoQcSource.qty || 0).toLocaleString()}</strong>
                </div>
                <div style={styles.summaryCard}>
                  <span style={styles.summaryLabel}>Source Type</span>
                  <strong style={{ ...styles.summaryValue, fontSize: '14px' }}>
                    {selectedArklinePoQcSource.source_type === 'PO_RECEIPT_QUEUE' ? 'PO Receipt Queue' : 'Pallet'}
                  </strong>
                </div>
              </div>
            ) : null}

            {qcMode === 're_qc' && selectedArklineReworkSource ? (
              <div style={arklineSummaryGridStyle}>
                <div style={styles.summaryCard}>
                  <span style={styles.summaryLabel}>Returned Qty</span>
                  <strong style={styles.summaryValue}>{selectedArklineReworkSource.totalQty}</strong>
                </div>
                <div style={styles.summaryCard}>
                  <span style={styles.summaryLabel}>Allocated</span>
                  <strong style={styles.summaryValue}>
                    {selectedArklineReworkSource.totalQty - selectedArklineReworkSource.pendingQty}
                  </strong>
                </div>
                <div style={styles.summaryCard}>
                  <span style={styles.summaryLabel}>Remaining</span>
                  <strong style={styles.summaryValue}>{selectedArklineReworkSource.pendingQty}</strong>
                </div>
              </div>
            ) : null}

            {modelRows.length ? (
              <>
                {modelRows.map((row) => (
                  <div key={row.id} style={styles.modelRow}>
                    <div style={arklineRowTopGridStyle}>
                      <div style={styles.modelMeta}>
                        <div style={styles.modelName}>{row.model_name || 'Choose product'}</div>
                        <p style={styles.infoText}>{row.model_color || 'ARKLINE PRODUCT'}</p>
                      </div>

                    </div>

                    {canAdjustAllocations ? (
                    <div style={{ ...styles.field, ...styles.allocationWrap }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <label style={styles.label}>Allocation</label>
                        <button
                          type="button"
                          onClick={() => toggleAllocationRow(row.id)}
                          style={styles.secondaryButton}
                        >
                          {isAllocationRowOpen(row) ? 'Hide Allocation' : 'Allocate'}
                        </button>
                      </div>
                      {isAllocationRowOpen(row) ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {getVisibleStartedAllocations(row).length ? (
                          <>
                            <span style={{ ...styles.helperText, fontWeight: '700', color: '#6b7280' }}>Started Batch</span>
                            <div style={{ ...allocationGridStyle, gap: '8px' }}>
                              <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Inspector</span>
                              <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Qty</span>
                              <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Status</span>
                            </div>
                            {getVisibleStartedAllocations(row).map((split) => (
                              <div key={split.id} style={allocationGridStyle}>
                                <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>
                                  {qcMembers.find((member) => member.email === split.member_email)?.display_name || split.member_email || '-'}
                                </div>
                                <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>{split.qty || 0}</div>
                                <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>{split.existing_status || '-'}</div>
                              </div>
                            ))}
                          </>
                        ) : null}

                        <span style={{ ...styles.helperText, fontWeight: '700', color: '#6b7280' }}>New / Queued Batch</span>
                        {getVisibleAllocations(row).length ? (
                          <div style={{ ...allocationGridStyle, gap: '8px' }}>
                            <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Inspector</span>
                            <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Qty</span>
                            <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Action</span>
                          </div>
                        ) : null}
                        {getVisibleAllocations(row).map((split) => (
                          <div key={split.id} style={allocationGridStyle}>
                            <select
                              value={split.member_email || ''}
                              onChange={(event) => updateAllocationSplit(row.id, split.id, { member_email: event.target.value })}
                              style={{
                                ...styles.select,
                                ...styles.compactAllocationSelect,
                                ...(!canEditAllocationMember(split) ? styles.selectDisabled : {}),
                              }}
                              disabled={!canEditAllocationMember(split)}
                            >
                              <option value="">Choose inspector</option>
                              {qcMembers.map((member) => (
                                <option key={member.id} value={member.email}>
                                  {member.display_name || member.email}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              min="0"
                              value={split.qty || ''}
                              onFocus={(event) => {
                                event.target.select()
                              }}
                              onChange={(event) => updateAllocationSplit(row.id, split.id, { qty: event.target.value })}
                              onBlur={(event) => {
                                const otherTotal = (row.allocations || [])
                                  .filter((item) => item.id !== split.id)
                                  .reduce((sum, item) => sum + Number(item.qty || 0), 0)
                                const startedTotal = getStartedAllocationTotal(row)
                                const minAllowed = Number(split.locked_qty || 0)
                                const rowQcIn = Number(row.qty_qc || 0)
                                const maxAllowed = rowQcIn > 0 ? Math.max(minAllowed, rowQcIn - startedTotal - otherTotal) : null
                                const rawValue = event.target.value

                                if (rawValue === '') {
                                  updateAllocationSplit(row.id, split.id, {
                                    qty: minAllowed > 0 ? String(minAllowed) : '',
                                  })
                                  return
                                }

                                const nextValue = Number(rawValue || 0)
                                updateAllocationSplit(row.id, split.id, {
                                  qty: String(Math.max(minAllowed, maxAllowed === null ? nextValue : Math.min(nextValue, maxAllowed))),
                                })
                              }}
                              style={{
                                ...styles.input,
                                ...styles.compactAllocationInput,
                                ...(!canEditAllocationQty(split) ? styles.inputDisabled : {}),
                              }}
                              disabled={!canEditAllocationQty(split)}
                              placeholder="Qty"
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: isMobileLayout ? 'flex-start' : 'flex-end' }}>
                              <button
                                type="button"
                                onClick={() => addAllocationSplit(row.id)}
                                style={{ ...styles.iconButton, ...(!canAdjustAllocations ? styles.iconButtonDisabled : {}) }}
                                disabled={!canAdjustAllocations}
                                title="Add allocation row"
                                aria-label="Add allocation row"
                              >
                                +
                              </button>
                              <button
                                type="button"
                                onClick={() => removeAllocationSplit(row.id, split.id)}
                                style={{
                                  ...styles.iconButton,
                                  ...(!canRemoveAllocationSplit(split) ? styles.iconButtonDisabled : {}),
                                }}
                                disabled={!canRemoveAllocationSplit(split)}
                                title="Remove allocation row"
                                aria-label="Remove allocation row"
                              >
                                X
                              </button>
                            </div>
                          </div>
                        ))}

                        <span style={styles.helperText}>
                          {`Allocated: ${getAllocationTotalForRow(row)}${Number(row.qty_qc || 0) > 0 ? ` / ${Number(row.qty_qc || 0)}` : ''}`}
                        </span>
                      </div>
                      ) : null}
                    </div>
                    ) : null}
                  </div>
                ))}

              </>
            ) : (
              <p style={styles.emptyText}>
                {arklinePlannerMode === 'product'
                  ? 'Choose Arkline product first to start QC planning.'
                  : 'Choose PO and product in that PO first to start QC planning.'}
              </p>
            )}
              </>
            )}
            {qcMode === 're_qc' ? (
              <div style={{ display: reQcSource === 'arkline-loan' ? 'block' : 'none' }}>
                {reQcSource === 'arkline-loan' && <ArklineLoanReqcAllocation supabase={supabase} loanId={selectedLoanId} saveRef={loanPlanSaveRef} onAllocated={() => setLoanRevision((n) => n + 1)} />}
                {selectedLoanQueueIds.length > 0 ? <RegularReQcWorkflow key={loanRevision} view="queue" source="arkline-loan" queueIds={selectedLoanQueueIds} /> : null}
              </div>
            ) : null}
          </>
        ) : (
        <>
        <div style={plannerGridStyle}>
          <div style={styles.field}>
            <label style={styles.label}>GRN Number</label>
            <div style={styles.comboBox}>
              <input
                value={grnSearch}
                onChange={(event) => {
                  handleGrnChange(event.target.value)
                  setShowGrnOptions(true)
                }}
                onFocus={() => setShowGrnOptions(true)}
                onBlur={() => setShowGrnOptions(false)}
                onClick={handleGrnInputClick}
                style={{ ...styles.input, ...(isSelectedInboundCompleted ? styles.inputDone : {}) }}
                placeholder="Type or choose GRN Number"
              />
              {showGrnOptions && visibleGrnOptions.length ? (
                <div style={styles.comboList}>
                  {visibleGrnOptions.map((item) => {
                    const isActive = Number(item.id) === Number(selectedInboundId)

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseDown={(event) => {
                          event.preventDefault()
                          handleGrnOptionSelect(item)
                        }}
                        style={{
                          ...styles.comboOption,
                          ...(isActive ? styles.grnOptionActive : {}),
                      }}
                    >
                      <strong>{item.grn_number}</strong>
                    </button>
                    )
                  })}
                </div>
              ) : showGrnOptions && !pendingInbounds.length ? (
                <div style={styles.comboList}>
                  <span style={{ ...styles.comboOption, color: '#64748b' }}>All GRNs are completed.</span>
                </div>
              ) : null}
            </div>
          </div>

          <div style={styles.field}>
            <label style={styles.label}>Koli / Sample</label>
              <select
                value={selectedSourceKey}
                onChange={(event) => handleSourceChange(event.target.value)}
                style={{ ...styles.select, ...(!selectedInboundId ? styles.selectDisabled : {}) }}
                disabled={!selectedInboundId}
              >
                <option value="">
                  {sourceLoading ? 'Loading Koli / Sample...' : selectedInboundId ? 'Choose Koli / Sample' : 'Choose GRN first'}
                </option>
                {sourceOptions.map((row) => (
                  <option
                    key={row.key}
                    value={row.key}
                    style={
                      getSourceStatus(row, qcItems) === 'completed'
                        ? { color: '#166534', backgroundColor: '#f0fdf4', fontWeight: '700' }
                        : undefined
                    }
                  >
                    {getSourceStatus(row, qcItems) === 'completed' ? `DONE - ${row.label}` : row.label}
                  </option>
                ))}
              </select>
          </div>

        </div>

        {regularGrnUnallocatedSummary ? (
          <div style={styles.sourceVarianceBanner}>
            <div style={styles.sourceVarianceStats}>
              <div style={styles.sourceMetric}>
                <span style={styles.sourceMetricLabel}>Koli / Sample Left</span>
                <strong style={styles.sourceMetricValue}>{formatQty(regularGrnUnallocatedSummary.sourceCount)}</strong>
              </div>
              <div style={styles.sourceMetric}>
                <span style={styles.sourceMetricLabel}>Qty Not Allocated</span>
                <strong style={styles.sourceMetricValue}>{formatQty(regularGrnUnallocatedSummary.qty)}</strong>
              </div>
            </div>
          </div>
        ) : null}

        {selectedInboundId && sourceLoading ? (
          <p style={styles.helperText}>Loading Koli / Sample...</p>
        ) : null}

        {selectedInboundId && sourceOptions.length ? (
            <div style={styles.sourceListWrap}>
              <div
                ref={sourceListRef}
                style={styles.sourceList}
                onScroll={(event) => {
                  const element = event.currentTarget
                  const maxScrollLeft = Math.max(0, element.scrollWidth - element.clientWidth)
                  const nextState = {
                    hasOverflow: maxScrollLeft > 1,
                    canScrollLeft: element.scrollLeft > 1,
                    canScrollRight: element.scrollLeft < maxScrollLeft - 1,
                  }
                  setSourceScrollState((current) =>
                    current.hasOverflow === nextState.hasOverflow &&
                    current.canScrollLeft === nextState.canScrollLeft &&
                    current.canScrollRight === nextState.canScrollRight
                      ? current
                      : nextState
                  )
                }}
              >
                {sourceOptions.map((row) => {
                  const rowStatus = getSourceStatus(row, qcItems)
                  const isActive = row.key === selectedSourceKey

                  return (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => handleSourceChange(row.key)}
                      style={{
                        ...styles.sourceChip,
                        ...(!selectedInboundId ? styles.sourceChipDisabled : {}),
                        ...(rowStatus === 'completed' ? styles.sourceChipDone : {}),
                        ...(isActive ? (rowStatus === 'completed' ? styles.sourceChipDoneActive : styles.sourceChipActive) : {}),
                      }}
                      disabled={!selectedInboundId}
                    >
                      {row.label}
                    </button>
                  )
                })}
              </div>
              {sourceScrollState.hasOverflow && sourceScrollState.canScrollLeft ? (
                <span style={{ ...styles.sourceListArrow, ...styles.sourceListArrowLeft }}>‹</span>
              ) : null}
              {sourceScrollState.hasOverflow && sourceScrollState.canScrollRight ? (
                <span style={{ ...styles.sourceListArrow, ...styles.sourceListArrowRight }}>›</span>
              ) : null}
            </div>
        ) : null}

        {selectedSource ? (
          <>
            {selectedSourceQuantitySummary ? (
              <div style={styles.sourceVarianceBanner}>
                <div style={styles.sourceVarianceStats}>
                  <div style={styles.sourceMetric}>
                    <span style={styles.sourceMetricLabel}>Expected</span>
                    <strong style={styles.sourceMetricValue}>{formatQty(selectedSourceQuantitySummary.expectedQty)}</strong>
                  </div>
                  <div style={styles.sourceMetric}>
                    <span style={styles.sourceMetricLabel}>QC In</span>
                    <strong style={styles.sourceMetricValue}>{formatQty(selectedSourceQuantitySummary.qcInQty)}</strong>
                  </div>
                  <div style={styles.sourceMetric}>
                    <span style={styles.sourceMetricLabel}>Difference</span>
                    <strong style={styles.sourceMetricValue}>
                      {Number(selectedSourceQuantitySummary.varianceQty || 0) > 0 ? '+' : ''}
                      {formatQty(selectedSourceQuantitySummary.varianceQty)}
                    </strong>
                  </div>
                  <span
                    style={{
                      ...styles.sourceStatusPill,
                      ...(Number(selectedSourceQuantitySummary.varianceQty || 0) > 0
                        ? styles.sourceStatusPillWarning
                        : Number(selectedSourceQuantitySummary.varianceQty || 0) < 0
                          ? selectedSourceQuantitySummary.shortageClosed
                            ? styles.sourceStatusPillGood
                            : styles.sourceStatusPillDanger
                          : styles.sourceStatusPillGood),
                    }}
                  >
                    {Number(selectedSourceQuantitySummary.varianceQty || 0) > 0
                      ? 'Surplus'
                      : Number(selectedSourceQuantitySummary.varianceQty || 0) < 0
                        ? selectedSourceQuantitySummary.shortageClosed
                          ? 'Shortage Closed'
                          : 'Shortage Open'
                        : 'Balanced'}
                  </span>
                </div>

                {selectedSourceCoverage?.hasShortage && !selectedSourceCoverage.shortageClosed ? (
                  <button
                    type="button"
                    onClick={handleCloseSelectedSourceShortage}
                    style={{
                      ...styles.closeShortageButton,
                      ...(saving || !currentPlanRows.length ? styles.buttonDisabled : {}),
                    }}
                    disabled={saving || !currentPlanRows.length}
                  >
                    Close Shortage
                  </button>
                ) : null}
              </div>
            ) : null}

            {isSelectedSourceCompleted ? (
              <div style={styles.sourceStatusBanner}>
                <span>KOLI SUDAH SELESAI DIQC</span>
                <button
                  type="button"
                  onClick={() => setSourceDetailsExpanded((prev) => !prev)}
                  style={styles.secondaryButton}
                >
                  {sourceDetailsExpanded ? 'Collapse Detail' : 'Expand Detail'}
                </button>
              </div>
            ) : null}

            {!isSelectedSourceCompleted ? (
              <div style={styles.modelRow}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ ...styles.field, flex: '1 1 220px' }}>
                    <label style={styles.label}>Shortcut Allocation</label>
                    <select
                      value={bulkAllocationInspector}
                      onChange={(event) => setBulkAllocationInspector(event.target.value)}
                      style={{ ...styles.select, ...(!canEditSavedPlan || !canAdjustAllocations ? styles.selectDisabled : {}) }}
                      disabled={!canEditSavedPlan || !canAdjustAllocations}
                    >
                      <option value="">Choose inspector</option>
                      {qcMembers.map((member) => (
                        <option key={member.id} value={member.email}>
                          {member.display_name || member.email}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={applyBulkAllocationToSelectedSource}
                    style={{ ...styles.secondaryButton, ...(!canEditSavedPlan || !canAdjustAllocations ? styles.buttonDisabled : {}) }}
                    disabled={!canEditSavedPlan || !canAdjustAllocations}
                    title="Set every QC In to Inbound Qty and allocate it to this inspector"
                  >
                    Allocate All
                  </button>
                </div>
                <span style={styles.helperText}>Sets QC In equal to Inbound Qty for this Koli/Sample and assigns all rows to one inspector.</span>
              </div>
            ) : null}

            {sourceDetailsExpanded ? modelRows.map((row, rowIndex) => {
              const canRemoveThisRow =
                rowIndex > 0 &&
                canEditSavedPlan &&
                !(row.allocations || []).some((split) => Number(split.locked_qty || 0) > 0)
              const canEditQcIn = !isSelectedSourceCompleted &&
                !(row.allocations || []).some((split) => Boolean(split.task_id)) &&
                !(row.startedAllocations || []).some((split) => Boolean(split.task_id))

              return (
              <div key={row.id} style={styles.modelRow}>
                <div style={styles.modelRowActions}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModelRowId(row.id)
                      setModelSearch('')
                      setShowChooseModelModal(true)
                    }}
                    style={{ ...styles.iconButton, ...(!canEditSavedPlan ? styles.iconButtonDisabled : {}) }}
                    disabled={!canEditSavedPlan}
                    title="Replace model"
                    aria-label="Replace model"
                  >
                    ↔
                  </button>
                  {rowIndex > 0 ? (
                    <button
                      type="button"
                      onClick={() => removeModelRow(row.id)}
                      style={{
                        ...styles.iconButton,
                        ...(!canRemoveThisRow ? styles.iconButtonDisabled : {}),
                      }}
                      disabled={!canRemoveThisRow}
                      title="Remove row"
                      aria-label="Remove row"
                    >
                      x
                    </button>
                  ) : null}
                </div>
                <div style={rowTopGridStyle}>
                {row.photo_url ? (
                  <button
                    type="button"
                    onClick={() => setPreviewPhoto({ src: row.photo_url, alt: row.model_name || 'QC model' })}
                    style={styles.thumbButton}
                    title="Preview photo"
                    aria-label="Preview photo"
                  >
                    <Image
                      src={row.photo_url}
                      alt={row.model_name || 'QC model'}
                      width={84}
                      height={84}
                      unoptimized
                      style={styles.thumb}
                    />
                  </button>
                ) : (
                  <div style={styles.thumbEmpty}>NO PHOTO</div>
                )}

                <div style={{ ...styles.modelMeta, ...(isMobileLayout ? { gridColumn: '2 / -1' } : {}) }}>
                  <div style={styles.modelName}>{getRegularProductIdentityLabel(row)}</div>
                  <div style={styles.modelVariantLine}>{getRegularModelName(row)}</div>
                  <span style={styles.variantBadge}>{getRegularVariantName(row)}</span>
                  {row.model_replaced ? (
                    <p style={styles.infoText}>This one is replacement goods.</p>
                  ) : null}
                </div>

                <div style={{ ...styles.qtyPair, ...(isMobileLayout ? { gridColumn: '1 / -1' } : {}) }}>
                  <div style={styles.field}>
                    <label style={styles.label}>Inbound Qty</label>
                    <div style={styles.readonlyBox}>{row.qty_in || 0}</div>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>QC In</label>
                    <input
                      type="number"
                      min="0"
                      value={row.qty_qc}
                      onChange={(event) =>
                        updateModelRow(row.id, {
                          qty_qc: event.target.value,
                        })
                      }
                      style={{ ...styles.input, ...(!canEditQcIn ? styles.inputDisabled : {}) }}
                      disabled={!canEditQcIn}
                    />
                    {Number(row.qty_qc || 0) !== Number(row.qty_in || 0) ? (
                      <p
                        style={{
                          ...styles.infoText,
                          color: Number(row.qty_qc || 0) > Number(row.qty_in || 0) ? '#b45309' : '#dc2626',
                          fontWeight: '700',
                        }}
                      >
                        {Number(row.qty_qc || 0) > Number(row.qty_in || 0)
                          ? `Surplus ${Number(row.qty_qc || 0) - Number(row.qty_in || 0)} pcs from inbound qty.`
                          : `Shortage ${Number(row.qty_in || 0) - Number(row.qty_qc || 0)} pcs from inbound qty.`}
                      </p>
                    ) : null}
                  </div>
                </div>

                </div>

                {canAdjustAllocations ? (
                <div style={{ ...styles.field, ...styles.allocationWrap }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <label style={styles.label}>Allocation</label>
                    {!isRowFullyGraded(row) ? (
                    <button
                      type="button"
                      onClick={() => toggleAllocationRow(row.id)}
                      style={styles.secondaryButton}
                    >
                      {isAllocationRowOpen(row) ? 'Hide Allocation' : 'Allocate'}
                    </button>
                    ) : null}
                  </div>
                  {isRowFullyGraded(row) ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div style={allocationGridStyle}>
                        <span style={styles.helperText}>Inspector</span>
                        <span style={styles.helperText}>Qty</span>
                        <span style={styles.helperText}>Status</span>
                      </div>
                      {[...(row.allocations || []), ...(row.startedAllocations || [])].map((split) => (
                        <div key={split.id} style={allocationGridStyle}>
                          <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>
                            {qcMembers.find((member) => member.email === split.member_email)?.display_name || split.member_email || '-'}
                          </div>
                          <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>{split.qty || 0}</div>
                          <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>Done</div>
                        </div>
                      ))}
                      <span style={styles.helperText}>Allocated: {getAllocationTotalForRow(row)} / {Number(row.qty_qc || 0)}</span>
                    </div>
                  ) : isAllocationRowOpen(row) ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {getVisibleStartedAllocations(row).length ? (
                      <>
                        <span style={{ ...styles.helperText, fontWeight: '700', color: '#6b7280' }}>Started Batch</span>
                        <div style={{ ...allocationGridStyle, gap: '8px' }}>
                          <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Inspector</span>
                          <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Qty</span>
                          <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Status</span>
                        </div>
                        {getVisibleStartedAllocations(row).map((split) => (
                          <div key={split.id} style={allocationGridStyle}>
                            <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>
                              {qcMembers.find((member) => member.email === split.member_email)?.display_name || split.member_email || '-'}
                            </div>
                            <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>{split.qty || 0}</div>
                            <div style={{ ...styles.readonlyBox, minHeight: '32px', fontSize: '11px', padding: '0 8px' }}>{split.existing_status || '-'}</div>
                          </div>
                        ))}
                      </>
                    ) : null}

                    <span style={{ ...styles.helperText, fontWeight: '700', color: '#6b7280' }}>New / Queued Batch</span>
                    {getVisibleAllocations(row).length ? (
                      <div style={{ ...allocationGridStyle, gap: '8px' }}>
                        <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Inspector</span>
                        <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Qty</span>
                        <span style={{ ...styles.helperText, fontWeight: '700', color: '#111827' }}>Action</span>
                      </div>
                    ) : null}
                    {getVisibleAllocations(row).map((split) => (
                      <div key={split.id} style={allocationGridStyle}>
                        <select
                          value={split.member_email || ''}
                          onChange={(event) => updateAllocationSplit(row.id, split.id, { member_email: event.target.value })}
                          style={{
                            ...styles.select,
                            ...(!canEditAllocationMember(split) ? styles.selectDisabled : {}),
                          }}
                          disabled={!canEditAllocationMember(split)}
                        >
                          <option value="">Choose inspector</option>
                          {qcMembers
                            .map((member) => (
                              <option key={member.id} value={member.email}>
                                {member.display_name || member.email}
                              </option>
                            ))}
                        </select>
                        <input
                          type="number"
                          min="0"
                          value={split.qty || ''}
                          onFocus={(event) => {
                            event.target.select()
                          }}
                          onChange={(event) =>
                            updateAllocationSplit(row.id, split.id, {
                              qty: event.target.value,
                            })
                          }
                          onBlur={(event) => {
                            const otherTotal = (row.allocations || [])
                              .filter((item) => item.id !== split.id)
                              .reduce((sum, item) => sum + Number(item.qty || 0), 0)
                            const startedTotal = getStartedAllocationTotal(row)
                            const minAllowed = Number(split.locked_qty || 0)
                            const maxAllowed = Math.max(minAllowed, Number(row.qty_qc || 0) - startedTotal - otherTotal)
                            const rawValue = event.target.value

                            if (rawValue === '') {
                              updateAllocationSplit(row.id, split.id, {
                                qty: minAllowed > 0 ? String(minAllowed) : '',
                              })
                              return
                            }

                            const nextValue = Number(rawValue || 0)
                            updateAllocationSplit(row.id, split.id, {
                              qty: String(Math.max(minAllowed, Math.min(nextValue, maxAllowed))),
                            })
                          }}
                          style={{
                            ...styles.input,
                            ...(!canEditAllocationQty(split) ? styles.inputDisabled : {}),
                          }}
                          disabled={!canEditAllocationQty(split)}
                          placeholder="Qty"
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: isMobileLayout ? 'flex-start' : 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => addAllocationSplit(row.id)}
                            style={{ ...styles.iconButton, ...(!canAdjustAllocations ? styles.iconButtonDisabled : {}) }}
                            disabled={!canAdjustAllocations}
                            title="Add allocation row"
                            aria-label="Add allocation row"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            onClick={() => removeAllocationSplit(row.id, split.id)}
                            style={{
                              ...styles.iconButton,
                              ...(!canRemoveAllocationSplit(split) ? styles.iconButtonDisabled : {}),
                            }}
                            disabled={!canRemoveAllocationSplit(split)}
                            title="Remove allocation row"
                            aria-label="Remove allocation row"
                          >
                            X
                          </button>
                        </div>
                      </div>
                    ))}
                    {!getVisibleAllocations(row).length ? (
                      <button
                        type="button"
                        onClick={() => addAllocationSplit(row.id)}
                        style={{ ...styles.secondaryButton, ...(!canAdjustAllocations ? styles.buttonDisabled : {}) }}
                        disabled={!canAdjustAllocations}
                      >
                        +
                      </button>
                    ) : null}
                    <span style={styles.helperText}>
                      Allocated: {getAllocationTotalForRow(row)} / {Number(row.qty_qc || 0)}
                    </span>
                  </div>
                  ) : null}
                </div>
                ) : null}
              </div>
              )
            }) : null}

            {sourceDetailsExpanded && !isSelectedSourceCompleted ? (
              <div style={styles.buttonRow}>
                <button
                  type="button"
                  onClick={addModelRow}
                  style={{ ...styles.secondaryButton, ...(!canEditSavedPlan ? styles.buttonDisabled : {}) }}
                  disabled={!canEditSavedPlan}
                >
                  +
                </button>
              </div>
            ) : null}

            </>
          ) : (
            <p style={styles.emptyText}>Choose GRN and Koli/Sample first to start QC planning.</p>
          )}
        </>
        )}

        <div style={bottomBarStyle}>
          {error ? <p style={styles.errorText}>{error}</p> : null}
          {success ? <p style={styles.successText}>{success}</p> : null}
          {!isSelectedSourceCompleted ? (
            <button
              type="button"
              onClick={reQcSource === 'arkline-loan' && isReQcMode ? () => loanPlanSaveRef.current?.() : handleSavePlan}
              disabled={reQcSource === 'arkline-loan' && isReQcMode ? !selectedLoanId : saving || (qcMode !== 'regular' ? !modelRows.length : !selectedSource)}
              style={{
                ...styles.primaryButton,
                ...(isMobileLayout ? { width: '100%' } : {}),
                ...(reQcSource === 'arkline-loan' && isReQcMode ? (!selectedLoanId ? styles.buttonDisabled : {}) : saving || (qcMode !== 'regular' ? !modelRows.length : !selectedSource) ? styles.buttonDisabled : {}),
              }}
            >
              {saving ? 'Saving...' : 'Save QC Plan'}
            </button>
          ) : null}
        </div>
      </div>

      {showChooseModelModal ? (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <div>
              <h2 style={styles.sectionTitle}>Choose Model</h2>
              <p style={styles.sectionSubtitle}>Select a model listed under the same GRN number.</p>
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Search Model</label>
              <input
                value={modelSearch}
                onChange={(event) => setModelSearch(event.target.value)}
                style={styles.input}
                placeholder="Type model name"
              />
            </div>

            <div style={styles.modalGrid}>
              {modelOptions.length ? modelOptions.map((item) => {
                const label = item.model_color ? `${item.model_name} / ${item.model_color}` : item.model_name

                return (
                  <div
                    key={item.option_id || item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleChooseModel(item)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        handleChooseModel(item)
                      }
                    }}
                    style={styles.modelCardButton}
                  >
                    {item.photo_url ? (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(event) => {
                          event.stopPropagation()
                          setPreviewPhoto({ src: item.photo_url, alt: label })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            event.stopPropagation()
                            setPreviewPhoto({ src: item.photo_url, alt: label })
                          }
                        }}
                        style={{ display: 'block', width: '100%', cursor: 'zoom-in' }}
                      >
                        <Image
                          src={item.photo_url}
                          alt={label}
                          width={150}
                          height={76}
                          unoptimized
                          style={{ ...styles.thumb, width: '100%', height: '76px', borderRadius: '10px' }}
                        />
                      </span>
                    ) : (
                      <div style={{ ...styles.thumbEmpty, width: '100%', height: '76px', borderRadius: '10px' }}>NO PHOTO</div>
                    )}
                    <strong>{getRegularProductIdentityLabel(item)}</strong>
                    <span>{label}</span>
                  </div>
                )
              }) : (
                <p style={styles.emptyText}>No matching model found for this GRN.</p>
              )}
            </div>

            <div style={styles.buttonRow}>
              <button type="button" onClick={handleCloseChooseModelModal} style={styles.secondaryButton}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {previewPhoto ? (
        <div
          style={styles.photoPreviewOverlay}
          onClick={() => setPreviewPhoto(null)}
          role="presentation"
        >
          <div style={styles.photoPreviewWrap} onClick={(event) => event.stopPropagation()} role="presentation">
            <Image
              src={previewPhoto.src}
              alt={previewPhoto.alt || 'Product photo'}
              width={1000}
              height={1000}
              unoptimized
              style={styles.photoPreviewImage}
            />
            <button
              type="button"
              onClick={() => setPreviewPhoto(null)}
              style={styles.photoPreviewClose}
              aria-label="Close preview"
              title="Close preview"
            >
              x
            </button>
          </div>
        </div>
      ) : null}

      {showModelModal ? (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <div>
              <h2 style={styles.sectionTitle}>Add New Model</h2>
              <p style={styles.sectionSubtitle}>Save a missing model from QC.</p>
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Nama Model</label>
              <input
                value={modelDraft.model_name}
                onChange={(event) =>
                  setModelDraft((prev) => ({
                    ...prev,
                    model_name: event.target.value.toUpperCase(),
                  }))
                }
                style={styles.input}
                placeholder="MODEL NAME"
              />
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Variant</label>
              <input
                value={modelDraft.model_color}
                onChange={(event) =>
                  setModelDraft((prev) => ({
                    ...prev,
                    model_color: event.target.value.toUpperCase(),
                  }))
                }
                style={styles.input}
                placeholder="VARIANT"
              />
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Foto Produk</label>
              <input type="file" accept="image/*" capture="environment" onChange={handleModelPhotoChange} style={styles.input} />
            </div>

            {modelModalError ? <p style={styles.errorText}>{modelModalError}</p> : null}

            <div style={styles.buttonRow}>
              <button type="button" onClick={() => setShowModelModal(false)} style={styles.secondaryButton}>
                Cancel
              </button>
              <button type="button" onClick={handleSaveModel} style={styles.primaryButton}>
                Save Model
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
