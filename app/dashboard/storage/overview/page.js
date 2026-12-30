'use client'

import Link from 'next/link'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { RotateCcw, Trash2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/browser'
import { ADMIN_EMAIL, getRoleLockedGroup, getStorageFeatureAccess, resolveRole } from '@/utils/permissions'
import { getRolePermissionCodes } from '@/utils/role-permissions'
import { getProfileByAuthenticatedUser } from '@/utils/user-profiles'
import { useRealtimeRefresh } from '@/utils/supabase/use-realtime-refresh'
import { createStorageMovementGroupResolver } from '@/utils/storage-movement-group.mjs'
import { getStorageQueueLoadScope } from '@/utils/storage-queue-access.mjs'
import ProductDirectoryClient from '../daftar-barang/product-directory-client'
import ShelvingUploadClient from '../shelving-upload-client'
import ArklineRejectionStoragePanel from '@/components/arkline-rejection-storage-panel'
import WarehouseLoansClient, { WarehouseLoanQueueReturns } from '@/components/warehouse-loans-client'
import PackagingSuppliesClient from '@/components/packaging-supplies-client'
import StorageLocationGuide, { StorageLocationHelpButton } from '@/components/storage-location-guide'
import StorageMovementGuide from '@/components/storage-movement-guide'
import StockOpnameClient from '@/components/stock-opname-client'
import storageGuideStyles from '@/components/storage-location-guide.module.css'
import RejectStorageRelease, { getReleasedQtyBySource, loadRejectStorageOutbounds } from '@/components/reject-storage-release'
import StorageReleaseHistory from '@/components/storage-release-history'
import rejectReleaseStyles from '@/components/reject-storage-release.module.css'
import arklineReportStyles from '@/app/dashboard/qc/retur-report/retur-report.module.css'

const supabase = createClient()
const BATCH_SIZE = 1000
const STOCK_PAGE_SIZE = 25
const QUEUE_PAGE_SIZE = 25
const REJECT_PAGE_SIZE = 25
const STORAGE_DATA_CACHE_TTL_MS = 15 * 1000
const STORAGE_STATIC_CACHE_TTL_MS = 5 * 60 * 1000
const STORAGE_GROUP_FILTERS = ['ARKLINE', 'MOB', 'OI']
const TEMPORARY_SALES_GROUP_FILTERS = ['MOB', 'OI']
const ARKLINE_REGISTER_SIZE_OPTIONS = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
const REJECT_GRADES = ['B', 'C']
const REJECT_STORAGE_SELECT_COLUMNS = 'id, koli_number, delivery_return_item_id, product_name, size, category_id, sub_category_id, item_type_id, qty, grade, reject_note, status, posted_at, posted_by, created_by, created_at, updated_by, updated_at'
const TEMPORARY_SALES_SELECT_COLUMNS = 'id, source_warehouse_storage_id, source_pl_packing_item_id, source_variant_code, sku_id, item_name, size, category_id, area_type, group_code, source_location_label, qty_in_area, status, entered_at, due_at, created_by, created_at, updated_at'
const TEMPORARY_SALES_LEGACY_SELECT_COLUMNS = 'id, source_warehouse_storage_id, source_pl_packing_item_id, source_variant_code, sku_id, item_name, size, group_code, source_location_label, qty_in_area, status, entered_at, due_at, created_by, created_at, updated_at'
const STORAGE_BUNDLE_SELECT_COLUMNS = 'id, bundle_code, bundle_name, bundle_unit_qty, storing_type, is_size_dependent, status'
const STORAGE_BUNDLE_COMPONENT_SELECT_COLUMNS = 'id, bundle_id, sku, product_name, size_label, allocated_qty'
const STORAGE_MOVEMENT_SELECT_COLUMNS = 'id, warehouse_storage_id, temporary_sales_item_id, movement_type, qty, from_location_label, to_location_label, item_name, size, sku_id, created_by, created_at, temporary_item:warehouse_temporary_sales_items(group_code)'
const PUTAWAY_QUEUE_SELECT_COLUMNS = 'id, restock_request_id, source_storage_id, source_location_label, source_pl_packing_item_id, sku_id, item_name, size, group_code, qty, target_rack_location_id, status, notes, created_at, created_by, stored_at, stored_by'
const WAREHOUSE_STORAGE_BASE_SELECT_COLUMNS = 'id, rack_location_id, source_pl_packing_item_id, source_arkline_po_item_receipt_id, source_variant_code, sku_id, item_name, size, qty, notes, created_at, updated_at'
const WAREHOUSE_STORAGE_CATEGORY_SELECT_COLUMNS = `${WAREHOUSE_STORAGE_BASE_SELECT_COLUMNS}, category_id`
const WAREHOUSE_STORAGE_SELECT_COLUMNS = `${WAREHOUSE_STORAGE_CATEGORY_SELECT_COLUMNS}, brand_code`
const WAREHOUSE_STORAGE_LEGACY_BASE_SELECT_COLUMNS = 'id, rack_location_id, sku_id, item_name, size, qty, notes, created_at, updated_at'
const warehouseStorageCache = { rows: null, expiresAt: 0 }
const staticStorageCache = new Map()
const naturalSort = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})
const letterSizeRanks = new Map(
  ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL'].map((size, index) => [size, index])
)

function normalizeFilterValue(value) {
  return String(value || '').trim().toUpperCase()
}

function normalizeStorageSku(value) {
  return normalizeFilterValue(value).replace(/[^A-Z0-9]/g, '')
}

function getTemporaryStatusStyle(status) {
  const normalized = normalizeFilterValue(status)
  const base = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '26px',
    padding: '0 10px',
    borderRadius: '999px',
    fontSize: '12px',
    fontWeight: '800',
    lineHeight: 1,
    whiteSpace: 'nowrap',
  }

  if (normalized === 'WAITING') return { ...base, background: '#f8fafc', color: '#475569' }
  if (normalized === 'IN_TEMPORARY_AREA') return { ...base, background: '#eff6ff', color: '#1d4ed8' }
  if (normalized === 'DUE_SOON') return { ...base, background: '#fffbeb', color: '#92400e' }
  if (normalized === 'OVERDUE') return { ...base, background: '#fff1f2', color: '#b91c1c' }
  if (normalized === 'RETURNED') return { ...base, background: '#ecfdf5', color: '#047857' }
  if (normalized === 'COMPLETED') return { ...base, background: '#e2e8f0', color: '#475569' }
  if (normalized === 'NOT_REQUIRED') return { ...base, background: '#f1f5f9', color: '#64748b' }
  return { ...base, background: '#f1f5f9', color: '#475569' }
}

function getTemporaryDisplayStatus(entry, now = Date.now()) {
  const status = normalizeFilterValue(entry.status)
  if (status !== 'IN_TEMPORARY_AREA') return status
  const dueAt = new Date(entry.due_at || 0).getTime()
  if (!dueAt) return status
  if (dueAt < now) return 'OVERDUE'
  if (dueAt <= now + 24 * 60 * 60 * 1000) return 'DUE_SOON'
  return status
}

function getSkuDirectoryIdentity(value, brandRows = [], categoryRows = []) {
  const skuToken = normalizeFilterValue(value).replace(/[^A-Z0-9]/g, '')

  if (skuToken.length < 8) {
    return {
      brandCode: '',
      categoryId: null,
    }
  }

  const brandCodeToken = skuToken.slice(0, 3)
  const categoryCodeToken = skuToken.slice(3, 8)
  const brand = brandRows.find(
    (item) =>
      normalizeFilterValue(item.brand_code) === brandCodeToken &&
      item.is_active !== false &&
      normalizeFilterValue(item.is_active) !== 'FALSE'
  )
  const category = categoryRows.find(
    (item) => isActiveCategory(item) && getCategoryCodeToken(item) === categoryCodeToken
  )

  return {
    brandCode: String(brand?.brand_code || '').trim().toUpperCase(),
    categoryId: category?.id ? Number(category.id) : null,
  }
}

function uppercaseInputValue(value) {
  return String(value || '').toUpperCase()
}

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isSchemaColumnError(error) {
  const message = normalizeFilterValue(error?.message || error?.details || '')
  return (
    message.includes('SCHEMA CACHE') ||
    message.includes('COULD NOT FIND') ||
    message.includes('DOES NOT EXIST') ||
    (message.includes('COLUMN') && message.includes('NOT'))
  )
}

function getRejectStorageSchemaMessage(error) {
  const detail = String(error?.message || error?.details || '').trim()
  return `Reject Storage schema is not fully updated. Please run supabase/warehouse_reject_storage.sql again.${detail ? ` Detail: ${detail}` : ''}`
}

function splitSkuItemName(value) {
  const text = String(value || '').trim()
  const separatorIndex = text.indexOf('|')

  if (separatorIndex === -1) {
    return {
      skuId: '',
      itemName: text,
    }
  }

  const skuId = text.slice(0, separatorIndex).trim().toUpperCase()
  const itemName = text.slice(separatorIndex + 1).trim()

  return {
    skuId,
    itemName: itemName || text,
  }
}

function getStorageItemDisplayName(entry = {}) {
  const itemName = String(entry.item_name || '').trim()
  const skuId = String(entry.sku_id || '').trim().toUpperCase()

  if (!skuId) return itemName || '-'
  if (itemName.toUpperCase().startsWith(`${skuId} |`)) return itemName

  return itemName ? `${skuId} | ${itemName}` : skuId
}

function getCategoryDisplayName(category = {}) {
  return String(
    category.category_name ||
    category.category_code ||
    category.full_name ||
    category.full_code ||
    '-'
  ).trim() || '-'
}

function getCategoryPath(category = {}, categoryById = new Map()) {
  const path = []
  let current = category
  const visited = new Set()

  while (current?.id && !visited.has(Number(current.id))) {
    visited.add(Number(current.id))
    path.unshift(current)
    current = current.parent_id ? categoryById.get(Number(current.parent_id)) : null
  }

  return path
}

function getCategoryLookupCode(value = '') {
  const normalizedValue = normalizeFilterValue(value).replace(/[^A-Z0-9]/g, '')
  const skuCategoryMatch = normalizedValue.match(/(?:01|02|03|04)([A-Z]{3})/)

  return skuCategoryMatch?.[1] || normalizedValue
}

function isActiveCategory(item = {}) {
  return item.is_active !== false && normalizeFilterValue(item.is_active) !== 'FALSE'
}

function getCategoryCodeToken(item = {}) {
  return normalizeFilterValue(item.full_code || item.category_code).replace(/[^A-Z0-9]/g, '')
}

function isRootCategory(item = {}, categoryById = new Map()) {
  const parentId = Number(item.parent_id || 0)
  const level = Number(item.level || 0)
  const codeToken = getCategoryCodeToken(item)

  return !parentId || !categoryById.has(parentId) || level === 1 || codeToken.length <= 2
}

function getStorageCategoryPath(entry = {}, categoryById = new Map()) {
  return getCategoryPath(entry.category || categoryById.get(Number(entry.category_id || 0)), categoryById)
}

function getRejectCategoryLabel(entry = {}, categoryById = new Map()) {
  const subCategory = categoryById.get(Number(entry.sub_category_id || 0))
  const itemType = categoryById.get(Number(entry.item_type_id || 0))

  return [getCategoryDisplayName(itemType), getCategoryDisplayName(subCategory)]
    .filter((value) => value && value !== '-')
    .join(' ')
    .trim() || (entry.delivery_return_item_id ? 'Delivery Return' : '-')
}

function createEmptyRejectForm() {
  return {
    koliMode: 'new',
    koliNumber: '',
    productName: '',
    size: '',
    categoryId: '',
    subCategoryId: '',
    itemTypeId: '',
    qty: '',
    grade: 'B',
    rejectNote: '',
  }
}

function normalizeRejectStatus(value) {
  return normalizeFilterValue(value) || 'DRAFT'
}

function getRejectKoliSequence(value) {
  const match = String(value || '').trim().toUpperCase().match(/^R(?:JK)?-(\d+)$/)
  return match ? Number(match[1]) : 0
}

function formatRejectKoliNumber(sequence) {
  return `R-${String(Math.max(1, Number(sequence || 1))).padStart(3, '0')}`
}

function sortStorageEntries(rows = []) {
  return [...rows].sort((left, right) => new Date(right.created_at || 0) - new Date(left.created_at || 0))
}

function getStorageDisplayGroupKey(entry = {}) {
  return [
    String(entry.rack_location_id || ''),
    normalizeStorageSku(entry.sku_id || entry.source_variant_code || ''),
    normalizeStorageSku(entry.source_variant_code || ''),
    normalizeFilterValue(entry.item_name),
    normalizeSizeValue(entry.size),
    String(entry.category_id || ''),
    normalizeFilterValue(entry.brand_code),
  ].join('|')
}

function aggregateStorageDisplayRows(rows = []) {
  const groups = new Map()

  rows.forEach((entry) => {
    const key = getStorageDisplayGroupKey(entry)
    const existing = groups.get(key)

    if (existing) {
      existing.sourceEntries.push(entry)
      existing.sourceRowIds.push(String(entry.id))
      existing.qty += Number(entry.qty || 0)
      return
    }

    groups.set(key, {
      ...entry,
      id: `storage-group:${key}`,
      aggregateKey: key,
      sourceEntries: [entry],
      sourceRowIds: [String(entry.id)],
      sourceRowCount: 1,
      qty: Number(entry.qty || 0),
    })
  })

  return Array.from(groups.values()).map((entry) => ({
    ...entry,
    sourceRowCount: entry.sourceEntries.length,
  }))
}

function buildStockQuantityMatrix(rows = [], sort = { key: 'name', direction: 'asc' }) {
  const groups = new Map()

  rows.forEach((entry) => {
    const sku = String(entry.sku_id || entry.source_variant_code || '').trim()
    const name = String(entry.item_name || '').trim() || '-'
    const size = normalizeSizeValue(entry.size) || '-'
    const groupCode = getLocationStorageGroup(entry.location)
    const key = [groupCode, normalizeStorageSku(sku), normalizeFilterValue(name)].join('|')
    const group = groups.get(key) || { key, sku, name, groupCode, sizes: new Map(), totalQty: 0 }
    const qty = Number(entry.qty || 0)
    group.sizes.set(size, (group.sizes.get(size) || 0) + qty)
    group.totalQty += qty
    groups.set(key, group)
  })

  const direction = sort.direction === 'desc' ? -1 : 1
  const matrixRows = Array.from(groups.values()).sort((left, right) => {
    const primary = sort.key === 'total'
      ? left.totalQty - right.totalQty
      : naturalSort.compare(left.name, right.name)
    return direction * primary || naturalSort.compare(left.name, right.name) || naturalSort.compare(left.sku, right.sku)
  })
  return matrixRows
}

function getStorageSourceEntries(entry = {}) {
  return Array.isArray(entry.sourceEntries) && entry.sourceEntries.length > 0
    ? entry.sourceEntries
    : [entry]
}

function allocateStorageQty(entries = [], requestedQty = 0) {
  let remainingQty = Math.max(0, Number(requestedQty || 0))

  return entries
    .filter((entry) => Number(entry.qty || 0) > 0)
    .map((entry) => {
      const allocatedQty = Math.min(Number(entry.qty || 0), remainingQty)
      remainingQty -= allocatedQty
      return { entry, qty: allocatedQty }
    })
    .filter(({ qty }) => qty > 0)
}

function distributeStorageEditQty(entries = [], requestedQty = 0) {
  const allocations = allocateStorageQty(entries, requestedQty)
  const allocatedQty = allocations.reduce((total, allocation) => total + allocation.qty, 0)
  const remainingQty = Math.max(0, Number(requestedQty || 0) - allocatedQty)

  if (remainingQty > 0 && entries.length > 0) {
    const firstEntryId = String(entries[0].id)
    const existingAllocation = allocations.find((allocation) => String(allocation.entry.id) === firstEntryId)

    if (existingAllocation) {
      existingAllocation.qty += remainingQty
    } else {
      allocations.unshift({ entry: entries[0], qty: remainingQty })
    }
  }

  return allocations
}

function setWarehouseStorageCache(rows = []) {
  warehouseStorageCache.rows = sortStorageEntries(rows)
  warehouseStorageCache.expiresAt = Date.now() + STORAGE_DATA_CACHE_TTL_MS
  return warehouseStorageCache.rows
}

function mergeWarehouseStorageRows(currentRows = [], nextRows = []) {
  const rowsById = new Map(currentRows.map((row) => [String(row.id), row]))

  nextRows.forEach((row) => {
    if (!row?.id) return
    rowsById.set(String(row.id), row)
  })

  return setWarehouseStorageCache(Array.from(rowsById.values()))
}

async function readStaticStorageCache(key, loader) {
  const cached = staticStorageCache.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const value = await loader()
  staticStorageCache.set(key, {
    value,
    expiresAt: Date.now() + STORAGE_STATIC_CACHE_TTL_MS,
  })
  return value
}

function normalizeSizeValue(value) {
  return normalizeFilterValue(value).replace(/\s+/g, '')
}

function getSizeSortRank(value) {
  const normalizedSize = normalizeSizeValue(value)
  const numericSize = Number(normalizedSize)

  if (normalizedSize && Number.isFinite(numericSize) && String(numericSize) === normalizedSize) {
    return { group: 0, value: numericSize, label: normalizedSize }
  }

  if (letterSizeRanks.has(normalizedSize)) {
    return { group: 1, value: letterSizeRanks.get(normalizedSize), label: normalizedSize }
  }

  const repeatedXlMatch = normalizedSize.match(/^X{2,}L$/)

  if (repeatedXlMatch) {
    return { group: 1, value: 4 + normalizedSize.length - 2, label: normalizedSize }
  }

  const numberedXlMatch = normalizedSize.match(/^(\d+)XL$/)

  if (numberedXlMatch) {
    return { group: 1, value: 4 + Number(numberedXlMatch[1] || 0), label: normalizedSize }
  }

  return { group: 2, value: Number.MAX_SAFE_INTEGER, label: normalizedSize }
}

function compareSizeValues(left, right) {
  const leftRank = getSizeSortRank(left)
  const rightRank = getSizeSortRank(right)

  if (leftRank.group !== rightRank.group) {
    return leftRank.group - rightRank.group
  }

  if (leftRank.value !== rightRank.value) {
    return leftRank.value - rightRank.value
  }

  return naturalSort.compare(leftRank.label, rightRank.label)
}

function storageEntryMatchesProductSearch(entry = {}, normalizedProductSearch = '') {
  if (!normalizedProductSearch) {
    return true
  }

  const location = entry.location || {}

  return [
    entry.item_name,
    entry.sku_id,
    location.location_type,
    location.location_id,
    location.location_code,
    location.sub_location,
    location.location_name,
    location.group_code,
  ]
    .map((value) => normalizeFilterValue(value))
    .some((value) => value.includes(normalizedProductSearch))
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

function getQueueItemName(row = {}) {
  const modelParts = [row.model_name, row.variant_name].map((part) => String(part || '').trim()).filter(Boolean)
  return String(row.pl_name || '').trim() || modelParts.join(' ') || 'Unknown item'
}

function getQueueKoliLabel(row = {}) {
  if (row.package_type === 'ARKLINE_REJECT') {
    return `Reject Koli ${row.koli_sequence || '-'} / ${row.size_label || '-'}`
  }
  if (row.package_type === 'ARKLINE_PO_RECEIPT') {
    return `Arkline PO ${row.po_id || '-'} / ${row.size_label || '-'}`
  }
  if (row.package_type === 'ARKLINE_REWORK_RECEIPT') {
    return `Arkline Return ${row.return_number || row.po_id || '-'} / ${row.size_label || '-'}`
  }
  if (row.package_type === 'ARKLINE_RE_QC') {
    return `Arkline Re-QC A / ${row.return_number || row.po_id || 'Return'} / ${row.size_label || row.items?.[0]?.size_label || '-'}`
  }
  if (row.package_type === 'ARKLINE_QC') {
    return `Arkline QC A / ${row.po_id || '-'} / ${row.size_label || row.items?.[0]?.size_label || '-'}`
  }
  if (row.package_type === 'RE_QC') {
    return 'Re-QC Grade A'
  }
  if (row.package_type === 'PHOTO') {
    return 'Photo'
  }

  return `Koli ${row.koli_sequence || '-'}`
}

function getQueueGroupKey(row = {}) {
  return (
    String(row.packing_group_key || '').trim() ||
    [
      row.inbound_id,
      row.storing_type,
      row.package_type,
      row.brand_code,
      row.koli_sequence || 'photo',
    ]
      .map((part) => String(part || '').trim())
      .join('::')
  )
}

function getSkuList(rows = []) {
  return Array.from(
    new Set(rows.map((row) => getQueueItemSku(row)).filter(Boolean))
  )
}

function getQueueItemSku(row = {}) {
  return String(
    row.resolved_sku ||
    row.source_variant_code ||
    row.breakdown_source_variant_code ||
    row.variant_code ||
    row.variant_label ||
    ''
  ).trim()
}

function getQueueGroupItemsLabel(rows = []) {
  const names = Array.from(new Set(rows.map((row) => getQueueItemName(row)).filter(Boolean)))

  if (names.length <= 2) {
    return names.join(', ') || 'Unknown item'
  }

  return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`
}

function getQueueGroupSizeLabel(rows = []) {
  return Array.from(new Set(rows.map((row) => String(row.size_label || '').trim()).filter(Boolean))).join(', ') || '-'
}

function getLocationStorageGroup(location = {}) {
  return normalizeFilterValue(location.group_code || '')
}

function isArklineShelvingLocation(location = {}) {
  return normalizeFilterValue(location.location_type) === 'SHELVING' &&
    location.is_picking_shelf !== false &&
    normalizeFilterValue(location.group_code) === 'ARKLINE'
}

function formatStoredQueueItemName(value = '', grnNumber = '') {
  const itemName = String(value || '').trim().toUpperCase()
  const normalizedGrn = String(grnNumber || '').trim().toUpperCase()

  if (!itemName) {
    return normalizedGrn ? `${normalizedGrn} UNKNOWN ITEM` : 'UNKNOWN ITEM'
  }

  if (!normalizedGrn || itemName.startsWith(`${normalizedGrn} `)) {
    return itemName
  }

  return `${normalizedGrn} ${itemName}`
}

function normalizeArklineProduct(row) {
  const sku = String(row?.sku_induk || '').trim().toUpperCase()
  const productName = String(row?.nama_produk || '').trim().toUpperCase()

  return {
    sku,
    productName,
    label: sku && productName ? `${sku} | ${productName}` : sku || productName,
    isActive: row?.is_active !== false,
  }
}

async function fetchActiveArklineProducts() {
  return readStaticStorageCache('arkline-products', async () => {
    const { data, error } = await supabase
      .from('arkline_dir_products')
      .select('sku_induk, nama_produk, is_active')
      .eq('is_active', true)
      .order('nama_produk', { ascending: true })

    if (error) {
      throw error
    }

    return (data || [])
      .map(normalizeArklineProduct)
      .filter((item) => item.isActive && item.sku && item.productName)
  })
}

async function fetchAllRackLocations() {
  return readStaticStorageCache('rack-locations', async () => {
    const allRows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('dir_rack_locations')
        .select('id, location_type, location_id, location_code, sub_location, location_name, group_code, is_picking_shelf')
        .order('location_type', { ascending: true })
        .order('location_id', { ascending: true })
        .order('location_code', { ascending: true })
        .order('sub_location', { ascending: true })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      allRows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return allRows
  })
}

async function fetchAllWarehouseStorage({ force = false } = {}) {
  if (!force && warehouseStorageCache.rows && warehouseStorageCache.expiresAt > Date.now()) {
    return warehouseStorageCache.rows
  }

  async function loadRows(selectColumns) {
    const rows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('warehouse_storage')
        .select(selectColumns)
        .order('created_at', { ascending: false })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      rows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return rows
  }

  try {
    return setWarehouseStorageCache(await loadRows(WAREHOUSE_STORAGE_SELECT_COLUMNS))
  } catch (error) {
    if (!isSchemaColumnError(error)) {
      throw error
    }

    try {
      return setWarehouseStorageCache(await loadRows(WAREHOUSE_STORAGE_CATEGORY_SELECT_COLUMNS))
    } catch (categoryError) {
      if (!isSchemaColumnError(categoryError)) {
        throw categoryError
      }

      try {
        return setWarehouseStorageCache(await loadRows(WAREHOUSE_STORAGE_BASE_SELECT_COLUMNS))
      } catch (baseError) {
        if (!isSchemaColumnError(baseError)) {
          throw baseError
        }

        return setWarehouseStorageCache(await loadRows(WAREHOUSE_STORAGE_LEGACY_BASE_SELECT_COLUMNS))
      }
    }
  }
}

async function fetchArklineCurrentStock() {
  const rackResult = await supabase
    .from('dir_rack_locations')
    .select('id, location_type, location_id, location_code, sub_location, location_name, group_code, is_picking_shelf')
    .eq('group_code', 'ARKLINE')
  if (rackResult.error) throw rackResult.error

  async function loadRows(selectColumns) {
    const rows = []
    for (let from = 0; ; from += BATCH_SIZE) {
      const { data, error } = await supabase
        .from('warehouse_storage')
        .select(`${selectColumns}, rack:dir_rack_locations!inner(group_code)`)
        .eq('rack.group_code', 'ARKLINE')
        .order('created_at', { ascending: false })
        .range(from, from + BATCH_SIZE - 1)
      if (error) throw error
      rows.push(...(data || []))
      if (!data || data.length < BATCH_SIZE) break
    }
    return sortStorageEntries(rows)
  }

  let storageRows
  try {
    storageRows = await loadRows(WAREHOUSE_STORAGE_SELECT_COLUMNS)
  } catch (error) {
    if (!isSchemaColumnError(error)) throw error
    try {
      storageRows = await loadRows(WAREHOUSE_STORAGE_CATEGORY_SELECT_COLUMNS)
    } catch (categoryError) {
      if (!isSchemaColumnError(categoryError)) throw categoryError
      storageRows = await loadRows(WAREHOUSE_STORAGE_BASE_SELECT_COLUMNS)
    }
  }

  return { rackRows: rackResult.data || [], storageRows }
}

async function fetchAllRejectStorageRows() {
  const rows = []
  let from = 0

  while (true) {
    const to = from + BATCH_SIZE - 1
    const { data, error } = await supabase
      .from('warehouse_reject_storage')
      .select(REJECT_STORAGE_SELECT_COLUMNS)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) {
      if (isSchemaColumnError(error)) {
        return []
      }

      throw error
    }

    if (!data || data.length === 0) {
      break
    }

    rows.push(...data)

    if (data.length < BATCH_SIZE) {
      break
    }

    from += BATCH_SIZE
  }

  return rows
}

async function fetchTemporarySalesItems() {
  const { data, error } = await supabase
    .from('warehouse_temporary_sales_items')
    .select(`${TEMPORARY_SALES_SELECT_COLUMNS}, priority_restock:restock_request!warehouse_temporary_sales_items_restock_request_id_fkey(return_case:delivery_error_retur_cases!restock_request_return_case_id_fkey(kode_kejadian,status_barang))`)
    .order('entered_at', { ascending: false })

  if (error) {
    if (isSchemaColumnError(error)) {
      const { data: legacyData, error: legacyError } = await supabase
        .from('warehouse_temporary_sales_items')
        .select(TEMPORARY_SALES_LEGACY_SELECT_COLUMNS)
        .order('entered_at', { ascending: false })

      if (!legacyError) {
        return legacyData || []
      }
    }

    if (normalizeFilterValue(error?.message).includes('RELATION')) {
      return []
    }

    throw error
  }

  return data || []
}

async function fetchStorageBundles() {
  const [{ data: bundles, error: bundleError }, { data: components, error: componentError }] = await Promise.all([
    supabase.from('product_bundles').select(STORAGE_BUNDLE_SELECT_COLUMNS).in('status', ['draft', 'released']).order('bundle_code', { ascending: true }),
    supabase.from('product_bundle_components').select(STORAGE_BUNDLE_COMPONENT_SELECT_COLUMNS).order('id', { ascending: true }),
  ])

  if (bundleError) throw bundleError
  if (componentError) throw componentError
  return { bundles: bundles || [], components: components || [] }
}

async function fetchStorageMovementHistory() {
  const { data, error } = await supabase
    .from('warehouse_storage_movements')
    .select(STORAGE_MOVEMENT_SELECT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(500)

  if (error) {
    if (isSchemaColumnError(error) || normalizeFilterValue(error?.message).includes('RELATION')) {
      return []
    }

    throw error
  }

  return data || []
}

async function fetchCategoryDirectory() {
  return readStaticStorageCache('category-directory', async () => {
    const allRows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('dir_categories')
        .select('id, category_code, category_name, full_name, full_code, parent_id, level, is_active')
        .order('full_code', { ascending: true })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      allRows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return allRows
  })
}

async function fetchAllRestockHistory() {
  const { data, error } = await supabase
    .from('restock_request')
    .select('id, requester_name, item_name, size, qty, fulfilled_qty, take_from, search_term, request_status, destination_area, return_case_id, completed_by, created_at, completed_at')
    .order('created_at', { ascending: false })
    .limit(500)

  if (error) {
    throw error
  }

  return data || []
}

async function fetchPutawayQueueRows() {
  const { data, error } = await supabase
    .from('warehouse_shelving_queue')
    .select(PUTAWAY_QUEUE_SELECT_COLUMNS)
    .order('created_at', { ascending: false })

  if (error) {
    if (isSchemaColumnError(error) || normalizeFilterValue(error?.message).includes('RELATION')) {
      return []
    }

    throw error
  }

  return data || []
}
async function fetchAllStorageQueueRows({ includeArkline }) {
  const allRows = []
  let from = 0

  while (true) {
    const to = from + BATCH_SIZE - 1
    const { data, error } = await supabase
      .from('pl_packing_items')
      .select('id, inbound_id, pl_size_breakdown_id, product_model_variant_id, packing_group_key, storing_type, package_type, brand_code, source_variant_code, pl_name, model_name, variant_name, size_label, koli_sequence, qty, packed_by, storage_status, created_at')
      .eq('storage_status', 'queued')
      .eq('package_type', 'REGULAR')
      .order('created_at', { ascending: false })
      .order('koli_sequence', { ascending: true })
      .range(from, to)

    if (error) {
      throw error
    }

    if (!data || data.length === 0) {
      break
    }

    allRows.push(...data)

    if (data.length < BATCH_SIZE) {
      break
    }

    from += BATCH_SIZE
  }

  let resultOffset = 0
  while (true) {
    const { data, error } = await supabase
      .from('reqc_results')
      .select('id, qty, created_at, reviewed_at, reviewed_by, reqc_queue:reqc_queue_id (sku_id, source_variant_code, item_name, size, brand_code, category_id, group_code)')
      .eq('grade', 'A')
      .eq('status', 'STORAGE_QUEUE')
      .order('created_at', { ascending: false })
      .range(resultOffset, resultOffset + BATCH_SIZE - 1)

    if (error) throw error
    allRows.push(...(data || []).map((result) => ({
      id: `reqc-${result.id}`,
      reqc_result_id: result.id,
      inbound_id: null,
      packing_group_key: `REQC::${result.id}`,
      storing_type: result.reqc_queue?.group_code || 'MOB',
      package_type: 'RE_QC',
      brand_code: result.reqc_queue?.brand_code || '',
      source_variant_code: result.reqc_queue?.source_variant_code || result.reqc_queue?.sku_id || '',
      pl_name: result.reqc_queue?.item_name || 'Re-QC item',
      size_label: result.reqc_queue?.size || '',
      qty: result.qty,
      packed_by: result.reviewed_by,
      category_id: result.reqc_queue?.category_id || null,
      storage_status: 'queued',
      created_at: result.reviewed_at || result.created_at,
    })))
    if (!data || data.length < BATCH_SIZE) break
    resultOffset += BATCH_SIZE
  }

  for (let offset = 0; includeArkline; offset += BATCH_SIZE) {
    const { data, error } = await supabase
      .from('arkline_reqc_grade_a_queue')
      .select('id, finalization_id, size, qty, storage_qty_stored, created_at, finalization:finalization_id (receipt_group_id, po_id, sku_induk, model_name, workflow_type, finalized_by, finalized_at, return_batch:return_batch_id (return_number))')
      .eq('status', 'STORAGE_QUEUE')
      .order('created_at', { ascending: false })
      .range(offset, offset + BATCH_SIZE - 1)

    if (error) throw error
    allRows.push(...(data || []).map((line) => ({
      id: `arkline-reqc-${line.id}`,
      arkline_reqc_queue_id: line.id,
      inbound_id: null,
      packing_group_key: JSON.stringify([
        'ARKLINE_GRADE_A', line.finalization?.workflow_type,
        line.finalization?.po_id, line.finalization?.sku_induk, String(line.size).trim().toUpperCase(),
      ]),
      storing_type: 'ARKLINE',
      package_type: line.finalization?.workflow_type === 'INITIAL_QC' ? 'ARKLINE_QC' : 'ARKLINE_RE_QC',
      brand_code: 'ARKLINE',
      source_variant_code: line.finalization?.sku_induk || '',
      pl_name: line.finalization?.model_name || 'Arkline Re-QC item',
      size_label: line.size,
      qty: Math.max(0, Number(line.qty || 0) - Number(line.storage_qty_stored || 0)),
      packed_by: line.finalization?.finalized_by || '',
      return_number: line.finalization?.return_batch?.return_number || '',
      po_id: line.finalization?.po_id || '',
      storage_status: 'queued',
      created_at: line.finalization?.finalized_at || line.created_at,
    })))
    if (!data || data.length < BATCH_SIZE) break
  }

  let arklineReceiptOffset = 0
  while (includeArkline) {
    const { data, error } = await supabase.rpc('arkline_po_storage_queue')
      .order('created_at', { ascending: false })
      .range(arklineReceiptOffset, arklineReceiptOffset + BATCH_SIZE - 1)
    if (error) {
      if (error.code !== 'PGRST202') throw error
      break
    }
    allRows.push(...(data || []).map((receipt) => {
      const receiptSku = String(receipt.sku || '').trim()
      const normalizedSize = normalizeFilterValue(receipt.size)
      return {
        id: `arkline-receipt-${receipt.receipt_type}-${receipt.receipt_group_id || receipt.arkline_po_item_id}-${normalizedSize}`,
        arkline_po_item_id: receipt.arkline_po_item_id,
        receipt_group_id: receipt.receipt_group_id,
        receipt_type: receipt.receipt_type,
        inbound_id: null,
        packing_group_key: `${receipt.receipt_type === 'REWORK_RETURN' ? 'ARKLINE_REWORK_RECEIPT' : 'ARKLINE_PO_RECEIPT'}::${receipt.receipt_group_id || receipt.arkline_po_item_id}::${normalizedSize}`,
        storing_type: 'ARKLINE',
        package_type: receipt.receipt_type === 'REWORK_RETURN' ? 'ARKLINE_REWORK_RECEIPT' : 'ARKLINE_PO_RECEIPT',
        brand_code: 'ARKLINE',
        po_id: receipt.po_id,
        return_number: receipt.return_number,
        source_variant_code: receiptSku,
        pl_name: receipt.item_name || receiptSku || 'Arkline PO item',
        size_label: receipt.size,
        qty: Number(receipt.qty || 0),
        qc_allocated_qty: Number(receipt.qc_allocated_qty || 0),
        receive_date: receipt.receive_date,
        packed_by: '',
        storage_status: 'queued',
        created_at: receipt.created_at || receipt.receive_date,
      }
    }))
    if (!data || data.length < BATCH_SIZE) break
    arklineReceiptOffset += BATCH_SIZE
  }

  for (let offset = 0; includeArkline; offset += BATCH_SIZE) {
    const { data, error } = await supabase.rpc('arkline_reject_storage_queue')
      .order('created_at', { ascending: false }).range(offset, offset + BATCH_SIZE - 1)
    if (error) {
      if (error.code === 'PGRST202') break
      throw error
    }
    allRows.push(...(data || []).map((row) => ({
      id: `arkline-reject-${row.outbound_id}`,
      arkline_reject_outbound_id: row.outbound_id,
      packing_group_key: `ARKLINE_REJECT::${row.outbound_id}`,
      storing_type: 'ARKLINE',
      package_type: 'ARKLINE_REJECT',
      brand_code: 'ARKLINE',
      source_variant_code: row.sku,
      pl_name: row.item_name,
      size_label: row.size,
      koli_sequence: row.koli,
      qty: row.qty,
      storage_status: 'queued',
      created_at: row.created_at,
    })))
    if (!data || data.length < BATCH_SIZE) break
  }

  const loanedByPl = new Map()
  for (let offset = 0; ; offset += BATCH_SIZE) {
    const { data, error: loanError } = await supabase.rpc('warehouse_loan_pl_issued_quantities')
      .order('pl_packing_item_id').range(offset, offset + BATCH_SIZE - 1)
    if (loanError) {
      if (loanError.code === 'PGRST202') break
      throw loanError
    }
    for (const row of data || []) loanedByPl.set(String(row.pl_packing_item_id), Number(row.issued_qty || 0))
    if (!data || data.length < BATCH_SIZE) break
  }

  return allRows.map((row) => row.inbound_id
    ? { ...row, qty: Math.max(0, Number(row.qty || 0) - Number(loanedByPl.get(String(row.id)) || 0)) }
    : row).filter((row) => Number(row.qty || 0) > 0)
}

async function fetchAllPlSizeBreakdownRows() {
  return readStaticStorageCache('pl-size-breakdown-identities', async () => {
    const allRows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('pl_size_breakdown')
        .select('id, product_model_variant_id, source_variant_code')
        .order('id', { ascending: true })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      allRows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return allRows
  })
}

async function fetchAllProductVariantRows() {
  return readStaticStorageCache('product-variants-storage-lookup', async () => {
    const allRows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('dir_product_model_variants')
        .select('id, variant_code, variant_name, selling_name')
        .order('id', { ascending: true })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      allRows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return allRows
  })
}

async function fetchInboundSummaries() {
  return readStaticStorageCache('inbound-summaries', async () => {
    const allRows = []
    let from = 0

    while (true) {
      const to = from + BATCH_SIZE - 1
      const { data, error } = await supabase
        .from('inbound')
        .select('id, grn_number, item_name, inbound_date')
        .order('created_at', { ascending: false })
        .range(from, to)

      if (error) {
        throw error
      }

      if (!data || data.length === 0) {
        break
      }

      allRows.push(...data)

      if (data.length < BATCH_SIZE) {
        break
      }

      from += BATCH_SIZE
    }

    return allRows
  })
}

async function fetchBrandDirectory() {
  return readStaticStorageCache('brand-directory', async () => {
    const { data, error } = await supabase
      .from('dir_brands')
      .select('id, brand_code, brand_name, is_active')
      .order('brand_name', { ascending: true })

    if (error) {
      throw error
    }

    return data || []
  })
}

async function fetchUserProfilesByEmail() {
  return readStaticStorageCache('user-profiles-by-email', async () => {
    const { data, error } = await supabase
      .from('dir_user_profiles')
      .select('email, display_name')

    if (error) {
      throw error
    }

    return (data || []).reduce((result, row) => {
      const email = String(row.email || '').trim().toLowerCase()

      if (email) {
        result[email] = String(row.display_name || '').trim()
      }

      return result
    }, {})
  })
}

const EMPTY_STORAGE_ACCESS = {
  menu: false,
  location: false,
  currentStock: false,
  locationAdd: false,
  locationEdit: false,
  queue: false,
  storageQueue: false,
  storageQueueEdit: false,
  shelvingQueue: false,
  shelvingQueueEdit: false,
  queueEdit: false,
  tempSales: false,
  tempSalesEdit: false,
  tempReturKeeping: false,
  tempReturKeepingEdit: false,
  productLoans: false,
  productLoansAdd: false,
  productLoansEdit: false,
  packagingSupplier: false,
  rejectStorageView: false,
  rejectStoragePrint: false,
  pickHistory: false,
  canReverseRestock: false,
  movementHistory: false,
  stockOpname: false,
  stockOpnameCount: false,
  stockOpnamePost: false,
  productDirectory: false,
  productDirectoryAdd: false,
  productDirectoryEdit: false,
  shelvingUpload: false,
  shelvingUploadAdd: false,
  shelvingUploadEdit: false,
  rejectStorageAdd: false,
  rejectStorageEdit: false,
  warehouseMap: false,
  brandLookup: false,
  categoryManage: false,
  lockedGroup: '',
  isAdmin: false,
  canReorderPackaging: false,
  currentUserId: '',
  currentUserEmail: '',
}

async function fetchCurrentStorageAccess() {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return EMPTY_STORAGE_ACCESS
  }

  const emailAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL
  const { data: profile } = await getProfileByAuthenticatedUser(supabase, user, 'role')
  const role = resolveRole(profile?.role, emailAdmin)
  const isAdmin = emailAdmin || role === 'admin'
  const { data: rolePermissions } = isAdmin
    ? { data: [] }
    : await getRolePermissionCodes(supabase, role)

  const storageFeatureAccess = getStorageFeatureAccess(role, rolePermissions || [], isAdmin)

  return {
    ...storageFeatureAccess,
    categoryManage: Boolean(
      isAdmin ||
        role === 'admin' ||
        role === 'leader' ||
        role === 'warehouse_leader' ||
        role === 'arkline_cs' ||
        role === 'mob_cs' ||
        role === 'oi_cs'
    ),
    lockedGroup: ['arkline_merchandiser', 'arkline_staff'].includes(role) ? 'ARKLINE' : getRoleLockedGroup(role),
    arklineStockOnly: ['arkline_merchandiser', 'arkline_staff'].includes(role) && storageFeatureAccess.currentStock,
    isAdmin,
    canReverseRestock: isAdmin || role === 'warehouse_leader',
    canReorderPackaging: isAdmin || role === 'warehouse_leader',
    currentUserId: user.id || '',
    currentUserEmail: user.email || '',
  }
}

async function getCurrentUserEmail() {
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return user?.email || null
}

function StockCategoryFilter({ label, allLabel, value, options, onChange, disabled = false }) {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const dropdownRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    const closeOnOutsideClick = (event) => {
      if (!dropdownRef.current?.contains(event.target)) setIsOpen(false)
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [isOpen])

  const selectedLabel = options.find((option) => String(option.id) === String(value))?.label || allLabel
  const visibleOptions = options.filter((option) => normalizeFilterValue(option.label).includes(normalizeFilterValue(search)))

  return (
    <div style={{ ...styles.field, ...styles.compactFilterField }}>
      <label style={styles.label}>{label}</label>
      <div ref={dropdownRef} style={styles.stockCategoryDropdown}>
        <button type="button" disabled={disabled} aria-expanded={isOpen} onClick={() => { setSearch(''); setIsOpen((open) => !open) }} style={disabled ? { ...styles.stockCategoryButton, ...styles.controlDisabled } : styles.stockCategoryButton}>
          <span style={styles.stockCategoryButtonText}>{selectedLabel}</span>
          <span aria-hidden="true" style={styles.stockCategoryCaret}>{isOpen ? '▲' : '▼'}</span>
        </button>
        {isOpen && !disabled ? (
          <div style={styles.stockCategoryMenu}>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${label.toLowerCase()}...`} aria-label={`Search ${label}`} autoFocus style={styles.stockCategorySearch} />
            <button type="button" onClick={() => { onChange(''); setIsOpen(false) }} style={!value ? { ...styles.stockCategoryOption, ...styles.stockCategoryOptionActive } : styles.stockCategoryOption}>{allLabel}</button>
            {visibleOptions.map((option) => (
              <button key={option.id} type="button" onClick={() => { onChange(String(option.id)); setIsOpen(false) }} style={String(value) === String(option.id) ? { ...styles.stockCategoryOption, ...styles.stockCategoryOptionActive } : styles.stockCategoryOption}>{option.label}</button>
            ))}
            {!visibleOptions.length ? <div style={styles.stockCategoryEmpty}>No matches</div> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default function StorageOverviewPage() {
  const searchParams = useSearchParams()
  const initialMode = String(searchParams.get('mode') || '').trim().toLowerCase()
  const initialRejectStorageSource = searchParams.get('source') === 'arkline' ? 'arkline' : 'regular'
  const initialListMode = initialMode === 'queueing-area' ? 'queue'
    : initialMode === 'temporary-area' ? 'temporary-sales'
      : ['history', 'movement-history', 'release-history', 'queue', 'temporary-sales', 'temporary-retur', 'putaway-queue', 'product-directory', 'stock-opname', 'reject-storage', 'loans', 'packaging-supplies'].includes(initialMode) ? initialMode : 'stock'
  const initialRegisterOpen = searchParams.get('register') === '1'
  const initialLoanRequestOpen = searchParams.get('action') === 'new-loan'
  const initialProductSearch = String(searchParams.get('q') || searchParams.get('search') || '').trim().toUpperCase()
  const [rackLocations, setRackLocations] = useState([])
  const [storageEntries, setStorageEntries] = useState([])
  const [rejectStorageRows, setRejectStorageRows] = useState([])
  const [rejectOutbounds, setRejectOutbounds] = useState([])
  const [rejectReleaseError, setRejectReleaseError] = useState('')
  const [rejectReleaseReady, setRejectReleaseReady] = useState(false)
  const [rejectReleaseEntryId, setRejectReleaseEntryId] = useState(null)
  const [rejectStorageSource, setRejectStorageSource] = useState(initialRejectStorageSource)
  const [arklineRejectViewMode, setArklineRejectViewMode] = useState('koli')
  const [restockHistoryRows, setRestockHistoryRows] = useState([])
  const [reversingRestockId, setReversingRestockId] = useState('')
  const [pickHistoryAction, setPickHistoryAction] = useState(null)
  const [pickHistoryActionError, setPickHistoryActionError] = useState('')
  const [legacyPickedQty, setLegacyPickedQty] = useState('')
  const [storageQueueRows, setStorageQueueRows] = useState([])
  const [temporarySalesRows, setTemporarySalesRows] = useState([])
  const [storageBundles, setStorageBundles] = useState([])
  const [storageBundleComponents, setStorageBundleComponents] = useState([])
  const [storageProductVariants, setStorageProductVariants] = useState([])
  const [putawayQueueRows, setPutawayQueueRows] = useState([])
  const [storageMovementRows, setStorageMovementRows] = useState([])
  const [inboundRows, setInboundRows] = useState([])
  const [arklineProducts, setArklineProducts] = useState([])
  const [brandRows, setBrandRows] = useState([])
  const [categoryRows, setCategoryRows] = useState([])
  const [userProfilesByEmail, setUserProfilesByEmail] = useState({})
  const [loading, setLoading] = useState(true)
  const [taking, setTaking] = useState(false)
  const [editing, setEditing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [categorizing, setCategorizing] = useState(false)
  const [savingReject, setSavingReject] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [storingQueue, setStoringQueue] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [takeModalError, setTakeModalError] = useState('')
  const [moveModalError, setMoveModalError] = useState('')
  const [reqcEntries, setReqcEntries] = useState([])
  const [reqcQtys, setReqcQtys] = useState({})
  const [reqcError, setReqcError] = useState('')
  const [movingToReqc, setMovingToReqc] = useState(false)
  const [categoryModalError, setCategoryModalError] = useState('')
  const [rejectModalError, setRejectModalError] = useState('')
  const [queueModalError, setQueueModalError] = useState('')
  const [storageAccess, setStorageAccess] = useState(EMPTY_STORAGE_ACCESS)
  const storageAccessRef = useRef(EMPTY_STORAGE_ACCESS)
  const [takeModalEntry, setTakeModalEntry] = useState(null)
  const [editModalEntry, setEditModalEntry] = useState(null)
  const [moveModalEntry, setMoveModalEntry] = useState(null)
  const [moveModalEntries, setMoveModalEntries] = useState([])
  const [moveQtys, setMoveQtys] = useState({})
  const [categoryModalEntries, setCategoryModalEntries] = useState([])
  const [rejectModalEntry, setRejectModalEntry] = useState(null)
  const [queueModalEntry, setQueueModalEntry] = useState(null)
  const [queueModalEntries, setQueueModalEntries] = useState([])
  const [temporaryStoreModalRows, setTemporaryStoreModalRows] = useState([])
  const [temporaryStoreGroup, setTemporaryStoreGroup] = useState('')
  const [temporaryStoreQtys, setTemporaryStoreQtys] = useState({})
  const [temporaryStoreMode, setTemporaryStoreMode] = useState('COMPONENT')
  const [temporaryStoreBundleId, setTemporaryStoreBundleId] = useState('')
  const [temporaryStoreBundleSize, setTemporaryStoreBundleSize] = useState('')
  const [temporaryStoreBundleQty, setTemporaryStoreBundleQty] = useState('')
  const [temporaryStoreForm, setTemporaryStoreForm] = useState({ locationType: 'PALLET', locationId: '', locationCode: '', subLocation: '', notes: '' })
  const [temporaryStoreError, setTemporaryStoreError] = useState('')
  const [temporaryStoreConfirmOpen, setTemporaryStoreConfirmOpen] = useState(false)
  const [storingTemporarySales, setStoringTemporarySales] = useState(false)
  const [temporaryTakeOutModalRows, setTemporaryTakeOutModalRows] = useState([])
  const [temporaryTakeOutQtys, setTemporaryTakeOutQtys] = useState({})
  const [temporaryTakeOutError, setTemporaryTakeOutError] = useState('')
  const [temporaryTakeOutConfirmOpen, setTemporaryTakeOutConfirmOpen] = useState(false)
  const [takingTemporarySales, setTakingTemporarySales] = useState(false)
  const [movingTemporarySales, setMovingTemporarySales] = useState(false)
  const [creatingTemporaryChecklist, setCreatingTemporaryChecklist] = useState(false)
  const [temporaryMoveConfirmEntry, setTemporaryMoveConfirmEntry] = useState(null)
  const [temporaryDestinationModal, setTemporaryDestinationModal] = useState(null)
  const [temporarySelectionRows, setTemporarySelectionRows] = useState([])
  const [temporarySelectionQtys, setTemporarySelectionQtys] = useState({})
  const [temporarySelectionError, setTemporarySelectionError] = useState('')
  const [temporaryDiscrepancyEntry, setTemporaryDiscrepancyEntry] = useState(null)
  const [temporaryDiscrepancyQty, setTemporaryDiscrepancyQty] = useState('')
  const [temporaryDiscrepancyNotes, setTemporaryDiscrepancyNotes] = useState('')
  const [temporaryDiscrepancyError, setTemporaryDiscrepancyError] = useState('')
  const [savingTemporaryDiscrepancy, setSavingTemporaryDiscrepancy] = useState(false)
  const [putawayModalEntries, setPutawayModalEntries] = useState([])
  const [putawayForm, setPutawayForm] = useState({ locationId: '', locationCode: '', subLocation: '' })
  const [putawayError, setPutawayError] = useState('')
  const [storingPutaway, setStoringPutaway] = useState(false)
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false)
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(initialRegisterOpen)
  const [isRegisterLocationCodeMenuOpen, setIsRegisterLocationCodeMenuOpen] = useState(false)
  const [isMoveLocationCodeMenuOpen, setIsMoveLocationCodeMenuOpen] = useState(false)
  const [isRegisterArklineProductMenuOpen, setIsRegisterArklineProductMenuOpen] = useState(false)
  const [isBrandLookupOpen, setIsBrandLookupOpen] = useState(false)
  const [isShelvingUploadModalOpen, setIsShelvingUploadModalOpen] = useState(false)
  const [isCompactLayout, setIsCompactLayout] = useState(false)
  const [activeListMode, setActiveListMode] = useState(initialListMode)
  const [stockViewMode, setStockViewMode] = useState('location')
  const [quantitySort, setQuantitySort] = useState({ key: 'name', direction: 'asc' })
  const [queueingAreaMode, setQueueingAreaMode] = useState(initialListMode === 'putaway-queue' ? 'putaway-queue' : 'queue')
  const [temporaryAreaMode, setTemporaryAreaMode] = useState(initialListMode === 'temporary-retur' ? 'temporary-retur' : 'temporary-sales')
  const [showStorageLocationGuide, setShowStorageLocationGuide] = useState(false)
  const [stockPage, setStockPage] = useState(1)
  const [queuePage, setQueuePage] = useState(1)
  const [putawayPage, setPutawayPage] = useState(1)
  const [rejectPage, setRejectPage] = useState(1)
  const [selectedCategoryRowIds, setSelectedCategoryRowIds] = useState([])
  const [selectedQueueKeys, setSelectedQueueKeys] = useState([])
  const [selectedPutawayIds, setSelectedPutawayIds] = useState([])
  const [selectedTemporarySourceIds, setSelectedTemporarySourceIds] = useState([])
  const [selectedTemporarySalesIds, setSelectedTemporarySalesIds] = useState([])
  const [selectedRejectKoliNumbers, setSelectedRejectKoliNumbers] = useState([])
  const [expandedRejectKoliNumbers, setExpandedRejectKoliNumbers] = useState([])
  const [rejectDeleteEntry, setRejectDeleteEntry] = useState(null)
  const [deletingReject, setDeletingReject] = useState(false)
  const [rejectDeleteError, setRejectDeleteError] = useState('')
  const [productSearch, setProductSearch] = useState(initialProductSearch)
  const [brandLookupMode, setBrandLookupMode] = useState('brand')
  const [brandLookupSearch, setBrandLookupSearch] = useState('')
  const [historyPickerFilter, setHistoryPickerFilter] = useState('')
  const [movementTypeFilter, setMovementTypeFilter] = useState('')
  const [movementGroupFilter, setMovementGroupFilter] = useState('')
  const [showStorageMovementGuide, setShowStorageMovementGuide] = useState(false)
  const [queueFilters, setQueueFilters] = useState({
    group: '',
  })
  const [temporarySalesSearch, setTemporarySalesSearch] = useState('')
  const [temporarySalesStatus, setTemporarySalesStatus] = useState('')
  const [temporarySalesGroup, setTemporarySalesGroup] = useState('')
  const [shelvingQueueGroup, setShelvingQueueGroup] = useState('')
  const [takeForm, setTakeForm] = useState({
    takeOutAll: false,
    qty: '',
  })
  const [editForm, setEditForm] = useState({
    itemName: '',
    size: '',
    qty: '',
    notes: '',
  })
  const [moveForm, setMoveForm] = useState({
    locationType: '',
    locationId: '',
    locationCode: '',
    subLocation: '',
  })
  const [registerGroup, setRegisterGroup] = useState('')
  const [categoryForm, setCategoryForm] = useState({
    categoryId: '',
    subCategoryId: '',
    itemTypeId: '',
  })
  const [rejectForm, setRejectForm] = useState(createEmptyRejectForm)
  const [registerForm, setRegisterForm] = useState({
    locationType: '',
    locationId: '',
    locationCode: '',
    subLocation: '',
    skuId: '',
    itemName: '',
    size: '',
    qty: '',
    notes: '',
  })
  const [lastRegisterLocationContext, setLastRegisterLocationContext] = useState({
    group: '',
    locationType: '',
    locationId: '',
    locationCode: '',
    subLocation: '',
  })
  const [queueForm, setQueueForm] = useState({
    locationType: 'PALLET',
    locationId: '',
    locationCode: '',
    subLocation: '',
    notes: '',
    storeQty: '',
  })
  const [filters, setFilters] = useState({
    locationType: 'PALLET',
    groupCode: '',
    locationId: '',
    locationCode: '',
    locationName: '',
    subLocation: '',
    size: '',
    categoryId: '',
    subCategoryId: '',
    itemTypeId: '',
    uncategorized: false,
  })

  const refreshInventoryData = useCallback(async ({ showLoading = false, forceStorage = false } = {}) => {
    if (showLoading) {
      setLoading(true)
    }

    try {
      if (storageAccessRef.current.arklineStockOnly) {
        const [{ rackRows, storageRows }, brandData, categoryData, arklineProductRows] = await Promise.all([
          fetchArklineCurrentStock(),
          fetchBrandDirectory().catch(() => []),
          fetchCategoryDirectory().catch(() => []),
          fetchActiveArklineProducts().catch(() => []),
        ])
        setRackLocations(rackRows)
        setStorageEntries(storageRows)
        setBrandRows(brandData)
        setCategoryRows(categoryData)
        setArklineProducts(arklineProductRows)
        setLoading(false)
        return
      }

      if (forceStorage) staticStorageCache.delete('rack-locations')
      const queueScope = getStorageQueueLoadScope(storageAccessRef.current)
      const [rackData, storageData, rejectRows, restockRows, queueRows, temporaryRows, movementRows, putawayRows, breakdownRows, variantRows, inboundData, arklineProductRows, brandData, categoryData, profileRows, storageBundleData] = await Promise.all([
        fetchAllRackLocations(),
        fetchAllWarehouseStorage({ force: forceStorage }),
        fetchAllRejectStorageRows(),
        fetchAllRestockHistory(),
        queueScope.loadQueue
          ? fetchAllStorageQueueRows(queueScope)
          : Promise.resolve([]),
        fetchTemporarySalesItems(),
        fetchStorageMovementHistory(),
        fetchPutawayQueueRows(),
        fetchAllPlSizeBreakdownRows(),
        fetchAllProductVariantRows(),
        fetchInboundSummaries(),
        fetchActiveArklineProducts(),
        fetchBrandDirectory(),
        fetchCategoryDirectory(),
        fetchUserProfilesByEmail(),
        fetchStorageBundles(),
      ])

      const normalizedRackLocations = (rackData || []).map((item) => ({
        ...item,
        location_type: typeof item.location_type === 'string' ? item.location_type.trim() : item.location_type,
        location_id: typeof item.location_id === 'string' ? item.location_id.trim() : item.location_id,
        location_code: typeof item.location_code === 'string' ? item.location_code.trim() : item.location_code,
        sub_location: typeof item.sub_location === 'string' ? item.sub_location.trim() : item.sub_location,
        location_name: typeof item.location_name === 'string' ? item.location_name.trim() : item.location_name,
        group_code: typeof item.group_code === 'string' ? item.group_code.trim() : item.group_code,
      }))
      const breakdownById = new Map((breakdownRows || []).map((item) => [Number(item.id), item]))
      const variantById = new Map((variantRows || []).map((item) => [Number(item.id), item]))
      const normalizedQueueRows = (queueRows || []).map((row) => {
        const breakdown = breakdownById.get(Number(row.pl_size_breakdown_id || 0)) || {}
        const variant = variantById.get(Number(row.product_model_variant_id || breakdown.product_model_variant_id || 0)) || {}
        const resolvedSku = String(
          row.source_variant_code ||
          breakdown.source_variant_code ||
          variant.variant_code ||
          variant.variant_name ||
          variant.selling_name ||
          ''
        ).trim()
        const skuIdentity = getSkuDirectoryIdentity(resolvedSku, brandData || [], categoryData || [])

        return {
          ...row,
          product_model_variant_id: row.product_model_variant_id || breakdown.product_model_variant_id || null,
          breakdown_source_variant_code: breakdown.source_variant_code || '',
          variant_code: variant.variant_code || '',
          variant_name: variant.variant_name || '',
          resolved_sku: resolvedSku,
          category_id: row.category_id || breakdown.category_id || variant.category_id || skuIdentity.categoryId || null,
        }
      })

      setRackLocations(normalizedRackLocations)
      setStorageEntries(storageData || [])
      setRejectStorageRows(rejectRows || [])
      setRestockHistoryRows(restockRows || [])
      setStorageQueueRows(normalizedQueueRows)
      setTemporarySalesRows((temporaryRows || []).map((row) => ({ ...row, area_type: row.area_type || 'SALES' })))
      setStorageBundles(storageBundleData?.bundles || [])
      setStorageBundleComponents(storageBundleData?.components || [])
      setStorageProductVariants(variantRows || [])
      setPutawayQueueRows(putawayRows || [])
      setStorageMovementRows(movementRows || [])
      setInboundRows(inboundData || [])
      setArklineProducts(arklineProductRows || [])
      setBrandRows(brandData || [])
      setCategoryRows(categoryData || [])
      setUserProfilesByEmail(profileRows || {})
      setLoading(false)
    } catch (loadError) {
      if (showLoading) {
        setError(loadError.message || 'Failed to load storage overview.')
      }
      setLoading(false)
    }
  }, [])

  const refreshStorageAccess = useCallback(async () => {
    try {
      const access = await fetchCurrentStorageAccess()
      storageAccessRef.current = access || EMPTY_STORAGE_ACCESS
      setStorageAccess(storageAccessRef.current)
    } catch {
      storageAccessRef.current = EMPTY_STORAGE_ACCESS
      setStorageAccess(EMPTY_STORAGE_ACCESS)
    }
  }, [])

  async function confirmPickHistoryAction() {
    if (!pickHistoryAction || reversingRestockId || !storageAccess.canReverseRestock) return

    setReversingRestockId(pickHistoryAction.id)
    setPickHistoryActionError('')
    setError('')
    setSuccess('')
    const isCancelled = pickHistoryAction.request_status === 'cancelled'
    try {
      const { error: actionError } = await supabase.rpc(
        isCancelled ? 'delete_cancelled_restock_pick' : 'reverse_restock_pick',
        isCancelled
          ? { p_request_id: pickHistoryAction.id }
          : { p_request_id: pickHistoryAction.id, p_actual_qty: pickHistoryAction.fulfilled_qty == null ? Number(legacyPickedQty) || null : null }
      )
      if (actionError) throw actionError

      setPickHistoryAction(null)
      setSuccess(isCancelled ? 'Cancelled pick deleted.' : 'Pick reversed and stock returned to its source.')
      await refreshInventoryData({ forceStorage: true })
    } catch (actionError) {
      setPickHistoryActionError(actionError.message || 'Could not update pick history.')
    } finally {
      setReversingRestockId('')
    }
  }

  useEffect(() => {
    const initialRefreshId = window.setTimeout(() => {
      void refreshStorageAccess().then(() => refreshInventoryData({ showLoading: true }))
    }, 0)

    return () => window.clearTimeout(initialRefreshId)
  }, [refreshInventoryData, refreshStorageAccess])

  useEffect(() => {
    function updateLayoutMode() {
      setIsCompactLayout(window.innerWidth < 1180)
    }

    updateLayoutMode()
    window.addEventListener('resize', updateLayoutMode)

    return () => window.removeEventListener('resize', updateLayoutMode)
  }, [])

  useRealtimeRefresh({
    supabase,
    topic: 'warehouse:storage',
    onRefresh: () => refreshInventoryData({ forceStorage: true }),
    debounceMs: 3000,
  })

  const locationById = useMemo(
    () => new Map(rackLocations.map((item) => [item.id, item])),
    [rackLocations]
  )
  const categoryById = useMemo(
    () => new Map((categoryRows || []).map((item) => [Number(item.id), item])),
    [categoryRows]
  )
  const categoryOptions = useMemo(
    () => {
      const activeRows = (categoryRows || []).filter(isActiveCategory)
      const rootRows = activeRows.filter((item) => isRootCategory(item, categoryById))
      const optionRows = rootRows.length > 0 ? rootRows : activeRows

      return optionRows
        .map((item) => ({
          id: String(item.id),
          label: getCategoryDisplayName(item),
        }))
        .sort((left, right) => naturalSort.compare(left.label, right.label))
    },
    [categoryById, categoryRows]
  )
  const subCategoryOptions = useMemo(() => {
    if (!categoryForm.categoryId) return []

    return (categoryRows || [])
      .filter((item) => (
        isActiveCategory(item) &&
        String(item.parent_id || '') === categoryForm.categoryId
      ))
      .map((item) => ({
        id: String(item.id),
        label: getCategoryDisplayName(item),
      }))
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryForm.categoryId, categoryRows])
  const itemTypeOptions = useMemo(() => {
    if (!categoryForm.subCategoryId) return []

    return (categoryRows || [])
      .filter((item) => (
        isActiveCategory(item) &&
        String(item.parent_id || '') === categoryForm.subCategoryId
      ))
      .map((item) => ({
        id: String(item.id),
        label: getCategoryDisplayName(item),
      }))
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryForm.subCategoryId, categoryRows])
  const rejectSubCategoryOptions = useMemo(() => {
    if (!rejectForm.categoryId) return []

    return (categoryRows || [])
      .filter((item) => (
        isActiveCategory(item) &&
        String(item.parent_id || '') === rejectForm.categoryId
      ))
      .map((item) => ({
        id: String(item.id),
        label: getCategoryDisplayName(item),
      }))
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryRows, rejectForm.categoryId])
  const rejectItemTypeOptions = useMemo(() => {
    if (!rejectForm.subCategoryId) return []

    return (categoryRows || [])
      .filter((item) => (
        isActiveCategory(item) &&
        String(item.parent_id || '') === rejectForm.subCategoryId
      ))
      .map((item) => ({
        id: String(item.id),
        label: getCategoryDisplayName(item),
      }))
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryRows, rejectForm.subCategoryId])

  const lockedStorageGroup = normalizeFilterValue(storageAccess.lockedGroup)
  const scopedRackLocations = useMemo(
    () => (lockedStorageGroup ? rackLocations.filter((item) => getLocationStorageGroup(item) === lockedStorageGroup) : rackLocations),
    [lockedStorageGroup, rackLocations]
  )

  useEffect(() => {
    if (!lockedStorageGroup) return
    const timer = window.setTimeout(() => {
      setFilters((current) => ({ ...current, groupCode: lockedStorageGroup }))
      setQueueFilters((current) => ({ ...current, group: lockedStorageGroup }))
      setShelvingQueueGroup(lockedStorageGroup)
      setTemporarySalesGroup(lockedStorageGroup)
      setShelvingQueueGroup(lockedStorageGroup)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [lockedStorageGroup])

  const storageRows = useMemo(
    () =>
      storageEntries
        .map((entry) => ({
          ...entry,
          location: locationById.get(entry.rack_location_id) || null,
          category: categoryById.get(Number(entry.category_id || 0)) || null,
        }))
        .filter((entry) => entry.location && (!lockedStorageGroup || getLocationStorageGroup(entry.location) === lockedStorageGroup)),
    [categoryById, locationById, lockedStorageGroup, storageEntries]
  )
  const filteredTemporaryStoreModalRows = useMemo(() => {
    const group = normalizeFilterValue(temporaryStoreGroup)
    return temporaryStoreModalRows.filter((row) => (
      !group || normalizeFilterValue(row.group_code || 'MOB') === group
    ))
  }, [temporaryStoreGroup, temporaryStoreModalRows])
  const canRegisterStorageItem = Boolean(storageAccess.locationAdd)
  const canEditStorageItem = Boolean(storageAccess.locationEdit)
  const canTakeStorageItem = Boolean(storageAccess.locationEdit)
  const canMoveStorageItem = Boolean(storageAccess.locationEdit)
  const canCategorizeStorageItem = Boolean(storageAccess.categoryManage)
  const canSelectCurrentStockRows = canTakeStorageItem || canCategorizeStorageItem || canMoveStorageItem
  const canManageProductDirectory = Boolean(storageAccess.productDirectoryAdd || storageAccess.productDirectoryEdit)
  const canViewShelvingUpload = Boolean(storageAccess.shelvingUpload)
  const canAddShelvingUpload = Boolean(storageAccess.shelvingUploadAdd)
  const canManageShelvingUpload = Boolean(storageAccess.shelvingUploadEdit)
  const canShowStorageLocationActions = canEditStorageItem || canTakeStorageItem || canMoveStorageItem
  const canViewRejectStorage = Boolean(storageAccess.rejectStorageView)
  const canAddRejectStorage = Boolean(storageAccess.rejectStorageAdd)
  const canEditRejectStorage = Boolean(storageAccess.rejectStorageEdit)
  const canDeleteRejectStorageEntry = useCallback((entry) => {
    if (!entry || entry.delivery_return_item_id || !canEditRejectStorage || normalizeRejectStatus(entry.status) !== 'DRAFT') return false
    if (storageAccess.isAdmin) return true

    const createdBy = normalizeFilterValue(entry.created_by).toLowerCase()
    const currentUserEmail = normalizeFilterValue(storageAccess.currentUserEmail).toLowerCase()
    const currentUserId = normalizeFilterValue(storageAccess.currentUserId).toLowerCase()

    return Boolean(
      createdBy && (
        (currentUserEmail && createdBy === currentUserEmail) ||
        (currentUserId && createdBy === currentUserId)
      )
    )
  }, [canEditRejectStorage, storageAccess.currentUserEmail, storageAccess.currentUserId, storageAccess.isAdmin])
  const rejectToolbarButtonCount = (canAddRejectStorage ? 1 : 0) + (canEditRejectStorage ? 2 : 0) + 2
  const temporaryAreaBadgeCounts = useMemo(() => temporarySalesRows.reduce((counts, row) => {
    if (Number(row.qty_in_area || 0) <= 0) return counts
    const areaType = normalizeFilterValue(row.area_type || 'SALES')
    const status = normalizeFilterValue(row.status)
    if (areaType === 'RETUR_KEEPING' && status === 'IN_TEMPORARY_AREA') counts.retur += 1
    if (areaType === 'SALES' && ['WAITING', 'IN_TEMPORARY_AREA'].includes(status)) counts.sales += 1
    return counts
  }, { sales: 0, retur: 0 }), [temporarySalesRows])
  const storageLocationTabItems = useMemo(
    () => [
      storageAccess.currentStock ? ['stock', 'Current Stock'] : null,
      storageAccess.storageQueue || storageAccess.shelvingQueue ? ['queueing-area', 'Queue Area'] : null,
      storageAccess.tempSales || storageAccess.tempReturKeeping ? ['temporary-area', 'Temp Area'] : null,
      storageAccess.productLoans ? ['loans', 'Product Loans'] : null,
      storageAccess.packagingSupplier ? ['packaging-supplies', 'Packaging Supplies'] : null,
      canViewRejectStorage ? ['reject-storage', 'Reject Storage'] : null,
    ].filter(Boolean),
    [
      canViewRejectStorage,
      storageAccess.currentStock,
      storageAccess.packagingSupplier,
      storageAccess.productLoans,
      storageAccess.shelvingQueue,
      storageAccess.storageQueue,
      storageAccess.tempReturKeeping,
      storageAccess.tempSales,
    ]
  )
  const storageHistoryTabItems = useMemo(
    () => [
      storageAccess.pickHistory ? ['history', 'Pick History'] : null,
      storageAccess.movementHistory ? ['movement-history', 'Movement History'] : null,
      canViewRejectStorage ? ['release-history', 'Release History'] : null,
    ].filter(Boolean),
    [canViewRejectStorage, storageAccess.movementHistory, storageAccess.pickHistory]
  )
  const storageTabItems = useMemo(
    () => [
      ...storageLocationTabItems.flatMap(([mode, label]) => mode === 'queueing-area'
        ? [
            storageAccess.storageQueue ? ['queue', 'Storage Queue'] : null,
            storageAccess.shelvingQueue ? ['putaway-queue', 'Shelving Queue'] : null,
          ].filter(Boolean)
        : mode === 'temporary-area'
          ? [
              storageAccess.tempSales ? ['temporary-sales', 'Temp. Sales Area'] : null,
              storageAccess.tempReturKeeping ? ['temporary-retur', 'Temp. Retur Keeping'] : null,
            ].filter(Boolean)
          : [[mode, label]]),
      ...storageHistoryTabItems,
      storageAccess.stockOpname ? ['stock-opname', 'Stock Opname'] : null,
      storageAccess.productDirectory ? ['product-directory', 'Product Directory'] : null,
    ].filter(Boolean),
    [storageAccess.productDirectory, storageAccess.stockOpname, storageAccess.shelvingQueue, storageAccess.storageQueue, storageAccess.tempReturKeeping, storageAccess.tempSales, storageHistoryTabItems, storageLocationTabItems]
  )
  const storagePrimaryTabItems = useMemo(
    () => [
      storageLocationTabItems.length > 0 ? ['storage-location', 'Storage Location'] : null,
      storageHistoryTabItems.length > 0 ? ['storage-history', 'Storage History'] : null,
      storageAccess.stockOpname ? ['stock-opname', 'Stock Opname'] : null,
      storageAccess.productDirectory ? ['product-directory', 'Product Directory'] : null,
    ].filter(Boolean),
    [storageAccess.productDirectory, storageAccess.stockOpname, storageHistoryTabItems.length, storageLocationTabItems.length]
  )

  const visibleListMode = storageTabItems.some(([mode]) => mode === activeListMode)
    ? activeListMode
    : storageTabItems[0]?.[0] || activeListMode
  const canStoreQueueItem = visibleListMode === 'queue'
    ? Boolean(storageAccess.storageQueueEdit)
    : visibleListMode === 'putaway-queue'
      ? Boolean(storageAccess.shelvingQueueEdit)
      : visibleListMode === 'temporary-sales'
        ? Boolean(storageAccess.tempSalesEdit)
        : visibleListMode === 'temporary-retur'
          ? Boolean(storageAccess.tempReturKeepingEdit)
          : false
  const isTemporaryAreaMode = ['temporary-sales', 'temporary-retur'].includes(visibleListMode)
  const temporaryAreaType = visibleListMode === 'temporary-retur' ? 'RETUR_KEEPING' : 'SALES'
  const visibleStorageLocationTabMode = ['queue', 'putaway-queue'].includes(visibleListMode) ? 'queueing-area'
    : isTemporaryAreaMode ? 'temporary-area' : visibleListMode
  const isStorageLocationMode = storageLocationTabItems.some(([mode]) => mode === visibleStorageLocationTabMode)
  const isStorageHistoryMode = ['history', 'movement-history', 'release-history'].includes(visibleListMode)
  const visiblePrimaryTabMode = isStorageLocationMode
    ? 'storage-location'
    : isStorageHistoryMode
      ? 'storage-history'
      : visibleListMode

  const refreshRejectOutbounds = useCallback(async () => {
    try {
      const rows = await loadRejectStorageOutbounds('REGULAR')
      setRejectOutbounds(rows)
      setRejectReleaseError('')
      setRejectReleaseReady(true)
    } catch (loadError) {
      setRejectReleaseError(loadError.message || 'Could not load reject release history.')
      setRejectReleaseReady(false)
    }
  }, [])

  useEffect(() => {
    if (visibleListMode === 'reject-storage' && rejectStorageSource === 'regular') void refreshRejectOutbounds()
  }, [visibleListMode, rejectStorageSource, refreshRejectOutbounds])

  const productScopedStorageRows = useMemo(() => {
    const normalizedProductSearch = normalizeFilterValue(productSearch)
    const normalizedGroupCode = normalizeFilterValue(filters.groupCode)

    return storageRows.filter((entry) => {
      if (normalizedGroupCode && getLocationStorageGroup(entry.location) !== normalizedGroupCode) {
        return false
      }

      return storageEntryMatchesProductSearch(entry, normalizedProductSearch)
    })
  }, [filters.groupCode, productSearch, storageRows])

  const warehouseLocationOptions = Array.from(
    new Set(
      productScopedStorageRows
        .filter((entry) => normalizeFilterValue(entry.location?.location_type) === 'PALLET')
        .map((entry) => entry.location?.location_id)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const locationCodeOptions = Array.from(
    new Set(
      productScopedStorageRows
        .filter(
          (entry) =>
            normalizeFilterValue(entry.location?.location_type) === 'PALLET' &&
            (!filters.locationId || String(entry.location?.location_id) === String(filters.locationId)) &&
            (!filters.subLocation || entry.location?.sub_location === filters.subLocation) &&
            (!filters.size || normalizeSizeValue(entry.size) === normalizeSizeValue(filters.size))
        )
        .map((entry) => entry.location?.location_code)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const locationNameOptions = Array.from(
    new Set(
      productScopedStorageRows
        .filter(
          (entry) =>
            normalizeFilterValue(entry.location?.location_type) === 'SHELVING' &&
            (!filters.size || normalizeSizeValue(entry.size) === normalizeSizeValue(filters.size))
        )
        .map((entry) => entry.location?.location_name)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const subLocationOptions = Array.from(
    new Set(
      productScopedStorageRows
        .filter(
          (entry) =>
            normalizeFilterValue(entry.location?.location_type) === 'PALLET' &&
            (!filters.locationId || String(entry.location?.location_id) === String(filters.locationId)) &&
            (!filters.locationCode || entry.location?.location_code === filters.locationCode) &&
            (!filters.size || normalizeSizeValue(entry.size) === normalizeSizeValue(filters.size))
        )
        .map((entry) => entry.location?.sub_location)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const sizeOptions = Array.from(
    new Set(
      productScopedStorageRows
        .filter((entry) => {
          const location = entry.location || {}
          const normalizedLocationType = normalizeFilterValue(location.location_type)

          if (filters.locationType && normalizedLocationType !== normalizeFilterValue(filters.locationType)) {
            return false
          }

          if (filters.locationName && !normalizeFilterValue(location.location_name).includes(normalizeFilterValue(filters.locationName))) {
            return false
          }

          if (filters.locationId && normalizeFilterValue(location.location_id) !== normalizeFilterValue(filters.locationId)) {
            return false
          }

          if (filters.locationCode && normalizeFilterValue(location.location_code) !== normalizeFilterValue(filters.locationCode)) {
            return false
          }

          if (filters.subLocation && normalizeFilterValue(location.sub_location) !== normalizeFilterValue(filters.subLocation)) {
            return false
          }

          return true
        })
        .map((entry) => normalizeSizeValue(entry.size))
        .filter(Boolean)
    )
  ).sort(compareSizeValues)
  const categoryFilterScopedRows = useMemo(
    () =>
      productScopedStorageRows.filter((entry) => {
        const location = entry.location || {}
        const normalizedLocationType = normalizeFilterValue(location.location_type)

        if (filters.locationType && normalizedLocationType !== normalizeFilterValue(filters.locationType)) {
          return false
        }

        if (filters.locationName && !normalizeFilterValue(location.location_name).includes(normalizeFilterValue(filters.locationName))) {
          return false
        }

        if (filters.locationId && normalizeFilterValue(location.location_id) !== normalizeFilterValue(filters.locationId)) {
          return false
        }

        if (filters.locationCode && normalizeFilterValue(location.location_code) !== normalizeFilterValue(filters.locationCode)) {
          return false
        }

        if (filters.subLocation && normalizeFilterValue(location.sub_location) !== normalizeFilterValue(filters.subLocation)) {
          return false
        }

        if (filters.size && normalizeSizeValue(entry.size) !== normalizeSizeValue(filters.size)) {
          return false
        }

        return true
      }),
    [filters.locationCode, filters.locationId, filters.locationName, filters.locationType, filters.size, filters.subLocation, productScopedStorageRows]
  )
  const stockCategoryOptions = useMemo(() => {
    const optionIds = new Set()

    categoryFilterScopedRows.forEach((entry) => {
      const categoryPath = getStorageCategoryPath(entry, categoryById)
      if (categoryPath[0]?.id) {
        optionIds.add(String(categoryPath[0].id))
      }
    })

    return Array.from(optionIds)
      .map((id) => {
        const category = categoryById.get(Number(id))
        return category ? { id, label: getCategoryDisplayName(category) } : null
      })
      .filter(Boolean)
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryById, categoryFilterScopedRows])
  const stockSubCategoryOptions = useMemo(() => {
    const optionIds = new Set()

    categoryFilterScopedRows.forEach((entry) => {
      const categoryPath = getStorageCategoryPath(entry, categoryById)
      const categoryId = String(categoryPath[0]?.id || '')
      const subCategoryId = String(categoryPath[1]?.id || '')

      if (filters.categoryId && categoryId !== String(filters.categoryId)) {
        return
      }

      if (subCategoryId) {
        optionIds.add(subCategoryId)
      }
    })

    return Array.from(optionIds)
      .map((id) => {
        const category = categoryById.get(Number(id))
        return category ? { id, label: getCategoryDisplayName(category) } : null
      })
      .filter(Boolean)
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryById, categoryFilterScopedRows, filters.categoryId])
  const stockItemTypeOptions = useMemo(() => {
    const optionIds = new Set()

    categoryFilterScopedRows.forEach((entry) => {
      const categoryPath = getStorageCategoryPath(entry, categoryById)
      const categoryId = String(categoryPath[0]?.id || '')
      const subCategoryId = String(categoryPath[1]?.id || '')
      const itemTypeId = String(categoryPath[2]?.id || '')

      if (filters.categoryId && categoryId !== String(filters.categoryId)) {
        return
      }

      if (filters.subCategoryId && subCategoryId !== String(filters.subCategoryId)) {
        return
      }

      if (itemTypeId) {
        optionIds.add(itemTypeId)
      }
    })

    return Array.from(optionIds)
      .map((id) => {
        const category = categoryById.get(Number(id))
        return category ? { id, label: getCategoryDisplayName(category) } : null
      })
      .filter(Boolean)
      .sort((left, right) => naturalSort.compare(left.label, right.label))
  }, [categoryById, categoryFilterScopedRows, filters.categoryId, filters.subCategoryId])
  const visibleBrandRows = useMemo(() => {
    const query = normalizeFilterValue(brandLookupSearch)

    return (brandRows || [])
      .filter((brand) => {
        if (!query) {
          return true
        }

        return [brand.brand_code, brand.brand_name]
          .map((value) => normalizeFilterValue(value))
          .some((value) => value.includes(query))
      })
      .slice(0, 100)
  }, [brandLookupSearch, brandRows])
  const visibleLookupCategoryRows = useMemo(() => {
    const query = normalizeFilterValue(brandLookupSearch)
    const lookupCode = getCategoryLookupCode(query)

    return (categoryRows || [])
      .filter((category) => {
        const fullCode = normalizeFilterValue(category.full_code)

        if (fullCode.length !== 5) {
          return false
        }

        if (!query) {
          return true
        }

        return [
          category.full_code,
          category.category_name,
        ]
          .map((value) => normalizeFilterValue(value))
          .some((value) => value.includes(query) || (lookupCode && value.includes(lookupCode)))
      })
      .sort((left, right) => naturalSort.compare(String(left.full_code || ''), String(right.full_code || '')))
      .slice(0, 100)
  }, [brandLookupSearch, categoryRows])

  const registerScopedRackLocations = scopedRackLocations.filter(
    (item) => !registerGroup || getLocationStorageGroup(item) === registerGroup
  )

  const registerLocationTypeOptions = Array.from(
    new Set(registerScopedRackLocations.map((item) => item.location_type).filter(Boolean))
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const registerLocationIdOptions = Array.from(
    new Set(
      registerScopedRackLocations
        .filter((item) => item.location_type === registerForm.locationType)
        .map((item) => item.location_id)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const registerLocationCodeOptions = Array.from(
    new Set(
      registerScopedRackLocations
        .filter(
          (item) =>
            item.location_type === registerForm.locationType &&
            String(item.location_id) === registerForm.locationId
        )
        .map((item) => item.location_code)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))
  const filteredRegisterLocationCodeOptions = registerLocationCodeOptions
    .filter((option) => normalizeFilterValue(option).includes(normalizeFilterValue(registerForm.locationCode)))
    .slice(0, 80)

  const registerSubLocationOptions = registerScopedRackLocations
    .filter(
      (item) =>
        item.location_type === registerForm.locationType &&
        String(item.location_id) === registerForm.locationId &&
        item.location_code === registerForm.locationCode
    )
    .sort((left, right) => naturalSort.compare(String(left.sub_location), String(right.sub_location)))

  const registerSubLocationRequired = registerForm.locationType === 'SHELVING' || registerGroup !== 'ARKLINE'
  const selectedRegisterLocation =
    registerSubLocationOptions.find((item) => item.sub_location === registerForm.subLocation) ||
    (!registerSubLocationRequired ? registerSubLocationOptions[0] : null) ||
    (!registerForm.subLocation && registerSubLocationOptions.length === 1 ? registerSubLocationOptions[0] : null)
  const registerLocationGroup = selectedRegisterLocation?.group_code || registerSubLocationOptions[0]?.group_code || ''
  const isRegisterArklineLocation = normalizeFilterValue(registerGroup || registerLocationGroup) === 'ARKLINE'
  const filteredArklineProducts = useMemo(() => {
    const query = normalizeFilterValue(registerForm.itemName)

    return arklineProducts
      .filter((product) => !query || normalizeFilterValue(product.label).includes(query))
      .slice(0, 80)
  }, [arklineProducts, registerForm.itemName])
  const selectedRegisterArklineProduct = useMemo(() => {
    if (!isRegisterArklineLocation) {
      return null
    }

    const selectedLabel = String(registerForm.itemName || '').trim().toUpperCase()
    const selectedSku = String(registerForm.skuId || '').trim().toUpperCase()

    return arklineProducts.find((product) => product.label === selectedLabel || product.sku === selectedLabel || product.sku === selectedSku) || null
  }, [arklineProducts, isRegisterArklineLocation, registerForm.itemName, registerForm.skuId])
  const registerSkuIdentity = useMemo(
    () => getSkuDirectoryIdentity(registerForm.skuId, brandRows, categoryRows),
    [brandRows, categoryRows, registerForm.skuId]
  )

  const moveSourceGroupCode = getLocationStorageGroup(moveModalEntry?.location)
  const moveEligibleRackLocations = scopedRackLocations.filter((item) => {
    if (!moveSourceGroupCode) {
      return true
    }

    return getLocationStorageGroup(item) === moveSourceGroupCode
  })

  const moveLocationTypeOptions = Array.from(
    new Set(moveEligibleRackLocations.map((item) => item.location_type).filter(Boolean))
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const moveLocationIdOptions = Array.from(
    new Set(
      moveEligibleRackLocations
        .filter((item) => item.location_type === moveForm.locationType)
        .map((item) => item.location_id)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const moveLocationCodeOptions = Array.from(
    new Set(
      moveEligibleRackLocations
        .filter(
          (item) =>
            item.location_type === moveForm.locationType &&
            String(item.location_id) === moveForm.locationId
        )
        .map((item) => item.location_code)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const filteredMoveLocationCodeOptions = moveLocationCodeOptions
    .filter((option) => normalizeFilterValue(option).includes(normalizeFilterValue(moveForm.locationCode)))
    .slice(0, 80)

  const moveSubLocationOptions = moveEligibleRackLocations
    .filter(
      (item) =>
        item.location_type === moveForm.locationType &&
        String(item.location_id) === moveForm.locationId &&
        item.location_code === moveForm.locationCode
    )
    .sort((left, right) => naturalSort.compare(String(left.sub_location), String(right.sub_location)))

  const isMoveArklineLocation = normalizeFilterValue(moveSourceGroupCode) === 'ARKLINE'
  const isMoveShelvingLocation = normalizeFilterValue(moveForm.locationType) === 'SHELVING'
  const isMoveSubLocationRequired = isMoveShelvingLocation || !isMoveArklineLocation
  const isMoveSubLocationEnabled = Boolean(moveForm.locationCode) && isMoveSubLocationRequired
  const selectedMoveLocation =
    moveSubLocationOptions.find((item) => item.sub_location === moveForm.subLocation) ||
    (
      isMoveArklineLocation && !isMoveShelvingLocation
        ? moveSubLocationOptions.find((item) => !normalizeFilterValue(item.sub_location)) || moveSubLocationOptions[0] || null
        : null
    )

  const queueStorageGroup = normalizeFilterValue(queueModalEntry?.storing_type)
  const queueEligibleRackLocations = scopedRackLocations.filter((item) => {
    const isRejectQueue = queueModalEntry?.package_type === 'ARKLINE_REJECT'
    if (item.location_type !== 'PALLET' && !(item.location_type === 'SHELVING' && (isRejectQueue || item.is_picking_shelf === false))) {
      return false
    }

    if (!queueStorageGroup) {
      return true
    }

    return getLocationStorageGroup(item) === queueStorageGroup
  })

  const queueLocationIdOptions = Array.from(
    new Set(
      queueEligibleRackLocations
        .map((item) => item.location_id)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const queueLocationCodeOptions = Array.from(
    new Set(
      queueEligibleRackLocations
        .filter(
          (item) =>
            String(item.location_id) === queueForm.locationId
        )
        .map((item) => item.location_code)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))

  const queueSubLocationOptions = queueEligibleRackLocations
    .filter(
      (item) =>
        String(item.location_id) === queueForm.locationId &&
        item.location_code === queueForm.locationCode
    )
    .sort((left, right) => naturalSort.compare(String(left.sub_location), String(right.sub_location)))

  const selectedQueueLocation = ['ARKLINE_REJECT', 'ARKLINE_PO_RECEIPT', 'ARKLINE_QC', 'ARKLINE_RE_QC'].includes(queueModalEntry?.package_type)
    ? queueEligibleRackLocations.find((item) => String(item.id) === queueForm.rackLocationId)
    : queueSubLocationOptions.find((item) => item.sub_location === queueForm.subLocation)
  const temporaryStoreEligibleRackLocations = scopedRackLocations.filter((item) => {
    if (normalizeFilterValue(item.location_type) !== normalizeFilterValue(temporaryStoreForm.locationType)) return false
    if (temporaryStoreForm.locationType === 'RETUR_KEEPING') return false
    const group = getLocationStorageGroup(item)
    return TEMPORARY_SALES_GROUP_FILTERS.includes(group) && (!temporaryStoreGroup || group === temporaryStoreGroup)
  })
  const temporaryStoreLocationIdOptions = Array.from(
    new Set(temporaryStoreEligibleRackLocations.map((item) => String(item.location_id || '')).filter(Boolean))
  ).sort((left, right) => naturalSort.compare(left, right))
  const temporaryStoreLocationCodeOptions = Array.from(
    new Set(
      temporaryStoreEligibleRackLocations
        .filter((item) => String(item.location_id) === temporaryStoreForm.locationId)
        .map((item) => item.location_code)
        .filter(Boolean)
    )
  ).sort((left, right) => naturalSort.compare(String(left), String(right)))
  const temporaryStoreSubLocationOptions = temporaryStoreEligibleRackLocations
    .filter(
      (item) =>
        String(item.location_id) === temporaryStoreForm.locationId &&
        item.location_code === temporaryStoreForm.locationCode
    )
    .sort((left, right) => naturalSort.compare(String(left.sub_location), String(right.sub_location)))
  const selectedTemporaryStoreLocation = temporaryStoreSubLocationOptions.find(
    (item) => item.sub_location === temporaryStoreForm.subLocation
  )

  const putawayStorageGroup = normalizeFilterValue(putawayModalEntries[0]?.group_code)
  const putawayEligibleRackLocations = scopedRackLocations.filter((item) => {
    if (normalizeFilterValue(item.location_type) !== 'SHELVING' || item.is_picking_shelf === false) return false
    return !putawayStorageGroup || getLocationStorageGroup(item) === putawayStorageGroup
  })
  const putawayLocationIdOptions = Array.from(new Set(
    putawayEligibleRackLocations.map((item) => String(item.location_id || '')).filter(Boolean)
  )).sort((left, right) => naturalSort.compare(left, right))
  function getPutawayLocationOptions(form) {
    const locationCodeOptions = Array.from(new Set(
      putawayEligibleRackLocations
        .filter((item) => String(item.location_id) === form.locationId)
        .map((item) => item.location_code)
        .filter(Boolean)
    )).sort((left, right) => naturalSort.compare(String(left), String(right)))
    const subLocationOptions = putawayEligibleRackLocations
      .filter((item) => String(item.location_id) === form.locationId && item.location_code === form.locationCode)
      .sort((left, right) => naturalSort.compare(String(left.sub_location), String(right.sub_location)))
    return {
      locationCodeOptions,
      subLocationOptions,
      selectedLocation: subLocationOptions.find((item) => item.sub_location === form.subLocation),
    }
  }
  const putawayLocationOptions = getPutawayLocationOptions(putawayForm)
  const putawayConfirmationRows = Array.from(putawayModalEntries.reduce((groups, entry) => {
    const sku = entry.sku_id || entry.source_variant_code || ''
    const key = `${normalizeStorageSku(sku) || normalizeFilterValue(entry.item_name)}::${normalizeSizeValue(entry.size)}`
    const current = groups.get(key)
    groups.set(key, current
      ? { ...current, qty: current.qty + Number(entry.qty || 0) }
      : { key, sku, itemName: entry.item_name || '-', size: entry.size || '-', qty: Number(entry.qty || 0) })
    return groups
  }, new Map()).values())

  const inboundById = useMemo(
    () => new Map(inboundRows.map((row) => [Number(row.id), row])),
    [inboundRows]
  )

  const queueGroups = useMemo(() => {
    const groups = new Map()

    storageQueueRows.forEach((row) => {
      const key = getQueueGroupKey(row)
      const current =
        groups.get(key) || {
          key,
          inbound_id: row.inbound_id,
          packing_group_key: row.packing_group_key,
          storing_type: row.storing_type,
          package_type: row.package_type,
          brand_code: row.brand_code,
          return_number: row.return_number,
          qc_allocated_qty: row.qc_allocated_qty,
          po_id: row.po_id,
          arkline_po_item_id: row.arkline_po_item_id,
          receipt_group_id: row.receipt_group_id,
          receipt_type: row.receipt_type,
          return_number: row.return_number,
          size_label: row.size_label,
          koli_sequence: row.koli_sequence,
          created_at: row.created_at,
          packed_by: row.packed_by,
          storage_status: row.storage_status,
          storageStatuses: new Set(),
          items: [],
          totalQty: 0,
        }

      current.items.push(row)
      current.totalQty += Number(row.qty || 0)
      current.storageStatuses.add(normalizeFilterValue(row.storage_status || 'queued'))

      if (!current.created_at || new Date(row.created_at || 0) < new Date(current.created_at || 0)) {
        current.created_at = row.created_at
      }

      groups.set(key, current)
    })

    return Array.from(groups.values()).map((entry) => {
      const statuses = Array.from(entry.storageStatuses || []).filter(Boolean)

      return {
        ...entry,
        storage_status: statuses.length === 1 ? statuses[0].toLowerCase() : 'mixed',
      }
    }).sort((left, right) => {
      const leftDate = new Date(left.created_at || 0).getTime()
      const rightDate = new Date(right.created_at || 0).getTime()

      return rightDate - leftDate || naturalSort.compare(getQueueKoliLabel(left), getQueueKoliLabel(right))
    })
  }, [storageQueueRows])

  const currentStockRows = useMemo(() => {
    const queueRows = storageQueueRows
      .filter((row) => row.package_type === 'ARKLINE_PO_RECEIPT' && Number(row.qty || 0) > 0)
      .map((row) => {
        const sku = String(row.source_variant_code || '').trim()
        const identity = getSkuDirectoryIdentity(sku, brandRows, categoryRows)
        const categoryId = row.category_id || identity.categoryId || null
        return {
          id: row.id,
          rack_location_id: 'arkline-po-storage-queue',
          sku_id: sku,
          source_variant_code: sku,
          item_name: row.pl_name || sku,
          size: row.size_label,
          qty: Number(row.qty || 0),
          brand_code: 'ARKLINE',
          category_id: categoryId,
          category: categoryById.get(Number(categoryId || 0)) || null,
          isStorageQueue: true,
          location: {
            location_type: 'STORAGE_QUEUE',
            location_id: 'ARKLINE',
            location_code: '',
            sub_location: '',
            location_name: 'Storage Queue',
            group_code: 'ARKLINE',
          },
        }
      })
    return [...storageRows, ...queueRows]
  }, [storageRows, storageQueueRows, brandRows, categoryRows, categoryById])

  const filteredRows = currentStockRows.filter((entry) => {
    const location = entry.location
    const normalizedProductSearch = normalizeFilterValue(productSearch)
    const normalizedLocationType = normalizeFilterValue(location.location_type)
    const normalizedLocationId = normalizeFilterValue(location.location_id)
    const normalizedLocationName = normalizeFilterValue(location.location_name)
    const normalizedLocationCode = normalizeFilterValue(location.location_code)
    const normalizedSubLocation = normalizeFilterValue(location.sub_location)
    const normalizedGroupCode = getLocationStorageGroup(location)
    const normalizedSize = normalizeSizeValue(entry.size)
    const categoryPath = getStorageCategoryPath(entry, categoryById)
    const categoryId = String(categoryPath[0]?.id || '')
    const subCategoryId = String(categoryPath[1]?.id || '')
    const itemTypeId = String(categoryPath[2]?.id || '')

    if (!storageEntryMatchesProductSearch(entry, normalizedProductSearch)) {
      return false
    }

    if (
      filters.locationType &&
      normalizedLocationType !== normalizeFilterValue(filters.locationType) &&
      !(entry.isStorageQueue && normalizeFilterValue(filters.locationType) === 'PALLET')
    ) {
      return false
    }

    if (
      filters.groupCode &&
      normalizedGroupCode !== normalizeFilterValue(filters.groupCode)
    ) {
      return false
    }

    if (
      filters.locationName &&
      !normalizedLocationName.includes(normalizeFilterValue(filters.locationName))
    ) {
      return false
    }

    if (
      filters.locationId &&
      normalizedLocationId !== normalizeFilterValue(filters.locationId)
    ) {
      return false
    }

    if (
      filters.locationCode &&
      normalizedLocationCode !== normalizeFilterValue(filters.locationCode)
    ) {
      return false
    }

    if (
      filters.subLocation &&
      normalizedSubLocation !== normalizeFilterValue(filters.subLocation)
    ) {
      return false
    }

    if (
      filters.size &&
      normalizedSize !== normalizeSizeValue(filters.size)
    ) {
      return false
    }

    if (
      filters.categoryId &&
      categoryId !== String(filters.categoryId)
    ) {
      return false
    }

    if (
      filters.subCategoryId &&
      subCategoryId !== String(filters.subCategoryId)
    ) {
      return false
    }

    if (
      filters.itemTypeId &&
      itemTypeId !== String(filters.itemTypeId)
    ) {
      return false
    }

    if (filters.uncategorized && categoryPath.length > 0) {
      return false
    }

    return true
  })

  const filteredHistoryRows = restockHistoryRows.filter((entry) => {
    const normalizedProductSearch = normalizeFilterValue(productSearch)
    const normalizedPickerFilter = normalizeFilterValue(historyPickerFilter)
    const normalizedPicker = normalizeFilterValue(getDisplayNameByEmail(entry.completed_by))

    if (normalizedPickerFilter && normalizedPicker !== normalizedPickerFilter) {
      return false
    }

    if (normalizedProductSearch) {
      return [entry.item_name, entry.search_term]
        .map((value) => normalizeFilterValue(value))
        .some((value) => value.includes(normalizedProductSearch))
    }

    return true
  })
  const resolveMovementGroup = useMemo(
    () => createStorageMovementGroupResolver(rackLocations, storageEntries, temporarySalesRows),
    [rackLocations, storageEntries, temporarySalesRows]
  )
  const filteredMovementRows = storageMovementRows.filter((entry) => {
    const normalizedMovementFilter = normalizeFilterValue(movementTypeFilter)
    if (normalizedMovementFilter && normalizeFilterValue(entry.movement_type) !== normalizedMovementFilter) {
      return false
    }

    const normalizedGroupFilter = lockedStorageGroup || normalizeFilterValue(movementGroupFilter)
    if (normalizedGroupFilter && resolveMovementGroup(entry) !== normalizedGroupFilter) {
      return false
    }

    const normalizedProductSearch = normalizeFilterValue(productSearch)
    if (!normalizedProductSearch) return true

    return [entry.item_name, entry.sku_id, entry.size, entry.movement_type, entry.from_location_label, entry.to_location_label]
      .map((value) => normalizeFilterValue(value))
      .some((value) => value.includes(normalizedProductSearch))
  })
  const movementTypeOptions = Array.from(new Set(
    storageMovementRows
      .map((entry) => String(entry.movement_type || '').trim())
      .filter(Boolean)
  )).sort(naturalSort.compare)
  const searchFilteredQueueRows = queueGroups.filter((entry) => {
    const normalizedProductSearch = normalizeFilterValue(productSearch)

    if (!normalizedProductSearch) {
      return true
    }

    const inbound = inboundById.get(Number(entry.inbound_id))
    const skus = getSkuList(entry.items)

    return [
      getQueueGroupItemsLabel(entry.items),
      getQueueGroupSizeLabel(entry.items),
      entry.brand_code,
      entry.storing_type,
      getQueueKoliLabel(entry),
      inbound?.grn_number,
      ...skus,
    ]
      .map((value) => normalizeFilterValue(value))
      .some((value) => value.includes(normalizedProductSearch))
  })
  const filteredQueueRows = searchFilteredQueueRows.filter((entry) => {
    const normalizedGroupFilter = normalizeFilterValue(queueFilters.group)

    if (normalizedGroupFilter && normalizeFilterValue(entry.storing_type) !== normalizedGroupFilter) {
      return false
    }

    return true
  })
  const filteredTemporarySalesRows = temporarySalesRows.filter((entry) => {
    if (normalizeFilterValue(entry.area_type || 'SALES') !== temporaryAreaType) {
      return false
    }

    if (normalizeFilterValue(entry.status) === 'COMPLETED' && normalizeFilterValue(temporarySalesStatus) !== 'COMPLETED') {
      return false
    }

    if (normalizeFilterValue(entry.status) === 'RETURNED') {
      const returnedAt = new Date(entry.updated_at || entry.entered_at || 0).getTime()
      if (!returnedAt || returnedAt < Date.now() - 24 * 60 * 60 * 1000) {
        return false
      }
    }

    const normalizedSearch = normalizeFilterValue(temporarySalesSearch)
    const normalizedStatus = normalizeFilterValue(temporarySalesStatus)
    const normalizedGroup = normalizeFilterValue(temporarySalesGroup)
    const displayStatus = getTemporaryDisplayStatus(entry)
    const matchesSearch = !normalizedSearch || [entry.item_name, entry.sku_id, entry.size, entry.group_code, entry.source_location_label]
      .map((value) => normalizeFilterValue(value))
      .some((value) => value.includes(normalizedSearch))
    const matchesStatus = !normalizedStatus || (
      normalizedStatus === 'IN-AREA'
        ? displayStatus === 'IN_TEMPORARY_AREA'
        : normalizedStatus === 'DUE-SOON'
        ? displayStatus === 'DUE_SOON'
        : normalizedStatus === 'OVERDUE'
          ? displayStatus === 'OVERDUE'
          : displayStatus === normalizedStatus
    )

    const matchesGroup = !normalizedGroup || normalizeFilterValue(entry.group_code) === normalizedGroup

    return matchesSearch && matchesStatus && matchesGroup
  })
  const filteredPutawayRows = putawayQueueRows.filter((entry) => {
    if (normalizeFilterValue(entry.status) !== 'WAITING_SHELVING') return false
    const normalizedGroup = normalizeFilterValue(shelvingQueueGroup)
    if (normalizedGroup && normalizeFilterValue(entry.group_code) !== normalizedGroup) return false
    const normalizedSearch = normalizeFilterValue(productSearch)
    if (!normalizedSearch) return true
    return [entry.item_name, entry.sku_id, entry.size, entry.group_code, entry.source_location_label]
      .map((value) => normalizeFilterValue(value))
      .some((value) => value.includes(normalizedSearch))
  })
  const selectedPutawayGroup = normalizeFilterValue(putawayQueueRows.find((entry) => String(entry.id) === selectedPutawayIds[0])?.group_code)
  const totalPutawayPages = Math.max(1, Math.ceil(filteredPutawayRows.length / QUEUE_PAGE_SIZE))
  const safePutawayPage = Math.min(putawayPage, totalPutawayPages)
  const putawayPageStartIndex = (safePutawayPage - 1) * QUEUE_PAGE_SIZE
  const putawayPageEndIndex = Math.min(putawayPageStartIndex + QUEUE_PAGE_SIZE, filteredPutawayRows.length)
  const visiblePutawayRows = filteredPutawayRows.slice(putawayPageStartIndex, putawayPageEndIndex)
  const selectablePutawayGroup = selectedPutawayGroup || normalizeFilterValue(visiblePutawayRows[0]?.group_code)
  const selectablePutawayIds = visiblePutawayRows
    .filter((entry) => normalizeFilterValue(entry.group_code) === selectablePutawayGroup)
    .map((entry) => String(entry.id))
  const selectedPutawayEntries = putawayQueueRows.filter((entry) =>
    normalizeFilterValue(entry.status) === 'WAITING_SHELVING' &&
    selectedPutawayIds.includes(String(entry.id)) &&
    (!lockedStorageGroup || normalizeFilterValue(entry.group_code) === lockedStorageGroup)
  )
  const allVisiblePutawaySelected = selectablePutawayIds.length > 0 && selectablePutawayIds.every((id) => selectedPutawayIds.includes(id))
  const temporarySalesStats = useMemo(() => {
    const rows = temporarySalesRows.filter((row) => normalizeFilterValue(row.area_type || 'SALES') === temporaryAreaType)
    return {
      waiting: rows.filter((row) => normalizeFilterValue(row.status) === 'WAITING').length,
      inArea: rows.filter((row) => getTemporaryDisplayStatus(row) === 'IN_TEMPORARY_AREA').length,
      dueSoon: rows.filter((row) => getTemporaryDisplayStatus(row) === 'DUE_SOON').length,
      overdue: rows.filter((row) => getTemporaryDisplayStatus(row) === 'OVERDUE').length,
    }
  }, [temporaryAreaType, temporarySalesRows])
  const temporaryStoreBundleOptions = useMemo(() => {
    const selectedStock = new Map()
    const selectedStockBySku = new Map()
    filteredTemporaryStoreModalRows.forEach((row) => {
      const sku = normalizeStorageSku(row.sku_id || row.source_variant_code)
      const key = `${sku}::${normalizeSizeValue(row.size) || '-'}`
      selectedStock.set(key, Number(selectedStock.get(key) || 0) + Number(row.qty_in_area || 0))
      selectedStockBySku.set(sku, Number(selectedStockBySku.get(sku) || 0) + Number(row.qty_in_area || 0))
    })

    return storageBundles
      .filter((bundle) => normalizeFilterValue(bundle.status) !== 'CANCELLED')
      .map((bundle) => {
        const components = storageBundleComponents.filter((component) => Number(component.bundle_id) === Number(bundle.id))
        const bundleUnitQty = Math.max(1, Number(bundle.bundle_unit_qty || 1))
        const isSizeDependent = bundle.is_size_dependent !== false

        if (!isSizeDependent) {
          const skuTotals = new Map()
          components.forEach((component) => {
            const sku = normalizeStorageSku(component.sku)
            if (!sku) return
            skuTotals.set(sku, Number(skuTotals.get(sku) || 0) + Number(component.allocated_qty || 0))
          })

          const totalAllocated = Array.from(skuTotals.values()).reduce((sum, qty) => sum + qty, 0)
          const bundleCount = Math.floor(totalAllocated / bundleUnitQty)
          const requirements = []
          let maxBundleQty = bundleCount

          if (bundleCount <= 0 || totalAllocated % bundleUnitQty !== 0) {
            maxBundleQty = 0
          } else {
            skuTotals.forEach((allocatedQty, sku) => {
              const qtyPerBundle = allocatedQty / bundleCount
              if (!Number.isInteger(qtyPerBundle) || qtyPerBundle <= 0) {
                maxBundleQty = 0
                return
              }
              requirements.push({ key: sku, sku, size: null, qtyPerBundle })
              maxBundleQty = Math.min(maxBundleQty, Math.floor(Number(selectedStockBySku.get(sku) || 0) / qtyPerBundle))
            })
          }

          return {
            ...bundle,
            isSizeDependent,
            maxBundleQty,
            requirements,
          }
        }

        const sizeTotals = new Map()
        components.forEach((component) => {
          const size = normalizeSizeValue(component.size_label) || '-'
          sizeTotals.set(size, Number(sizeTotals.get(size) || 0) + Number(component.allocated_qty || 0))
        })

        const sizeOptions = []
        for (const [size, totalAllocated] of sizeTotals.entries()) {
          const sizeBundleQty = Math.floor(totalAllocated / bundleUnitQty)
          if (sizeBundleQty <= 0 || totalAllocated % bundleUnitQty !== 0) {
            continue
          }

          const requirements = []
          let maxBundleQty = Number.POSITIVE_INFINITY
          components
            .filter((component) => (normalizeSizeValue(component.size_label) || '-') === size)
            .reduce((componentMap, component) => {
              const key = `${normalizeStorageSku(component.sku)}::${size}`
              componentMap.set(key, Number(componentMap.get(key) || 0) + Number(component.allocated_qty || 0))
              return componentMap
            }, new Map())
            .forEach((allocatedQty, key) => {
              const qtyPerBundle = allocatedQty / sizeBundleQty
              if (!Number.isInteger(qtyPerBundle) || qtyPerBundle <= 0) {
                maxBundleQty = 0
                return
              }
              requirements.push({ key, sku: key.split('::')[0], size, qtyPerBundle })
              maxBundleQty = Math.min(maxBundleQty, Math.floor(Number(selectedStock.get(key) || 0) / qtyPerBundle))
            })

          if (requirements.length && maxBundleQty > 0) {
            sizeOptions.push({ size, maxBundleQty, requirements })
          }
        }

        const maxBundleQty = sizeOptions.reduce((maximum, option) => Math.max(maximum, option.maxBundleQty), 0)

        return {
          ...bundle,
          isSizeDependent,
          maxBundleQty,
          sizeOptions,
          requirements: sizeOptions.flatMap((option) => option.requirements),
        }
      })
      .filter((bundle) => bundle.maxBundleQty > 0)
  }, [filteredTemporaryStoreModalRows, storageBundleComponents, storageBundles])
  const selectedTemporaryStoreBundle = temporaryStoreBundleOptions.find((bundle) => String(bundle.id) === String(temporaryStoreBundleId)) || null
  const selectedTemporaryStoreBundleSize = selectedTemporaryStoreBundle?.sizeOptions?.find((option) => option.size === temporaryStoreBundleSize) || null
  const selectedTemporaryStoreBundleMaxQty = selectedTemporaryStoreBundle?.is_size_dependent
    ? selectedTemporaryStoreBundleSize?.maxBundleQty || 0
    : selectedTemporaryStoreBundle?.maxBundleQty || 0
  const selectableTemporarySalesRows = filteredTemporarySalesRows.filter(
    (row) => normalizeFilterValue(row.status) === 'IN_TEMPORARY_AREA'
  )
  const selectableTemporarySalesIds = selectableTemporarySalesRows.map((row) => String(row.id))
  const allVisibleTemporarySalesSelected =
    selectableTemporarySalesIds.length > 0 &&
    selectableTemporarySalesIds.every((id) => selectedTemporarySalesIds.includes(id))
  const releasedRejectQtyById = getReleasedQtyBySource(rejectOutbounds, 'REGULAR')
  const regularReleaseItems = rejectStorageRows.map((entry) => ({
    id: entry.id,
    koli: entry.koli_number || '-',
    name: entry.product_name || '-',
    size: entry.size || '-',
    grade: entry.grade || '-',
    productKey: JSON.stringify([normalizeFilterValue(entry.product_name), entry.category_id, entry.sub_category_id, entry.item_type_id]),
    categoryName: getRejectCategoryLabel(entry, categoryById),
    available: normalizeRejectStatus(entry.status) === 'POSTED'
      ? Math.max(0, Number(entry.qty || 0) - Number(releasedRejectQtyById.get(String(entry.id)) || 0))
      : 0,
  }))
  const filteredRejectRows = rejectStorageRows
    .map((entry) => ({
      ...entry,
      available_qty: Math.max(0, Number(entry.qty || 0) - Number(releasedRejectQtyById.get(String(entry.id)) || 0)),
    }))
    .filter((entry) => {
      const normalizedProductSearch = normalizeFilterValue(productSearch)

      if (!normalizedProductSearch) {
        return true
      }

      const category = categoryById.get(Number(entry.category_id || 0))
      const subCategory = categoryById.get(Number(entry.sub_category_id || 0))
      const itemType = categoryById.get(Number(entry.item_type_id || 0))

      return [
        entry.koli_number,
        entry.product_name,
        entry.size,
        entry.grade,
        entry.reject_note,
        entry.status,
        getCategoryDisplayName(category),
        getCategoryDisplayName(subCategory),
        getCategoryDisplayName(itemType),
      ]
        .map((value) => normalizeFilterValue(value))
        .some((value) => value.includes(normalizedProductSearch))
    })
    .sort((left, right) => new Date(right.created_at || 0).getTime() - new Date(left.created_at || 0).getTime())
  const rejectKoliGroups = useMemo(() => {
    const groupedRows = new Map()

    filteredRejectRows.forEach((entry) => {
      const koliNumber = normalizeFilterValue(entry.koli_number) || '-'
      const current = groupedRows.get(koliNumber) || []
      current.push(entry)
      groupedRows.set(koliNumber, current)
    })

    return Array.from(groupedRows.entries())
      .map(([koliNumber, rows]) => {
        const sortedRows = [...rows].sort((left, right) => new Date(right.created_at || 0).getTime() - new Date(left.created_at || 0).getTime())
        const statusSet = new Set(sortedRows.map((entry) => normalizeRejectStatus(entry.status)))
        const status = statusSet.size === 1 ? Array.from(statusSet)[0] : 'MIXED'
        const latestRow = sortedRows[0] || {}

        return {
          koliNumber,
          rows: sortedRows,
          totalQty: sortedRows.reduce((sum, entry) => sum + Number(entry.available_qty || 0), 0),
          status,
          createdAt: latestRow.created_at || '',
          createdBy: latestRow.created_by || '',
        }
      })
      .sort((left, right) => {
        const statusDifference = Number(left.status === 'POSTED') - Number(right.status === 'POSTED')
        if (statusDifference) return statusDifference

        return getRejectKoliSequence(left.koliNumber) - getRejectKoliSequence(right.koliNumber)
          || naturalSort.compare(left.koliNumber, right.koliNumber)
      })
  }, [filteredRejectRows])
  const selectedRejectKoliSet = useMemo(
    () => new Set(selectedRejectKoliNumbers.map((value) => normalizeFilterValue(value)).filter(Boolean)),
    [selectedRejectKoliNumbers]
  )
  const expandedRejectKoliSet = useMemo(
    () => new Set(expandedRejectKoliNumbers.map((value) => normalizeFilterValue(value)).filter(Boolean)),
    [expandedRejectKoliNumbers]
  )
  const selectedRejectKoliGroups = rejectKoliGroups.filter((group) => selectedRejectKoliSet.has(group.koliNumber))
  const totalRejectQty = rejectKoliGroups.reduce((sum, group) => sum + Number(group.totalQty || 0), 0)
  const canPostSelectedRejectKoli =
    canEditRejectStorage &&
    selectedRejectKoliGroups.length > 0 &&
    selectedRejectKoliGroups.every((group) => group.status === 'DRAFT')
  const canPrintSelectedRejectKoli =
    storageAccess.rejectStoragePrint &&
    selectedRejectKoliGroups.length > 0 &&
    selectedRejectKoliGroups.every((group) => group.status === 'POSTED')
  const draftRejectKoliOptions = Array.from(
    new Set(
      rejectStorageRows
        .filter((entry) => normalizeRejectStatus(entry.status) === 'DRAFT')
        .map((entry) => String(entry.koli_number || '').trim().toUpperCase())
        .filter(Boolean)
    )
  ).sort((left, right) => getRejectKoliSequence(left) - getRejectKoliSequence(right) || naturalSort.compare(left, right))
  const nextRejectKoliNumber = formatRejectKoliNumber(
    Math.max(0, ...rejectStorageRows.map((entry) => getRejectKoliSequence(entry.koli_number))) + 1
  )
  const aggregatedFilteredRows = useMemo(
    () => aggregateStorageDisplayRows(filteredRows),
    [filteredRows]
  )
  const quantityRows = stockViewMode === 'quantity'
    ? buildStockQuantityMatrix(filteredRows, quantitySort)
    : []
  const stockDisplayRowCount = stockViewMode === 'quantity' ? quantityRows.length : aggregatedFilteredRows.length
  const totalStockPages = Math.max(1, Math.ceil(stockDisplayRowCount / STOCK_PAGE_SIZE))
  const safeStockPage = Math.min(stockPage, totalStockPages)
  const stockPageStartIndex = (safeStockPage - 1) * STOCK_PAGE_SIZE
  const stockPageEndIndex = Math.min(stockPageStartIndex + STOCK_PAGE_SIZE, stockDisplayRowCount)
  const visibleStockRows = aggregatedFilteredRows.slice(stockPageStartIndex, stockPageStartIndex + STOCK_PAGE_SIZE)
  const visibleQuantityRows = quantityRows.slice(stockPageStartIndex, stockPageStartIndex + STOCK_PAGE_SIZE)
  const visibleQuantitySizes = Array.from(new Set(visibleQuantityRows.flatMap((row) => Array.from(row.sizes.keys())))).sort(compareSizeValues)
  const visibleQuantityTotal = visibleQuantityRows.reduce((sum, row) => sum + row.totalQty, 0)
  const selectedTemporarySourceIdSet = useMemo(
    () => new Set(selectedTemporarySourceIds.map((id) => String(id))),
    [selectedTemporarySourceIds]
  )
  const visibleTemporarySourceIds = visibleStockRows.filter((entry) => !entry.isStorageQueue)
    .flatMap((entry) => entry.sourceRowIds || [String(entry.id)])
  const allVisibleTemporarySourcesSelected =
    visibleTemporarySourceIds.length > 0 &&
    visibleTemporarySourceIds.every((id) => selectedTemporarySourceIdSet.has(id))
  const allVisibleCurrentStockRowsSelected = allVisibleTemporarySourcesSelected
  const selectedCategoryRowIdSet = useMemo(
    () => new Set(selectedCategoryRowIds.map((id) => String(id))),
    [selectedCategoryRowIds]
  )
  const selectedMoveRows = useMemo(
    () => storageRows.filter((entry) => selectedTemporarySourceIdSet.has(String(entry.id))),
    [selectedTemporarySourceIdSet, storageRows]
  )
  const selectedStockGroupCount = useMemo(
    () => aggregateStorageDisplayRows(selectedMoveRows).length,
    [selectedMoveRows]
  )
  const canActOnSelectedStockGroup = selectedMoveRows.length > 0 &&
    new Set(selectedMoveRows.map((entry) => getLocationStorageGroup(entry.location))).size === 1
  const canMoveSelectionToReqc = selectedMoveRows.length > 0 && selectedMoveRows.every((entry) => getLocationStorageGroup(entry.location) !== 'ARKLINE')
  const selectedCategoryRows = useMemo(
    () => storageRows.filter((entry) => selectedCategoryRowIdSet.has(String(entry.id))),
    [selectedCategoryRowIdSet, storageRows]
  )
  const selectedCategoryGroupCount = useMemo(
    () => aggregateStorageDisplayRows(selectedCategoryRows).length,
    [selectedCategoryRows]
  )
  const canCategorizeSelectedStockGroup = selectedCategoryRows.length > 0 &&
    new Set(selectedCategoryRows.map((entry) => getLocationStorageGroup(entry.location))).size === 1
  const visibleCategoryRowIds = visibleStockRows.filter((entry) => !entry.isStorageQueue)
    .flatMap((entry) => entry.sourceRowIds || [String(entry.id)])
  const allVisibleCategoryRowsSelected =
    canCategorizeStorageItem &&
    visibleCategoryRowIds.length > 0 &&
    visibleCategoryRowIds.every((id) => selectedCategoryRowIdSet.has(id))
  const totalQueuePages = Math.max(1, Math.ceil(filteredQueueRows.length / QUEUE_PAGE_SIZE))
  const safeQueuePage = Math.min(queuePage, totalQueuePages)
  const queuePageStartIndex = (safeQueuePage - 1) * QUEUE_PAGE_SIZE
  const queuePageEndIndex = Math.min(queuePageStartIndex + QUEUE_PAGE_SIZE, filteredQueueRows.length)
  const visibleQueueRows = filteredQueueRows.slice(queuePageStartIndex, queuePageStartIndex + QUEUE_PAGE_SIZE)
  const selectedQueueKeySet = useMemo(
    () => new Set(selectedQueueKeys.map((key) => String(key))),
    [selectedQueueKeys]
  )
  const selectedQueueEntries = queueGroups.filter((entry) => selectedQueueKeySet.has(String(entry.key)))
  const visibleQueueKeys = visibleQueueRows
    .filter((entry) => entry.package_type !== 'ARKLINE_REWORK_RECEIPT')
    .map((entry) => String(entry.key))
  const allVisibleQueueSelected =
    visibleQueueKeys.length > 0 &&
    visibleQueueKeys.every((key) => selectedQueueKeySet.has(key))
  const totalRejectPages = Math.max(1, Math.ceil(rejectKoliGroups.length / REJECT_PAGE_SIZE))
  const safeRejectPage = Math.min(rejectPage, totalRejectPages)
  const rejectPageStartIndex = (safeRejectPage - 1) * REJECT_PAGE_SIZE
  const rejectPageEndIndex = Math.min(rejectPageStartIndex + REJECT_PAGE_SIZE, rejectKoliGroups.length)
  const visibleRejectGroups = rejectKoliGroups.slice(rejectPageStartIndex, rejectPageStartIndex + REJECT_PAGE_SIZE)
  const visibleRejectKoliNumbers = visibleRejectGroups.map((group) => group.koliNumber)
  const allVisibleRejectKoliSelected =
    visibleRejectKoliNumbers.length > 0 &&
    visibleRejectKoliNumbers.every((koliNumber) => selectedRejectKoliSet.has(koliNumber))
  const visibleHistoryRows = filteredHistoryRows.slice(0, 25)
  const pickHistoryQtyInvalid = pickHistoryAction?.request_status === 'completed'
    && pickHistoryAction.fulfilled_qty == null
    && (!Number.isInteger(Number(legacyPickedQty)) || Number(legacyPickedQty) <= 0)
  const filteredQty = filteredRows.reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

  const topTakenItems = Array.from(
    filteredHistoryRows
      .reduce((byItem, entry) => {
        const itemName = String(entry.item_name || 'Unknown item').trim() || 'Unknown item'
        const qty = Number(entry.qty || 0)
        const next = byItem.get(itemName) || { itemName, qty: 0, count: 0 }
        next.qty += qty
        next.count += 1
        byItem.set(itemName, next)

        return byItem
      }, new Map())
      .values()
  )
    .sort((left, right) => right.qty - left.qty || right.count - left.count || naturalSort.compare(left.itemName, right.itemName))
    .slice(0, 5)

  const topPickers = Array.from(
    filteredHistoryRows
      .reduce((byPicker, entry) => {
        const picker = getDisplayNameByEmail(entry.completed_by)

        if (picker === '-') {
          return byPicker
        }

        const qty = Number(entry.qty || 0)
        const next = byPicker.get(picker) || { picker, qty: 0, count: 0 }
        next.qty += qty
        next.count += 1
        byPicker.set(picker, next)

        return byPicker
      }, new Map())
      .values()
  )
    .sort((left, right) => right.count - left.count || right.qty - left.qty || naturalSort.compare(left.picker, right.picker))
    .slice(0, 5)

  const totalQty = storageRows.reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

  const palletQty = storageRows
    .filter((entry) => String(entry.location?.location_type || '').toUpperCase() === 'PALLET')
    .reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

  const shelvingQty = storageRows
    .filter((entry) => String(entry.location?.location_type || '').toUpperCase() === 'SHELVING')
    .reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

  function handleFilterChange(event) {
    const { name, value, type, checked } = event.target
    setStockPage(1)
    setQueuePage(1)

    if (type === 'checkbox') {
      setFilters((prev) => ({
        ...prev,
        [name]: checked,
        ...(name === 'uncategorized' && checked
          ? {
              categoryId: '',
              subCategoryId: '',
              itemTypeId: '',
            }
          : {}),
      }))
      return
    }

    if (name === 'locationType') {
      setFilters((prev) => ({
        ...prev,
        locationType: value.toUpperCase(),
        locationId: '',
        locationCode: '',
        locationName: '',
        subLocation: '',
        size: prev.size,
      }))
      return
    }

    if (name === 'groupCode') {
      if (lockedStorageGroup) {
        setFilters((prev) => ({
          ...prev,
          groupCode: lockedStorageGroup,
          locationId: '',
          locationCode: '',
          locationName: '',
          subLocation: '',
        }))
        return
      }

      setFilters((prev) => ({
        ...prev,
        groupCode: normalizeFilterValue(prev.groupCode) === normalizeFilterValue(value) ? '' : value.toUpperCase(),
        locationId: '',
        locationCode: '',
        locationName: '',
        subLocation: '',
      }))
      return
    }

    if (name === 'locationId') {
      setFilters((prev) => ({
        ...prev,
        locationId: value,
        locationCode: '',
        subLocation: '',
      }))
      return
    }

    if (name === 'categoryId') {
      setFilters((prev) => ({
        ...prev,
        categoryId: value,
        subCategoryId: '',
        itemTypeId: '',
      }))
      return
    }

    if (name === 'subCategoryId') {
      setFilters((prev) => ({
        ...prev,
        subCategoryId: value,
        itemTypeId: '',
      }))
      return
    }

    setFilters((prev) => ({
      ...prev,
      [name]: value.toUpperCase(),
    }))
  }

  function clearFilterOnFilledClick(name) {
    setStockPage(1)
    setQueuePage(1)
    setFilters((prev) => {
      if (!prev[name]) {
        return prev
      }

      return {
        ...prev,
        [name]: '',
      }
    })
  }

  function handleQueueFilterChange(name, value, options = {}) {
    setQueuePage(1)
    setQueueFilters((prev) => {
      const normalizedCurrent = normalizeFilterValue(prev[name])
      const normalizedNext = normalizeFilterValue(value)

      return {
        ...prev,
        [name]: name === 'group' && lockedStorageGroup ? lockedStorageGroup : options.toggle && normalizedCurrent === normalizedNext ? '' : normalizedNext,
      }
    })
  }

  function clearQueueFilters() {
    setProductSearch('')
    setQueueFilters({
      group: lockedStorageGroup,
    })
    setSelectedQueueKeys([])
    setQueuePage(1)
  }

  function togglePutawaySelection(entry, checked) {
    setSelectedPutawayIds((current) => {
      const id = String(entry.id)
      if (!checked) return current.filter((selectedId) => selectedId !== id)
      const firstEntry = putawayQueueRows.find((row) => String(row.id) === current[0])
      if (firstEntry && normalizeFilterValue(firstEntry.group_code) !== normalizeFilterValue(entry.group_code)) return current
      return current.includes(id) ? current : [...current, id]
    })
  }

  function toggleQueueSelection(queueKey, checked) {
    const normalizedKey = String(queueKey || '').trim()
    if (!normalizedKey) return
    const entry = queueGroups.find((row) => String(row.key) === normalizedKey)
    if (checked && entry?.package_type === 'ARKLINE_REWORK_RECEIPT') return

    setSelectedQueueKeys((current) => {
      const currentSet = new Set(current.map((value) => String(value)))

      if (checked) {
        currentSet.add(normalizedKey)
      } else {
        currentSet.delete(normalizedKey)
      }

      return Array.from(currentSet)
    })
  }

  function toggleTemporarySourceSelection(id, checked) {
    const normalizedId = String(id || '').trim()
    if (!normalizedId) return

    setSelectedTemporarySourceIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      if (checked) next.add(normalizedId)
      else next.delete(normalizedId)
      return Array.from(next)
    })
    setSelectedCategoryRowIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      if (checked) next.add(normalizedId)
      else next.delete(normalizedId)
      return Array.from(next)
    })
  }

  function toggleStorageDisplayGroupSelection(entry, checked) {
    const sourceIds = entry?.sourceRowIds || []

    if (sourceIds.length === 0) return

    setSelectedTemporarySourceIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      sourceIds.forEach((id) => (checked ? next.add(String(id)) : next.delete(String(id))))
      return Array.from(next)
    })
    setSelectedCategoryRowIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      sourceIds.forEach((id) => (checked ? next.add(String(id)) : next.delete(String(id))))
      return Array.from(next)
    })
  }

  function toggleVisibleTemporarySourceSelection(checked) {
    setSelectedTemporarySourceIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      visibleTemporarySourceIds.forEach((id) => (checked ? next.add(id) : next.delete(id)))
      return Array.from(next)
    })
    setSelectedCategoryRowIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      visibleTemporarySourceIds.forEach((id) => (checked ? next.add(id) : next.delete(id)))
      return Array.from(next)
    })
  }

  async function createTemporarySalesChecklist(event) {
    event.preventDefault()
    if (!canTakeStorageItem || creatingTemporaryChecklist) return

    const invalidRow = temporarySelectionRows.find((row) => {
      const qty = row.source === 'queue' ? row.maxQty : Number(temporarySelectionQtys[row.key])
      return !Number.isInteger(qty) || qty < 1 || qty > row.maxQty
    })
    if (invalidRow) {
      setTemporarySelectionError('Enter a whole-number quantity for every item, up to its available quantity.')
      return
    }

    setCreatingTemporaryChecklist(true)
    setTemporarySelectionError('')
    setError('')
    setSuccess('')

    try {
      const payload = temporarySelectionRows.flatMap((row) => {
        if (row.source === 'stock') {
          return allocateStorageQty(row.sourceEntries, Number(temporarySelectionQtys[row.key])).map(({ entry, qty }) => ({
            source_warehouse_storage_id: entry.id,
            source_pl_packing_item_id: entry.source_pl_packing_item_id || null,
            source_variant_code: entry.source_variant_code || entry.sku_id || null,
            sku_id: entry.sku_id || null,
            item_name: entry.item_name || 'Unknown item',
            size: entry.size || null,
            category_id: entry.category_id || getSkuDirectoryIdentity(entry.source_variant_code || entry.sku_id, brandRows, categoryRows).categoryId || null,
            area_type: 'SALES',
            group_code: getLocationStorageGroup(entry.location) || null,
            source_location_label: getLocationLabel(entry.location),
            qty_in_area: qty,
            status: 'WAITING',
          }))
        }

        return [{
          source_warehouse_storage_id: null,
          source_pl_packing_item_id: row.item.id || null,
          source_variant_code: getQueueItemSku(row.item) || null,
          sku_id: getQueueItemSku(row.item) || null,
          item_name: getQueueItemName(row.item),
          size: row.item.size_label || null,
          category_id: row.item.category_id || getSkuDirectoryIdentity(getQueueItemSku(row.item), brandRows, categoryRows).categoryId || null,
          area_type: 'SALES',
          group_code: normalizeFilterValue(row.queueEntry.storing_type) || null,
          source_location_label: `Storage Queue / ${getQueueKoliLabel(row.queueEntry)}`,
          qty_in_area: row.maxQty,
          status: 'WAITING',
        }]
      })

      if (payload.length === 0) {
        setTemporarySelectionError('Select at least one item with available stock.')
        return
      }

      const createdBy = await getCurrentUserEmail()
      const { data, error: insertError } = await supabase
        .from('warehouse_temporary_sales_items')
        .insert(payload.map((entry) => ({ ...entry, created_by: createdBy })))
        .select(TEMPORARY_SALES_SELECT_COLUMNS)

      if (insertError) {
        setTemporarySelectionError(insertError.code === '23505' ? 'Some selected items are already in Temp. Sales Area.' : insertError.message)
        return
      }

      setTemporarySalesRows((current) => [...(data || []), ...current])
      setSelectedTemporarySourceIds([])
      setSelectedCategoryRowIds([])
      setSelectedQueueKeys([])
      setTemporaryAreaMode('temporary-sales')
      setActiveListMode('temporary-sales')
      closeTemporarySelectionModal()
      setSuccess(`${payload.length} item row(s) added to Temp. Sales Area as Waiting.`)
    } catch (caughtError) {
      setTemporarySelectionError(caughtError?.message || 'Could not add items to Temp. Sales Area.')
    } finally {
      setCreatingTemporaryChecklist(false)
    }
  }

  function openTemporaryDestinationModal(source) {
    if (source === 'queue' && selectedQueueEntries.some((entry) => normalizeFilterValue(entry.storing_type) === 'ARKLINE')) return
    const rows = source === 'queue'
      ? selectedQueueEntries.flatMap((entry) => (entry.items || [])
        .filter((item) => Number(item.qty || 0) > 0)
        .map((item) => ({
          key: `queue:${item.id}`,
          source: 'queue',
          item,
          queueEntry: entry,
          maxQty: Number(item.qty || 0),
          label: `${getQueueItemSku(item) ? `${getQueueItemSku(item)} | ` : ''}${getQueueItemName(item)}`,
          detail: `${getQueueKoliLabel(entry)} / Size ${item.size_label || '-'}`,
        })))
      : aggregateStorageDisplayRows(
        storageRows.filter((entry) => selectedTemporarySourceIdSet.has(String(entry.id)))
      ).filter((entry) => Number(entry.qty || 0) > 0).map((entry) => ({
        key: `stock:${entry.aggregateKey}`,
        source: 'stock',
        sourceEntries: entry.sourceEntries,
        maxQty: Number(entry.qty || 0),
        label: getStorageItemDisplayName(entry),
        detail: `${getLocationLabel(entry.location)} / Size ${entry.size || '-'}`,
      }))

    if (rows.length === 0) return
    setTemporarySelectionRows(rows)
    setTemporarySelectionQtys(source === 'queue'
      ? Object.fromEntries(rows.map((row) => [row.key, String(row.maxQty)]))
      : {})
    setTemporarySelectionError('')
    setTemporaryDestinationModal(source)
    setError('')
    setSuccess('')
  }

  function closeTemporarySelectionModal() {
    setTemporaryDestinationModal(null)
    setTemporarySelectionRows([])
    setTemporarySelectionQtys({})
    setTemporarySelectionError('')
  }

  function useAllTemporarySelection() {
    setTemporarySelectionQtys(Object.fromEntries(temporarySelectionRows.map((row) => [row.key, String(row.maxQty)])))
    setTemporarySelectionError('')
  }

  async function handleTemporaryMoveOut(entry) {
    if (!entry || normalizeFilterValue(entry.status) !== 'WAITING') return

    const movedQty = Number(entry.qty_in_area || 0)
    if (movedQty <= 0) return

    setMovingTemporarySales(true)
    try {
      setError('')
      setSuccess('')
      const createdBy = await getCurrentUserEmail()
      const sourceStorage = storageEntries.find((row) => String(row.id) === String(entry.source_warehouse_storage_id))
      const sourceLabel = sourceStorage?.location ? getLocationLabel(sourceStorage.location) : entry.source_location_label || 'Storage'

      if (sourceStorage && Number(sourceStorage.qty || 0) < movedQty) {
        setError('The available storage quantity is lower than the Temporary Sales quantity.')
        return
      }

    if (sourceStorage) {
      const remainingQty = Number(sourceStorage.qty || 0) - movedQty
      const keepEmptyArklineShelf = remainingQty === 0 && isArklineShelvingLocation(sourceStorage.location)
      const { error: storageError } = remainingQty === 0 && !keepEmptyArklineShelf
        ? await supabase.from('warehouse_storage').delete().eq('id', sourceStorage.id)
        : await supabase.from('warehouse_storage').update({ qty: remainingQty, updated_by: createdBy }).eq('id', sourceStorage.id)

      if (storageError) {
        setError(storageError.message)
        return
      }

      setStorageEntries((current) => remainingQty === 0 && !keepEmptyArklineShelf
        ? current.filter((row) => String(row.id) !== String(sourceStorage.id))
        : current.map((row) => String(row.id) === String(sourceStorage.id) ? { ...row, qty: remainingQty } : row))
    }

    const { error: movementError } = await supabase.from('warehouse_storage_movements').insert({
      warehouse_storage_id: sourceStorage?.id || null,
      temporary_sales_item_id: entry.id,
      movement_type: 'TEMPORARY_IN',
      qty: movedQty,
      from_location_label: sourceLabel,
      to_location_label: 'Temporary Sales Area',
      item_name: entry.item_name,
      size: entry.size || null,
      sku_id: entry.sku_id || null,
      created_by: createdBy,
    })

    if (movementError) {
      setError(movementError.message)
      return
    }

    if (entry.source_pl_packing_item_id) {
      const { error: queueStatusError } = await supabase
        .from('pl_packing_items')
        .update({ storage_status: 'released_without_stored' })
        .eq('id', entry.source_pl_packing_item_id)

      if (queueStatusError) {
        setError(queueStatusError.message)
        return
      }

      setStorageQueueRows((current) => current.filter((row) => String(row.id) !== String(entry.source_pl_packing_item_id)))
    }

    const { data: updatedRow, error: updateError } = await supabase
      .from('warehouse_temporary_sales_items')
      .update({
        status: 'IN_TEMPORARY_AREA',
        entered_at: new Date().toISOString(),
        due_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', entry.id)
      .select(TEMPORARY_SALES_SELECT_COLUMNS)
      .single()

    if (updateError) {
      setError(updateError.message)
      return
    }

      setTemporarySalesRows((current) => current.map((row) => String(row.id) === String(entry.id) ? updatedRow : row))
      setStorageMovementRows((current) => [{
        warehouse_storage_id: sourceStorage?.id || null,
        temporary_sales_item_id: entry.id,
        movement_type: 'TEMPORARY_IN',
        qty: movedQty,
        from_location_label: sourceLabel,
        to_location_label: 'Temporary Sales Area',
        item_name: entry.item_name,
        size: entry.size || null,
        sku_id: entry.sku_id || null,
        created_by: createdBy,
        id: `local-${Date.now()}`,
        created_at: new Date().toISOString(),
      }, ...current])
      setTemporaryMoveConfirmEntry(null)
      setSuccess('Item moved to Temporary Sales Area.')
    } finally {
      setMovingTemporarySales(false)
    }
  }

  function openTemporaryMoveConfirm(entry) {
    if (!entry || normalizeFilterValue(entry.status) !== 'WAITING') return
    setTemporaryMoveConfirmEntry(entry)
    setError('')
  }

  async function handleTemporaryNotRequired(entry) {
    if (!entry || normalizeFilterValue(entry.status) !== 'WAITING') return

    const { data: updatedRow, error: updateError } = await supabase
      .from('warehouse_temporary_sales_items')
      .update({ status: 'NOT_REQUIRED', updated_at: new Date().toISOString() })
      .eq('id', entry.id)
      .select(TEMPORARY_SALES_SELECT_COLUMNS)
      .single()

    if (updateError) {
      setError(updateError.message)
      return
    }

    setTemporarySalesRows((current) => current.map((row) => String(row.id) === String(entry.id) ? updatedRow : row))
    setSuccess('Item marked as Not Required. Storage quantity remains unchanged.')
  }

  function toggleTemporarySalesSelection(id, checked) {
    const normalizedId = String(id || '').trim()
    if (!normalizedId) return
    const row = temporarySalesRows.find((entry) => String(entry.id) === normalizedId)
    if (normalizeFilterValue(row?.status) !== 'IN_TEMPORARY_AREA') return

    setSelectedTemporarySalesIds((current) => {
      const next = new Set(current.map((value) => String(value)))
      if (checked) next.add(normalizedId)
      else next.delete(normalizedId)
      return Array.from(next)
    })
  }

  function toggleVisibleQueueSelection(checked) {
    setSelectedQueueKeys((current) => {
      const currentSet = new Set(current.map((value) => String(value)))

      visibleQueueKeys.forEach((key) => {
        if (checked) {
          currentSet.add(key)
        } else {
          currentSet.delete(key)
        }
      })

      return Array.from(currentSet)
    })
  }

  function clearRejectFilters() {
    setProductSearch('')
    setRejectPage(1)
  }

  function toggleRejectKoliSelection(koliNumber, checked) {
    const normalizedKoliNumber = normalizeFilterValue(koliNumber)
    if (!normalizedKoliNumber) return

    setSelectedRejectKoliNumbers((current) => {
      const currentSet = new Set(current.map((value) => normalizeFilterValue(value)).filter(Boolean))

      if (checked) {
        currentSet.add(normalizedKoliNumber)
      } else {
        currentSet.delete(normalizedKoliNumber)
      }

      return Array.from(currentSet)
    })
  }

  function toggleVisibleRejectKoliSelection(checked) {
    setSelectedRejectKoliNumbers((current) => {
      const currentSet = new Set(current.map((value) => normalizeFilterValue(value)).filter(Boolean))

      visibleRejectKoliNumbers.forEach((koliNumber) => {
        if (checked) {
          currentSet.add(koliNumber)
        } else {
          currentSet.delete(koliNumber)
        }
      })

      return Array.from(currentSet)
    })
  }

  function toggleRejectKoliExpanded(koliNumber) {
    const normalizedKoliNumber = normalizeFilterValue(koliNumber)
    if (!normalizedKoliNumber) return

    setExpandedRejectKoliNumbers((current) => {
      const currentSet = new Set(current.map((value) => normalizeFilterValue(value)).filter(Boolean))

      if (currentSet.has(normalizedKoliNumber)) {
        currentSet.delete(normalizedKoliNumber)
      } else {
        currentSet.add(normalizedKoliNumber)
      }

      return Array.from(currentSet)
    })
  }

  function clearFilters() {
    setSelectedTemporarySourceIds([])
    setSelectedCategoryRowIds([])
    setFilters({
      locationType: '',
      groupCode: lockedStorageGroup,
      locationId: '',
      locationCode: '',
      locationName: '',
      subLocation: '',
      size: '',
      categoryId: '',
      subCategoryId: '',
      itemTypeId: '',
      uncategorized: false,
    })
    setProductSearch('')
    setQueueFilters({
      group: lockedStorageGroup,
      grn: '',
    })
    setStockPage(1)
    setQueuePage(1)
    setRejectPage(1)
  }

  function getDisplayNameByEmail(email) {
    const normalizedEmail = String(email || '').trim().toLowerCase()

    if (!normalizedEmail) {
      return '-'
    }

    return userProfilesByEmail[normalizedEmail] || normalizedEmail
  }

  function formatDateTime(value) {
    if (!value) {
      return '-'
    }

    return new Date(value).toLocaleString()
  }

  function updateWithoutScrollJump(callback) {
    const scrollX = window.scrollX
    const scrollY = window.scrollY

    callback()
    window.requestAnimationFrame(() => window.scrollTo(scrollX, scrollY))
  }

  function handleTakenItemRankingClick(itemName) {
    const nextSearch = String(itemName || '').toUpperCase()

    updateWithoutScrollJump(() => {
      setProductSearch((currentSearch) =>
        normalizeFilterValue(currentSearch) === normalizeFilterValue(nextSearch) ? '' : nextSearch
      )
    })
  }

  function handlePickerRankingClick(pickerName) {
    const nextPicker = String(pickerName || '')

    updateWithoutScrollJump(() => {
      setHistoryPickerFilter((currentPicker) =>
        normalizeFilterValue(currentPicker) === normalizeFilterValue(nextPicker) ? '' : nextPicker
      )
    })
  }

  function renderHistoryRankingPanel() {
    return (
      <div style={styles.historyRankingGrid}>
        <div style={{ ...styles.rankingCard, ...styles.itemRankingCard }}>
          <div style={styles.rankingHeader}>
            <span style={styles.kpiValueLabel}>Most Taken Item</span>
            <strong style={styles.rankingBadgeText}>Top 5</strong>
          </div>
          <div style={styles.rankingList}>
            {topTakenItems.length > 0 ? topTakenItems.map((item, index) => (
              <button
                key={item.itemName}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleTakenItemRankingClick(item.itemName)}
                style={{
                  ...styles.rankingRow,
                  ...(normalizeFilterValue(productSearch) === normalizeFilterValue(item.itemName) ? styles.rankingRowActive : {}),
                }}
              >
                <span style={styles.rankNumber}>{index + 1}</span>
                <span style={styles.rankingCopy}>
                  <strong style={styles.rankingName}>{item.itemName}</strong>
                  <small style={styles.rankingMeta}>{item.qty} qty across {item.count} pick(s)</small>
                </span>
              </button>
            )) : (
              <p style={styles.rankingEmpty}>No pick data yet.</p>
            )}
          </div>
        </div>

        <div style={{ ...styles.rankingCard, ...styles.pickerRankingCard }}>
          <div style={styles.rankingHeader}>
            <span style={styles.kpiValueLabel}>Top Picker</span>
            <strong style={styles.rankingBadgeText}>Top 5</strong>
          </div>
          <div style={styles.rankingList}>
            {topPickers.length > 0 ? topPickers.map((picker, index) => (
              <button
                key={picker.picker}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handlePickerRankingClick(picker.picker)}
                style={{
                  ...styles.rankingRow,
                  ...(normalizeFilterValue(historyPickerFilter) === normalizeFilterValue(picker.picker) ? styles.rankingRowActive : {}),
                }}
              >
                <span style={styles.rankNumber}>{index + 1}</span>
                <span style={styles.rankingCopy}>
                  <strong style={styles.rankingName}>{picker.picker}</strong>
                  <small style={styles.rankingMeta}>{picker.count} pick(s), {picker.qty} qty</small>
                </span>
              </button>
            )) : (
              <p style={styles.rankingEmpty}>No picker data yet.</p>
            )}
          </div>
        </div>
      </div>
    )
  }

  function buildRejectFormFromRow(row = {}) {
    return {
      koliMode: 'existing',
      koliNumber: String(row.koli_number || '').trim().toUpperCase(),
      productName: String(row.product_name || ''),
      size: String(row.size || ''),
      categoryId: row.category_id ? String(row.category_id) : '',
      subCategoryId: row.sub_category_id ? String(row.sub_category_id) : '',
      itemTypeId: row.item_type_id ? String(row.item_type_id) : '',
      qty: row.qty ? String(row.qty) : '',
      grade: REJECT_GRADES.includes(normalizeFilterValue(row.grade)) ? normalizeFilterValue(row.grade) : 'B',
      rejectNote: String(row.reject_note || ''),
    }
  }

  function openRejectModal(row = null) {
    if (row?.delivery_return_item_id) return
    if (row && !canEditRejectStorage) return
    if (!row && !canAddRejectStorage) return
    setRejectModalEntry(row)
    setRejectForm(row ? buildRejectFormFromRow(row) : createEmptyRejectForm())
    setRejectModalError('')
    setIsRejectModalOpen(true)
    setError('')
    setSuccess('')
  }

  function closeRejectModal() {
    setIsRejectModalOpen(false)
    setRejectModalEntry(null)
    setRejectForm(createEmptyRejectForm())
    setRejectModalError('')
  }

  function handleRejectFormChange(event) {
    const { name, value } = event.target

    if (name === 'koliMode') {
      setRejectForm((prev) => ({
        ...prev,
        koliMode: value,
        koliNumber: value === 'new' ? '' : prev.koliNumber,
      }))
      return
    }

    if (name === 'categoryId') {
      setRejectForm((prev) => ({
        ...prev,
        categoryId: value,
        subCategoryId: '',
        itemTypeId: '',
      }))
      return
    }

    if (name === 'subCategoryId') {
      setRejectForm((prev) => ({
        ...prev,
        subCategoryId: value,
        itemTypeId: '',
      }))
      return
    }

    setRejectForm((prev) => ({
      ...prev,
      [name]: name === 'grade'
        ? normalizeFilterValue(value)
        : name === 'productName' || name === 'size'
          ? uppercaseInputValue(value)
          : value,
    }))
  }

  async function handleRejectSubmit(event) {
    event.preventDefault()
    if (savingReject) return
    if (rejectModalEntry && normalizeRejectStatus(rejectModalEntry.status) !== 'DRAFT') {
      setRejectModalError('Posted reject koli cannot be edited.')
      return
    }

    const productName = String(rejectForm.productName || '').trim()
    const size = String(rejectForm.size || '').trim()
    const qty = Number(rejectForm.qty || 0)
    const grade = normalizeFilterValue(rejectForm.grade)
    const shouldUseExistingKoli = !rejectModalEntry && rejectForm.koliMode === 'existing'
    const existingKoliNumber = normalizeFilterValue(rejectForm.koliNumber)
    const itemTypeRequired = rejectItemTypeOptions.length > 0

    if (!productName || !size || !rejectForm.categoryId || !rejectForm.subCategoryId || (itemTypeRequired && !rejectForm.itemTypeId) || !qty || qty <= 0 || !REJECT_GRADES.includes(grade)) {
      setRejectModalError(`Please complete product, size, category, sub category${itemTypeRequired ? ', item type' : ''}, qty, and grade.`)
      return
    }

    if (shouldUseExistingKoli && !existingKoliNumber) {
      setRejectModalError('Please choose an existing draft koli number.')
      return
    }

    setSavingReject(true)
    setRejectModalError('')

    try {
      const currentEmail = await getCurrentUserEmail()
      const payload = {
        product_name: productName.toUpperCase(),
        size: size.toUpperCase(),
        category_id: Number(rejectForm.categoryId),
        sub_category_id: Number(rejectForm.subCategoryId),
        item_type_id: rejectForm.itemTypeId ? Number(rejectForm.itemTypeId) : null,
        qty,
        grade,
        reject_note: String(rejectForm.rejectNote || '').trim(),
        updated_by: currentEmail,
        updated_at: new Date().toISOString(),
      }

      if (rejectModalEntry?.id) {
        const { data, error: updateError } = await supabase
          .from('warehouse_reject_storage')
          .update(payload)
          .eq('id', rejectModalEntry.id)
          .eq('status', 'DRAFT')
          .select(REJECT_STORAGE_SELECT_COLUMNS)
          .single()

        if (updateError) {
          throw updateError
        }

        setRejectStorageRows((currentRows) => currentRows.map((row) => (String(row.id) === String(data.id) ? data : row)))
        setSuccess('Reject koli updated successfully.')
      } else {
        const { data, error: insertError } = await supabase
          .from('warehouse_reject_storage')
          .insert([{ ...payload, ...(shouldUseExistingKoli ? { koli_number: existingKoliNumber } : {}), created_by: currentEmail }])
          .select(REJECT_STORAGE_SELECT_COLUMNS)
          .single()

        if (insertError) {
          throw insertError
        }

        setRejectStorageRows((currentRows) => [data, ...currentRows])
        setSuccess(`Reject koli ${data.koli_number} added successfully.`)
      }

      closeRejectModal()
    } catch (submitError) {
      setRejectModalError(
        isSchemaColumnError(submitError)
          ? getRejectStorageSchemaMessage(submitError)
          : submitError.message || 'Failed to save reject koli.'
      )
    } finally {
      setSavingReject(false)
    }
  }

  function openRejectDeleteConfirmation(entry) {
    if (!canDeleteRejectStorageEntry(entry)) return
    setRejectDeleteEntry(entry)
    setRejectDeleteError('')
  }

  function closeRejectDeleteConfirmation() {
    if (deletingReject) return
    setRejectDeleteEntry(null)
    setRejectDeleteError('')
  }

  async function handleRejectDelete() {
    const entry = rejectDeleteEntry
    if (!entry?.id || deletingReject || !canDeleteRejectStorageEntry(entry)) return

    setDeletingReject(true)
    setRejectDeleteError('')

    try {
      const { data, error: deleteError } = await supabase
        .from('warehouse_reject_storage')
        .delete()
        .eq('id', entry.id)
        .eq('status', 'DRAFT')
        .select('id')

      if (deleteError) throw deleteError
      if (data?.length !== 1) {
        throw new Error('This reject item is no longer a draft. Refresh and try again.')
      }

      const koliNumber = normalizeFilterValue(entry.koli_number)
      const hasRemainingItems = rejectStorageRows.some(
        (row) => String(row.id) !== String(entry.id) && normalizeFilterValue(row.koli_number) === koliNumber
      )

      setRejectStorageRows((currentRows) => currentRows.filter((row) => String(row.id) !== String(entry.id)))
      setSelectedRejectKoliNumbers((current) => current.filter((value) => normalizeFilterValue(value) !== koliNumber))
      if (!hasRemainingItems) {
        setExpandedRejectKoliNumbers((current) => current.filter((value) => normalizeFilterValue(value) !== koliNumber))
      }
      setRejectDeleteEntry(null)
      setError('')
      setSuccess('Draft reject item deleted.')
    } catch (deleteError) {
      setRejectDeleteError(deleteError.message || 'Failed to delete draft reject item.')
    } finally {
      setDeletingReject(false)
    }
  }

  async function handleRejectPost(koliNumbers) {
    const targetKoliNumbers = (Array.isArray(koliNumbers) ? koliNumbers : [koliNumbers])
      .map((value) => normalizeFilterValue(value?.koliNumber || value?.koli_number || value))
      .filter(Boolean)

    if (!canEditRejectStorage || targetKoliNumbers.length === 0) return

    setSavingReject(true)
    setError('')
    setSuccess('')

    try {
      const currentEmail = await getCurrentUserEmail()
      const postedAt = new Date().toISOString()
      const { data, error: postError } = await supabase
        .from('warehouse_reject_storage')
        .update({
          status: 'POSTED',
          posted_at: postedAt,
          posted_by: currentEmail,
          updated_at: postedAt,
          updated_by: currentEmail,
        })
        .in('koli_number', targetKoliNumbers)
        .eq('status', 'DRAFT')
        .select(REJECT_STORAGE_SELECT_COLUMNS)

      if (postError) {
        throw postError
      }

      const updatedRowsById = new Map((data || []).map((entry) => [String(entry.id), entry]))
      setRejectStorageRows((currentRows) => currentRows.map((entry) => updatedRowsById.get(String(entry.id)) || entry))
      setSelectedRejectKoliNumbers([])
      setSuccess(`${targetKoliNumbers.length} reject koli posted successfully.`)
    } catch (postError) {
      setError(
        isSchemaColumnError(postError)
          ? getRejectStorageSchemaMessage(postError)
          : postError.message || 'Failed to post reject koli.'
      )
    } finally {
      setSavingReject(false)
    }
  }

  function handleSelectedRejectPost() {
    if (!canPostSelectedRejectKoli || savingReject) return

    handleRejectPost(selectedRejectKoliGroups.map((group) => group.koliNumber))
  }

  function handleRejectPrintSelected() {
    if (!canPrintSelectedRejectKoli || typeof window === 'undefined') return

    const printedAt = new Date().toLocaleString('en-GB')
    const sections = selectedRejectKoliGroups.map((group) => {
      const rows = group.rows.map((entry) => {
        const categoryLabel = getRejectCategoryLabel(entry, categoryById)

        return `
          <tr>
            <td>${escapeHtml(entry.product_name || '-')}</td>
            <td>${escapeHtml(entry.size || '-')}</td>
            <td>${escapeHtml(categoryLabel || '-')}</td>
            <td>${escapeHtml(entry.grade || '-')}</td>
            <td class="number">${Number(entry.available_qty || 0)}</td>
            <td>${escapeHtml(entry.reject_note || '-')}</td>
          </tr>
        `
      }).join('')

      return `
        <section class="koli">
          <header>
            <div>
              <span>Reject Koli</span>
              <h1>${escapeHtml(group.koliNumber)}</h1>
            </div>
            <strong>${group.totalQty} pcs</strong>
          </header>
          <table>
            <thead>
              <tr>
                <th class="product">Product</th>
                <th>Size</th>
                <th>Category</th>
                <th>Grade</th>
                <th>Available Qty</th>
                <th>Reject Note</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </section>
      `
    }).join('')

    const printWindow = window.open('', '_blank', 'width=900,height=700')
    if (!printWindow) {
      setError('Print window was blocked by the browser.')
      return
    }

    printWindow.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>Reject Storage Print</title>
          <style>
            * { box-sizing: border-box; }
            body { margin: 24px; color: #111827; font-family: Arial, sans-serif; }
            .print-meta { margin-bottom: 18px; color: #64748b; font-size: 12px; font-weight: 700; }
            .koli { page-break-after: always; border: 1px solid #dbe4ef; border-radius: 12px; padding: 18px; }
            .koli:last-child { page-break-after: auto; }
            header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 16px; }
            span { display: block; color: #64748b; font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
            h1 { margin: 4px 0 0; font-size: 34px; line-height: 1; }
            strong { font-size: 24px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { padding: 10px; border-bottom: 1px solid #e5e7eb; text-align: left; vertical-align: top; font-size: 12px; }
            th { background: #f8fafc; font-weight: 800; }
            .product { width: 42%; }
            .number { text-align: right; font-weight: 800; }
          </style>
        </head>
        <body>
          <div class="print-meta">Printed ${escapeHtml(printedAt)}</div>
          ${sections}
        </body>
      </html>
    `)
    printWindow.document.close()
    printWindow.focus()
    printWindow.print()
  }

  function openRegisterModal() {
    if (!canRegisterStorageItem) return
    const savedContext = lastRegisterLocationContext
    const nextGroup = lockedStorageGroup || savedContext.group || ''

    setRegisterGroup(nextGroup)
    setRegisterForm({
      locationType: savedContext.locationType || '',
      locationId: savedContext.locationId || '',
      locationCode: savedContext.locationCode || '',
      subLocation: savedContext.subLocation || '',
      skuId: '',
      itemName: '',
      size: '',
      qty: '',
      notes: '',
    })
    setIsRegisterLocationCodeMenuOpen(false)
    setIsRegisterArklineProductMenuOpen(false)
    setIsRegisterModalOpen(true)
    setError('')
    setSuccess('')
  }

  function closeRegisterModal() {
    setIsRegisterModalOpen(false)
    setRegisterGroup('')
    setRegisterForm({
      locationType: '',
      locationId: '',
      locationCode: '',
      subLocation: '',
      skuId: '',
      itemName: '',
      size: '',
      qty: '',
      notes: '',
    })
    setIsRegisterLocationCodeMenuOpen(false)
    setIsRegisterArklineProductMenuOpen(false)
  }

  function openSelectedQueueModal() {
    if (!canStoreQueueItem) return

    if (selectedQueueEntries.length === 0) {
      setError('Select at least one storage queue koli first.')
      return
    }

    const selectedGroups = new Set(
      selectedQueueEntries.map((entry) => normalizeFilterValue(entry.storing_type)).filter(Boolean)
    )

    if (selectedGroups.size > 1) {
      setError('Select koli from one storage group at a time.')
      return
    }

    if (new Set(selectedQueueEntries.map((entry) => entry.package_type || 'PL')).size > 1) {
      setError('Select one queue source type at a time.')
      return
    }

    if (selectedQueueEntries[0]?.package_type === 'ARKLINE_REJECT' && selectedQueueEntries.length > 1) {
      setError('Store one reject koli, product and size at a time.')
      return
    }

    if (['ARKLINE_QC', 'ARKLINE_RE_QC', 'ARKLINE_PO_RECEIPT'].includes(selectedQueueEntries[0]?.package_type) && selectedQueueEntries.length > 1) {
      setError('Store one Arkline PO product and size at a time so its quantity can be allocated precisely.')
      return
    }

    setQueueModalEntry(selectedQueueEntries[0])
    setQueueModalEntries(selectedQueueEntries)
    setQueueForm({
      locationType: 'PALLET',
      locationId: '',
      locationCode: '',
      subLocation: '',
      notes: '',
      storeQty: ['ARKLINE_PO_RECEIPT', 'ARKLINE_REJECT', 'ARKLINE_QC', 'ARKLINE_RE_QC'].includes(selectedQueueEntries[0]?.package_type) ? String(selectedQueueEntries[0].totalQty || '') : '',
      rackLocationId: '',
    })
    setQueueModalError('')
    setError('')
    setSuccess('')
  }

  function closeQueueModal() {
    setQueueModalEntry(null)
    setQueueModalEntries([])
    setQueueModalError('')
    setQueueForm({
      locationType: 'PALLET',
      locationId: '',
      locationCode: '',
      subLocation: '',
      notes: '',
      storeQty: '',
    })
  }

  function getSuggestedPutawayForm(entry) {
    const group = normalizeFilterValue(entry.group_code)
    const sku = normalizeStorageSku(entry.sku_id || entry.source_variant_code)
    const size = normalizeSizeValue(entry.size)
    const matchingStock = group === 'ARKLINE' || !sku ? null : storageRows
      .filter((row) => (
        Number(row.qty || 0) > 0 &&
        normalizeFilterValue(row.location?.location_type) === 'SHELVING' &&
        row.location?.is_picking_shelf !== false &&
        getLocationStorageGroup(row.location) === group &&
        normalizeStorageSku(row.sku_id) === sku &&
        normalizeSizeValue(row.size) === size
      ))
      .sort((left, right) => Number(right.qty || 0) - Number(left.qty || 0))[0]
    const recommendedLocation = matchingStock?.location
    return {
      locationId: recommendedLocation ? String(recommendedLocation.location_id) : '',
      locationCode: recommendedLocation?.location_code || '',
      subLocation: recommendedLocation?.sub_location || '',
    }
  }

  function closePutawayModal() {
    if (storingPutaway) return
    setPutawayModalEntries([])
    setPutawayForm({ locationId: '', locationCode: '', subLocation: '' })
    setPutawayError('')
  }

  function openSelectedPutawayModal() {
    if (!selectedPutawayEntries.length || !storageAccess.shelvingQueueEdit) return
    const group = normalizeFilterValue(selectedPutawayEntries[0].group_code)
    if (selectedPutawayEntries.some((entry) => normalizeFilterValue(entry.group_code) !== group)) {
      setError('Only items from the same group can be stored together.')
      return
    }
    setPutawayModalEntries(selectedPutawayEntries)
    const sameProduct = selectedPutawayEntries.every((entry) =>
      normalizeStorageSku(entry.sku_id || entry.source_variant_code) === normalizeStorageSku(selectedPutawayEntries[0].sku_id || selectedPutawayEntries[0].source_variant_code) &&
      normalizeSizeValue(entry.size) === normalizeSizeValue(selectedPutawayEntries[0].size))
    const suggested = sameProduct ? getSuggestedPutawayForm(selectedPutawayEntries[0]) : null
    setPutawayForm({ locationId: suggested?.locationId || '', locationCode: suggested?.locationCode || '', subLocation: suggested?.subLocation || '' })
    setPutawayError('')
    setError('')
    setSuccess('')
  }

  function handlePutawayLocationChange(event) {
    const { name, value } = event.target
    setPutawayForm((current) => ({
      ...current,
      [name]: value,
      ...(name === 'locationId' ? { locationCode: '', subLocation: '' } : {}),
      ...(name === 'locationCode' ? { subLocation: '' } : {}),
    }))
  }

  async function handlePutawaySubmit(event) {
    event.preventDefault()
    if (!putawayModalEntries.length || !storageAccess.shelvingQueueEdit || storingPutaway) return
    const selectedLocation = putawayLocationOptions.selectedLocation
    if (!selectedLocation) {
      setPutawayError('Choose a complete shelving location for the selected items.')
      return
    }

    setStoringPutaway(true)
    setPutawayError('')
    let currentItem = null
    try {
      const storedBy = await getCurrentUserEmail()
      let workingStorageEntries = storageEntries
      for (const entry of putawayModalEntries) {
        const location = selectedLocation
        currentItem = getStorageItemDisplayName(entry)
        const itemName = entry.item_name || '-'
        const itemSize = normalizeSizeValue(entry.size) || null
        const itemSku = entry.sku_id || null
        const existingRow = workingStorageEntries.find((row) => (
          String(row.rack_location_id) === String(location.id) &&
          normalizeFilterValue(row.sku_id) === normalizeFilterValue(itemSku) &&
          normalizeFilterValue(row.item_name) === normalizeFilterValue(itemName) &&
          normalizeSizeValue(row.size) === normalizeSizeValue(itemSize)
        ))
        const storageResult = existingRow
          ? await supabase.from('warehouse_storage').update({
            qty: Number(existingRow.qty || 0) + Number(entry.qty || 0),
            updated_by: storedBy,
            updated_at: new Date().toISOString(),
          }).eq('id', existingRow.id).select(WAREHOUSE_STORAGE_SELECT_COLUMNS).single()
          : await supabase.from('warehouse_storage').insert({
            rack_location_id: location.id,
            source_pl_packing_item_id: entry.source_pl_packing_item_id || null,
            source_variant_code: itemSku,
            sku_id: itemSku,
            item_name: itemName,
            size: itemSize,
            qty: Number(entry.qty || 0),
            notes: 'Stored from Shelving Queue',
            updated_by: storedBy,
          }).select(WAREHOUSE_STORAGE_SELECT_COLUMNS).single()
        if (storageResult.error) throw storageResult.error
        const storedRow = storageResult.data

        const { error: movementError } = await supabase.from('warehouse_storage_movements').insert({
          warehouse_storage_id: storedRow?.id || null,
          movement_type: 'PUTAWAY_IN',
          qty: Number(entry.qty || 0),
          from_location_label: entry.source_location_label || 'Restock overage',
          to_location_label: getLocationLabel(location),
          item_name: itemName,
          size: itemSize,
          sku_id: itemSku,
          created_by: storedBy,
        })
        if (movementError) throw movementError

        const { data: updatedPutaway, error: putawayUpdateError } = await supabase
          .from('warehouse_shelving_queue')
          .update({
            status: 'STORED',
            target_rack_location_id: location.id,
            stored_at: new Date().toISOString(),
            stored_by: storedBy,
            notes: entry.notes || null,
          })
          .eq('id', entry.id)
          .select(PUTAWAY_QUEUE_SELECT_COLUMNS)
          .single()
        if (putawayUpdateError) throw putawayUpdateError

        workingStorageEntries = mergeWarehouseStorageRows(workingStorageEntries, storedRow ? [storedRow] : [])
        setStorageEntries((currentRows) => mergeWarehouseStorageRows(currentRows, storedRow ? [storedRow] : []))
        setPutawayQueueRows((currentRows) => currentRows.map((row) => (
          String(row.id) === String(updatedPutaway.id) ? updatedPutaway : row
        )))
        setStorageMovementRows((currentRows) => [{
          id: `local-putaway-${entry.id}`,
          warehouse_storage_id: storedRow?.id || null,
          movement_type: 'PUTAWAY_IN',
          qty: Number(entry.qty || 0),
          from_location_label: entry.source_location_label || 'Restock overage',
          to_location_label: getLocationLabel(location),
          item_name: itemName,
          size: itemSize,
          sku_id: itemSku,
          created_by: storedBy,
          created_at: new Date().toISOString(),
        }, ...currentRows])
        setSelectedPutawayIds((current) => current.filter((id) => id !== String(entry.id)))
        setPutawayModalEntries((current) => current.filter((row) => String(row.id) !== String(entry.id)))
      }
      setSuccess(`${putawayModalEntries.length} shelving queue item(s) stored successfully.`)
      setPutawayModalEntries([])
      setPutawayForm({ locationId: '', locationCode: '', subLocation: '' })
    } catch (storeError) {
      setPutawayError(`Could not store ${currentItem || 'the selected items'}: ${storeError.message}`)
    } finally {
      setStoringPutaway(false)
    }
  }

  function openTemporaryStoreModal() {
    if (!canStoreQueueItem || selectedTemporarySalesIds.length === 0) return

    const rows = filteredTemporarySalesRows.filter((row) => selectedTemporarySalesIds.includes(String(row.id)))
    const rowGroups = Array.from(new Set(rows.map((row) => normalizeFilterValue(row.group_code || 'MOB')).filter(Boolean)))
    const initialGroup = rowGroups.length === 1 && TEMPORARY_SALES_GROUP_FILTERS.includes(rowGroups[0])
      ? rowGroups[0]
      : TEMPORARY_SALES_GROUP_FILTERS.includes(normalizeFilterValue(temporarySalesGroup))
        ? normalizeFilterValue(temporarySalesGroup)
        : ''
    setTemporaryStoreModalRows(rows)
    setTemporaryStoreGroup(initialGroup)
    setTemporaryStoreQtys(Object.fromEntries(rows.map((row) => [String(row.id), ''])))
    setTemporaryStoreForm({ locationType: 'PALLET', locationId: '', locationCode: '', subLocation: '', notes: '' })
    setTemporaryStoreMode('COMPONENT')
    setTemporaryStoreBundleId('')
    setTemporaryStoreBundleSize('')
    setTemporaryStoreBundleQty('')
    setTemporaryStoreError('')
    setTemporaryStoreConfirmOpen(false)
  }

  function closeTemporaryStoreModal() {
    setTemporaryStoreModalRows([])
    setTemporaryStoreGroup('')
    setTemporaryStoreQtys({})
    setTemporaryStoreError('')
    setTemporaryStoreConfirmOpen(false)
    setTemporaryStoreMode('COMPONENT')
    setTemporaryStoreBundleId('')
    setTemporaryStoreBundleSize('')
    setTemporaryStoreBundleQty('')
  }

  function openTemporaryTakeOutModal(entry = null) {
    const rows = entry
      ? [entry]
      : temporarySalesRows.filter((row) => selectedTemporarySalesIds.includes(String(row.id)) && normalizeFilterValue(row.status) === 'IN_TEMPORARY_AREA')
    if (rows.length === 0) return
    setTemporaryTakeOutModalRows(rows)
    setTemporaryTakeOutQtys(Object.fromEntries(rows.map((row) => [String(row.id), ''])))
    setTemporaryTakeOutError('')
    setTemporaryTakeOutConfirmOpen(false)
  }

  function closeTemporaryTakeOutModal() {
    setTemporaryTakeOutModalRows([])
    setTemporaryTakeOutQtys({})
    setTemporaryTakeOutError('')
    setTemporaryTakeOutConfirmOpen(false)
  }

  async function handleTemporaryTakeOutSubmit(event) {
    event.preventDefault()
    const entries = temporaryTakeOutModalRows.map((row) => ({
      row,
      qty: Number(temporaryTakeOutQtys[String(row.id)] || 0),
    }))

    if (entries.length === 0 || entries.some(({ row, qty }) => qty <= 0 || qty > Number(row.qty_in_area || 0))) {
      setTemporaryTakeOutError('Take out quantity must be greater than 0 and cannot exceed the quantity in the temporary area.')
      return
    }

    setTemporaryTakeOutConfirmOpen(true)
  }

  function openTemporaryDiscrepancyModal(entry) {
    if (!entry || normalizeFilterValue(entry.area_type || 'SALES') !== 'SALES') return
    setTemporaryDiscrepancyEntry(entry)
    setTemporaryDiscrepancyQty('')
    setTemporaryDiscrepancyNotes('')
    setTemporaryDiscrepancyError('')
  }

  function closeTemporaryDiscrepancyModal() {
    setTemporaryDiscrepancyEntry(null)
    setTemporaryDiscrepancyQty('')
    setTemporaryDiscrepancyNotes('')
    setTemporaryDiscrepancyError('')
  }

  async function handleTemporaryDiscrepancySubmit(event) {
    event.preventDefault()
    if (!temporaryDiscrepancyEntry) return

    const systemQty = Number(temporaryDiscrepancyEntry.qty_in_area || 0)
    const actualQty = Number(temporaryDiscrepancyQty)
    if (!Number.isFinite(actualQty) || actualQty < 0 || !Number.isInteger(actualQty)) {
      setTemporaryDiscrepancyError('Actual quantity must be a whole number of 0 or more.')
      return
    }
    if (actualQty === systemQty) {
      setTemporaryDiscrepancyError('Actual quantity must be different from the system quantity.')
      return
    }

    setSavingTemporaryDiscrepancy(true)
    setTemporaryDiscrepancyError('')
    const varianceQty = actualQty - systemQty
    const createdBy = await getCurrentUserEmail()
    const movementType = varianceQty > 0 ? 'TEMPORARY_ADJUSTMENT_IN' : 'TEMPORARY_ADJUSTMENT_OUT'
    const { error: adjustmentError } = await supabase.from('warehouse_temporary_sales_adjustments').insert({
      temporary_sales_item_id: temporaryDiscrepancyEntry.id,
      system_qty: systemQty,
      actual_qty: actualQty,
      variance_qty: varianceQty,
      reason: temporaryDiscrepancyNotes.trim() || null,
      created_by: createdBy,
    })

    if (adjustmentError) {
      setTemporaryDiscrepancyError(adjustmentError.message)
      setSavingTemporaryDiscrepancy(false)
      return
    }

    const { error: movementError } = await supabase.from('warehouse_storage_movements').insert({
      warehouse_storage_id: null,
      temporary_sales_item_id: temporaryDiscrepancyEntry.id,
      movement_type: movementType,
      qty: Math.abs(varianceQty),
      from_location_label: varianceQty > 0 ? 'Physical count' : 'Temporary Sales Area',
      to_location_label: varianceQty > 0 ? 'Temporary Sales Area' : 'Physical count adjustment',
      item_name: temporaryDiscrepancyEntry.item_name,
      size: temporaryDiscrepancyEntry.size || null,
      sku_id: temporaryDiscrepancyEntry.sku_id || null,
      created_by: createdBy,
    })

    if (movementError) {
      setTemporaryDiscrepancyError(movementError.message)
      setSavingTemporaryDiscrepancy(false)
      return
    }

    const nextStatus = actualQty > 0 ? 'IN_TEMPORARY_AREA' : 'COMPLETED'
    const { data: updatedRow, error: updateError } = await supabase
      .from('warehouse_temporary_sales_items')
      .update({ qty_in_area: actualQty, status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', temporaryDiscrepancyEntry.id)
      .select(TEMPORARY_SALES_SELECT_COLUMNS)
      .single()

    if (updateError) {
      setTemporaryDiscrepancyError(updateError.message)
      setSavingTemporaryDiscrepancy(false)
      return
    }

    setTemporarySalesRows((current) => current.map((row) => String(row.id) === String(updatedRow.id) ? updatedRow : row))
    setStorageMovementRows((current) => [{
      id: `local-adjustment-${Date.now()}`,
      warehouse_storage_id: null,
      temporary_sales_item_id: temporaryDiscrepancyEntry.id,
      movement_type: movementType,
      qty: Math.abs(varianceQty),
      from_location_label: varianceQty > 0 ? 'Physical count' : 'Temporary Sales Area',
      to_location_label: varianceQty > 0 ? 'Temporary Sales Area' : 'Physical count adjustment',
      item_name: temporaryDiscrepancyEntry.item_name,
      size: temporaryDiscrepancyEntry.size || null,
      sku_id: temporaryDiscrepancyEntry.sku_id || null,
      created_by: createdBy,
      created_at: new Date().toISOString(),
    }, ...current])
    setSuccess(`Temporary quantity reconciled with a ${varianceQty > 0 ? '+' : ''}${varianceQty} adjustment.`)
    setSavingTemporaryDiscrepancy(false)
    closeTemporaryDiscrepancyModal()
  }

  async function handleConfirmedTemporaryTakeOut() {
    const entries = temporaryTakeOutModalRows.map((row) => ({
      row,
      qty: Number(temporaryTakeOutQtys[String(row.id)] || 0),
    }))
    if (entries.length === 0) return

    setTakingTemporarySales(true)
    setTemporaryTakeOutError('')
    const createdBy = await getCurrentUserEmail()
    const movementPayload = entries.map(({ row, qty }) => ({
      warehouse_storage_id: null,
      temporary_sales_item_id: row.id,
      movement_type: 'TAKE_OUT',
      qty,
      from_location_label: 'Temp. Retur Keeping',
      to_location_label: 'Sold / Taken Out',
      item_name: row.item_name,
      size: row.size || null,
      sku_id: row.sku_id || null,
      created_by: createdBy,
    }))
    const { error: movementError } = await supabase.from('warehouse_storage_movements').insert(movementPayload)

    if (movementError) {
      setTemporaryTakeOutError(movementError.message)
      setTakingTemporarySales(false)
      return
    }

    const updatedRows = []
    for (const { row, qty } of entries) {
      const remainingQty = Math.max(0, Number(row.qty_in_area || 0) - qty)
      const { data: updatedRow, error: updateError } = await supabase
        .from('warehouse_temporary_sales_items')
        .update({
          qty_in_area: remainingQty,
          status: remainingQty === 0 ? 'COMPLETED' : 'IN_TEMPORARY_AREA',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .select(TEMPORARY_SALES_SELECT_COLUMNS)
        .single()

      if (updateError) {
        setTemporaryTakeOutError(updateError.message)
        setTakingTemporarySales(false)
        return
      }
      updatedRows.push(updatedRow)
    }

    setTemporarySalesRows((current) => current.map((row) => updatedRows.find((next) => String(next.id) === String(row.id)) || row))
    setStorageMovementRows((current) => [
      ...movementPayload.map((row, index) => ({ ...row, id: `local-retur-out-${Date.now()}-${index}`, created_at: new Date().toISOString() })),
      ...current,
    ])
    setSelectedTemporarySalesIds((current) => current.filter((id) => !entries.some(({ row }) => String(row.id) === String(id))))
    setSuccess('Temporary Retur Keeping items taken out successfully.')
    setTakingTemporarySales(false)
    closeTemporaryTakeOutModal()
  }

  function handleTemporaryStoreLocationChange(event) {
    const { name, value } = event.target
    setTemporaryStoreForm((current) => ({
      ...current,
      [name]: value,
      ...(name === 'locationType' ? { locationId: '', locationCode: '', subLocation: '' } : {}),
      ...(name === 'locationId' ? { locationCode: '', subLocation: '' } : {}),
      ...(name === 'locationCode' ? { subLocation: '' } : {}),
    }))
  }

  function getTemporaryBundleAllocations(bundleOption, bundleQty, bundleSize = '') {
    if (!bundleOption || !Number.isInteger(bundleQty) || bundleQty <= 0) return []

    const requirements = bundleOption.is_size_dependent
      ? bundleOption.sizeOptions?.find((option) => option.size === bundleSize)?.requirements || []
      : bundleOption.requirements
    if (!requirements.length) return []

    const remainingByKey = new Map()
    const sizeIndependent = bundleOption.is_size_dependent === false
    requirements.forEach((requirement) => {
      const key = sizeIndependent
        ? normalizeStorageSku(requirement.sku)
        : `${normalizeStorageSku(requirement.sku)}::${requirement.size}`
      remainingByKey.set(key, Number(requirement.qtyPerBundle || 0) * bundleQty)
    })

    const allocations = []
    for (const row of filteredTemporaryStoreModalRows) {
      const key = sizeIndependent
        ? normalizeStorageSku(row.sku_id || row.source_variant_code)
        : `${normalizeStorageSku(row.sku_id || row.source_variant_code)}::${normalizeSizeValue(row.size) || '-'}`
      const remaining = Number(remainingByKey.get(key) || 0)
      if (remaining <= 0) continue
      const qty = Math.min(remaining, Number(row.qty_in_area || 0))
      if (qty > 0) {
        allocations.push({ temporary_item_id: row.id, qty })
        remainingByKey.set(key, remaining - qty)
      }
    }

    return Array.from(remainingByKey.values()).some((qty) => qty > 0) ? [] : allocations
  }

  async function handleTemporaryStoreSubmit(event) {
    event.preventDefault()
    if (filteredTemporaryStoreModalRows.length === 0) return

    if (temporaryStoreForm.locationType === 'RETUR_KEEPING' && temporaryStoreMode !== 'BUNDLE') {
      const entries = filteredTemporaryStoreModalRows.map((row) => ({
        row,
        qty: Number(temporaryStoreQtys[String(row.id)] || 0),
      }))

      if (entries.some(({ row }) => normalizeFilterValue(row.area_type || 'SALES') !== 'SALES')) {
        setTemporaryStoreError('Only Temporary Sales Area items can be moved to Temp. Retur Keeping.')
        return
      }
      if (entries.some(({ row, qty }) => qty <= 0 || !Number.isInteger(qty) || qty > Number(row.qty_in_area || 0))) {
        setTemporaryStoreError('Each quantity must be a whole number greater than 0 and cannot exceed the quantity in Temporary Sales Area.')
        return
      }

      setTemporaryStoreConfirmOpen(true)
      return
    }

    if (temporaryStoreForm.locationType !== 'RETUR_KEEPING' && !selectedTemporaryStoreLocation) {
      setTemporaryStoreError('Please complete the destination location first.')
      return
    }
    if (temporaryStoreForm.locationType !== 'RETUR_KEEPING') {
      const destinationGroup = getLocationStorageGroup(selectedTemporaryStoreLocation)
      if (filteredTemporaryStoreModalRows.some((row) => normalizeFilterValue(row.group_code || 'MOB') !== destinationGroup)) {
        setTemporaryStoreError('Choose a group filter that matches the selected destination location.')
        return
      }
    }

    if (temporaryStoreMode === 'BUNDLE') {
      const bundleOption = selectedTemporaryStoreBundle
      const bundleQty = Number(temporaryStoreBundleQty)
      if (!bundleOption) {
        setTemporaryStoreError('Select a bundle that can be formed from the selected temporary items.')
        return
      }
      if (bundleOption.is_size_dependent && !selectedTemporaryStoreBundleSize) {
        setTemporaryStoreError('Select a size for this size-dependent bundle.')
        return
      }
      if (!Number.isInteger(bundleQty) || bundleQty <= 0 || bundleQty > selectedTemporaryStoreBundleMaxQty) {
        setTemporaryStoreError(`Bundle quantity must be a whole number from 1 to ${selectedTemporaryStoreBundleMaxQty}.`)
        return
      }
      if (getTemporaryBundleAllocations(bundleOption, bundleQty, temporaryStoreBundleSize).length === 0) {
        setTemporaryStoreError('The selected temporary quantities cannot form this bundle.')
        return
      }
      setTemporaryStoreConfirmOpen(true)
      return
    }

    const entries = filteredTemporaryStoreModalRows.map((row) => ({
      row,
      qty: Number(temporaryStoreQtys[String(row.id)] || 0),
    }))

    if (entries.some(({ row, qty }) => qty <= 0 || qty > Number(row.qty_in_area || 0))) {
      setTemporaryStoreError('Store quantity must be greater than 0 and cannot exceed the quantity in the temporary area.')
      return
    }

    setTemporaryStoreConfirmOpen(true)
  }

  function resolveTemporaryStoreIdentity(row) {
    const sourceSku = row.source_variant_code || row.sku_id || ''
    const normalizedSourceSku = normalizeStorageSku(sourceSku)
    const variant = storageProductVariants.find((candidate) => normalizeStorageSku(candidate.variant_code) === normalizedSourceSku)
    const sku = variant?.variant_code || sourceSku || null
    const sellingName = String(variant?.selling_name || '').trim()
    return {
      sku,
      itemName: sellingName || row.item_name || null,
      categoryId: row.category_id || getSkuDirectoryIdentity(sku, brandRows, categoryRows).categoryId || null,
    }
  }

  async function handleConfirmedTemporaryReturKeeping() {
    const entries = filteredTemporaryStoreModalRows.map((row) => ({
      row,
      qty: Number(temporaryStoreQtys[String(row.id)] || 0),
    }))

    if (entries.length === 0 || entries.some(({ row }) => normalizeFilterValue(row.area_type || 'SALES') !== 'SALES')) {
      setTemporaryStoreError('Only Temporary Sales Area items can be moved to Temp. Retur Keeping.')
      setTemporaryStoreConfirmOpen(false)
      return
    }

    if (entries.some(({ row, qty }) => qty <= 0 || !Number.isInteger(qty) || qty > Number(row.qty_in_area || 0))) {
      setTemporaryStoreError('Each quantity must be a whole number greater than 0 and cannot exceed the quantity in Temporary Sales Area.')
      setTemporaryStoreConfirmOpen(false)
      return
    }

    setStoringTemporarySales(true)
    setTemporaryStoreError('')

    try {
      const createdBy = await getCurrentUserEmail()
      const now = new Date()
      const dueAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
      const temporaryPayload = entries.map(({ row, qty }) => ({
        source_warehouse_storage_id: row.source_warehouse_storage_id || null,
        source_pl_packing_item_id: row.source_pl_packing_item_id || null,
        source_variant_code: row.source_variant_code || row.sku_id || null,
        sku_id: row.sku_id || row.source_variant_code || null,
        item_name: row.item_name || 'Unknown item',
        size: row.size || null,
        category_id: row.category_id || getSkuDirectoryIdentity(row.source_variant_code || row.sku_id, brandRows, categoryRows).categoryId || null,
        area_type: 'RETUR_KEEPING',
        group_code: row.group_code || null,
        source_location_label: row.source_location_label || 'Temporary Sales Area',
        qty_in_area: qty,
        status: 'IN_TEMPORARY_AREA',
        entered_at: now.toISOString(),
        due_at: dueAt,
        created_by: createdBy,
      }))
      const { data: insertedRows, error: insertError } = await supabase
        .from('warehouse_temporary_sales_items')
        .insert(temporaryPayload)
        .select(TEMPORARY_SALES_SELECT_COLUMNS)

      if (insertError) {
        setTemporaryStoreError(insertError.message)
        setTemporaryStoreConfirmOpen(false)
        return
      }

      const movementPayload = entries.map(({ row, qty }, index) => ({
        warehouse_storage_id: null,
        temporary_sales_item_id: insertedRows?.[index]?.id || null,
        movement_type: 'TEMPORARY_IN',
        qty,
        from_location_label: 'Temporary Sales Area',
        to_location_label: 'Temp. Retur Keeping',
        item_name: row.item_name || null,
        size: row.size || null,
        sku_id: row.sku_id || row.source_variant_code || null,
        created_by: createdBy,
      }))
      const { error: movementError } = await supabase.from('warehouse_storage_movements').insert(movementPayload)

      if (movementError) {
        const insertedIds = (insertedRows || []).map((row) => row.id).filter(Boolean)
        if (insertedIds.length) await supabase.from('warehouse_temporary_sales_items').delete().in('id', insertedIds)
        setTemporaryStoreError(movementError.message)
        setTemporaryStoreConfirmOpen(false)
        return
      }

      const updatedRows = []
      for (const { row, qty } of entries) {
        const remainingQty = Math.max(0, Number(row.qty_in_area || 0) - qty)
        const { data: updatedRow, error: updateError } = await supabase
          .from('warehouse_temporary_sales_items')
          .update({
            qty_in_area: remainingQty,
            status: remainingQty === 0 ? 'COMPLETED' : 'IN_TEMPORARY_AREA',
            updated_at: now.toISOString(),
          })
          .eq('id', row.id)
          .select(TEMPORARY_SALES_SELECT_COLUMNS)
          .single()

        if (updateError) {
          const insertedIds = (insertedRows || []).map((item) => item.id).filter(Boolean)
          if (insertedIds.length) await supabase.from('warehouse_temporary_sales_items').delete().in('id', insertedIds)
          setTemporaryStoreError(updateError.message)
          setTemporaryStoreConfirmOpen(false)
          return
        }
        updatedRows.push(updatedRow)
      }

      setTemporarySalesRows((current) => [
        ...(insertedRows || []),
        ...current.map((row) => updatedRows.find((next) => String(next.id) === String(row.id)) || row),
      ])
      setStorageMovementRows((current) => [
        ...movementPayload.map((row, index) => ({ ...row, id: `local-temp-retur-${Date.now()}-${index}`, created_at: now.toISOString() })),
        ...current,
      ])
      setSelectedTemporarySalesIds((current) => current.filter((id) => !entries.some(({ row }) => String(row.id) === String(id))))
      setSuccess('Selected Temporary Sales items moved to Temp. Retur Keeping.')
      closeTemporaryStoreModal()
    } catch (caughtError) {
      setTemporaryStoreConfirmOpen(false)
      setTemporaryStoreError(caughtError?.message || 'The items could not be moved to Temp. Retur Keeping.')
    } finally {
      setStoringTemporarySales(false)
    }
  }

  async function handleConfirmedTemporaryBundleReturKeeping() {
    const bundleOption = selectedTemporaryStoreBundle
    const bundleQty = Number(temporaryStoreBundleQty)
    const sizeOption = bundleOption?.is_size_dependent
      ? bundleOption.sizeOptions?.find((option) => option.size === temporaryStoreBundleSize)
      : null
    const requirements = bundleOption?.is_size_dependent ? sizeOption?.requirements || [] : bundleOption?.requirements || []
    const allocations = getTemporaryBundleAllocations(bundleOption, bundleQty, temporaryStoreBundleSize)

    if (!bundleOption || (bundleOption.is_size_dependent && !sizeOption) || !Number.isInteger(bundleQty) || bundleQty <= 0 || bundleQty > selectedTemporaryStoreBundleMaxQty || allocations.length === 0) {
      setTemporaryStoreError('The selected temporary quantities cannot form this bundle.')
      setTemporaryStoreConfirmOpen(false)
      return
    }

    if (filteredTemporaryStoreModalRows.some((row) => normalizeFilterValue(row.area_type || 'SALES') !== 'SALES')) {
      setTemporaryStoreError('Only Temporary Sales Area items can be converted into a bundle for Temp. Retur Keeping.')
      setTemporaryStoreConfirmOpen(false)
      return
    }

    setStoringTemporarySales(true)
    setTemporaryStoreError('')

    try {
      const createdBy = await getCurrentUserEmail()
      const categoryId = getSkuDirectoryIdentity(bundleOption.bundle_code, brandRows, categoryRows).categoryId || null
      const { error: bundleError } = await supabase.rpc('move_temporary_sales_bundle_to_retur_keeping', {
        p_bundle_id: Number(bundleOption.id),
        p_bundle_qty: bundleQty,
        p_items: allocations,
        p_requirements: requirements.map((requirement) => ({
          sku: requirement.sku,
          size: requirement.size,
          qty: Number(requirement.qtyPerBundle || 0) * bundleQty,
        })),
        p_category_id: categoryId,
        p_actor: createdBy,
      })

      if (bundleError) throw bundleError

      setSelectedTemporarySalesIds((current) => current.filter((id) => !filteredTemporaryStoreModalRows.some((row) => String(row.id) === String(id))))
      setSuccess(`${bundleQty} bundle(s) moved to Temp. Retur Keeping.`)
      closeTemporaryStoreModal()
      await refreshInventoryData()
    } catch (caughtError) {
      setTemporaryStoreConfirmOpen(false)
      setTemporaryStoreError(caughtError?.message || 'The bundle could not be moved to Temp. Retur Keeping.')
    } finally {
      setStoringTemporarySales(false)
    }
  }

  async function handleConfirmedTemporaryStore() {
    if (filteredTemporaryStoreModalRows.length === 0) return

    if (temporaryStoreForm.locationType === 'RETUR_KEEPING') {
      if (temporaryStoreMode === 'BUNDLE') {
        await handleConfirmedTemporaryBundleReturKeeping()
      } else {
        await handleConfirmedTemporaryReturKeeping()
      }
      return
    }

    if (!selectedTemporaryStoreLocation) return

    if (temporaryStoreMode === 'BUNDLE') {
      const bundleOption = selectedTemporaryStoreBundle
      const bundleQty = Number(temporaryStoreBundleQty)
      const sizeOption = bundleOption?.is_size_dependent
        ? bundleOption.sizeOptions?.find((option) => option.size === temporaryStoreBundleSize)
        : null
      const requirements = bundleOption?.is_size_dependent ? sizeOption?.requirements || [] : bundleOption?.requirements || []
      const allocations = getTemporaryBundleAllocations(bundleOption, bundleQty, temporaryStoreBundleSize)
      if (!bundleOption || (bundleOption.is_size_dependent && !sizeOption) || !Number.isInteger(bundleQty) || bundleQty <= 0 || bundleQty > selectedTemporaryStoreBundleMaxQty || allocations.length === 0) {
        setTemporaryStoreError('The selected temporary quantities cannot form this bundle.')
        setTemporaryStoreConfirmOpen(false)
        return
      }

      setStoringTemporarySales(true)
      setTemporaryStoreError('')
      const createdBy = await getCurrentUserEmail()
      const { error: bundleError } = await supabase.rpc('store_temporary_sales_as_bundle', {
        p_bundle_id: Number(bundleOption.id),
        p_bundle_qty: bundleQty,
        p_destination_rack_location_id: Number(selectedTemporaryStoreLocation.id),
        p_destination_label: getLocationLabel(selectedTemporaryStoreLocation),
        p_items: allocations,
        p_requirements: requirements.map((requirement) => ({
          sku: requirement.sku,
          size: requirement.size,
          qty: Number(requirement.qtyPerBundle || 0) * bundleQty,
        })),
        p_actor: createdBy,
      })

      if (bundleError) {
        setTemporaryStoreError(bundleError.message)
        setStoringTemporarySales(false)
        return
      }

      setSuccess(`${bundleQty} bundle(s) stored back successfully.`)
      setStoringTemporarySales(false)
      closeTemporaryStoreModal()
      await refreshInventoryData()
      return
    }

    const entries = filteredTemporaryStoreModalRows.map((row) => ({
      row,
      qty: Number(temporaryStoreQtys[String(row.id)] || 0),
    }))

    if (entries.some(({ row, qty }) => qty <= 0 || qty > Number(row.qty_in_area || 0))) {
      setTemporaryStoreError('Store quantity must be greater than 0 and cannot exceed the quantity in the temporary area.')
      setTemporaryStoreConfirmOpen(false)
      return
    }

    setStoringTemporarySales(true)
    setTemporaryStoreError('')

    const createdBy = await getCurrentUserEmail()
    const destinationLabel = getLocationLabel(selectedTemporaryStoreLocation)
    const storagePayload = entries.map(({ row, qty }) => {
      const identity = resolveTemporaryStoreIdentity(row)
      return {
        rack_location_id: selectedTemporaryStoreLocation.id,
        sku_id: identity.sku,
        source_pl_packing_item_id: row.source_pl_packing_item_id || null,
        source_variant_code: identity.sku,
        item_name: identity.itemName,
        size: normalizeSizeValue(row.size) || null,
        category_id: identity.categoryId,
        qty,
        notes: temporaryStoreForm.notes.trim() || (row.area_type === 'RETUR_KEEPING' ? 'Returned from Temp. Retur Keeping' : 'Returned from Temporary Sales Area'),
        updated_by: createdBy,
      }
    })
    const { data: insertedStorageRows, error: storageError } = await supabase
      .from('warehouse_storage')
      .insert(storagePayload)
      .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)

    if (storageError) {
      setTemporaryStoreError(storageError.message)
      setStoringTemporarySales(false)
      return
    }

    const movementPayload = entries.map(({ row, qty }, index) => {
      const identity = resolveTemporaryStoreIdentity(row)
      return {
        warehouse_storage_id: insertedStorageRows?.[index]?.id || null,
        temporary_sales_item_id: row.id,
        movement_type: 'TEMPORARY_RETURN',
        qty,
        from_location_label: row.area_type === 'RETUR_KEEPING' ? 'Temp. Retur Keeping' : 'Temporary Sales Area',
        to_location_label: destinationLabel,
        item_name: identity.itemName,
        size: row.size || null,
        sku_id: identity.sku,
        created_by: createdBy,
      }
    })
    const { error: movementError } = await supabase.from('warehouse_storage_movements').insert(movementPayload)

    if (movementError) {
      const insertedIds = (insertedStorageRows || []).map((row) => row.id).filter(Boolean)
      if (insertedIds.length) await supabase.from('warehouse_storage').delete().in('id', insertedIds)
      setTemporaryStoreError(movementError.message)
      setStoringTemporarySales(false)
      return
    }

    const updatedRows = []
    for (const { row, qty } of entries) {
      const remainingQty = Math.max(0, Number(row.qty_in_area || 0) - qty)
      const { data: updatedRow, error: updateError } = await supabase
        .from('warehouse_temporary_sales_items')
        .update({
          qty_in_area: remainingQty,
          status: remainingQty === 0 ? 'RETURNED' : 'IN_TEMPORARY_AREA',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .select(TEMPORARY_SALES_SELECT_COLUMNS)
        .single()

      if (updateError) {
        setTemporaryStoreError(updateError.message)
        setStoringTemporarySales(false)
        return
      }

      updatedRows.push(updatedRow)
    }

    setStorageEntries((current) => mergeWarehouseStorageRows(current, insertedStorageRows || []))
    setTemporarySalesRows((current) => current.map((row) => updatedRows.find((next) => String(next.id) === String(row.id)) || row))
    setStorageMovementRows((current) => [...movementPayload.map((row, index) => ({ ...row, id: `local-${Date.now()}-${index}`, created_at: new Date().toISOString() })), ...current])
    setSelectedTemporarySalesIds((current) => current.filter((id) => !entries.some(({ row }) => String(row.id) === String(id))))
    setSuccess('Temporary items stored back successfully.')
    setStoringTemporarySales(false)
    closeTemporaryStoreModal()
  }

  function openTakeModal(entry) {
    if (!canTakeStorageItem) return
    if (getLocationStorageGroup(entry?.location) === 'ARKLINE') return
    const sourceEntries = getStorageSourceEntries(entry)
    setTakeModalEntry({
      ...entry,
      sourceEntries,
      qty: sourceEntries.reduce((total, sourceEntry) => total + Number(sourceEntry.qty || 0), 0),
    })
    setTakeForm({
      takeOutAll: false,
      qty: '',
    })
    setTakeModalError('')
    setError('')
    setSuccess('')
  }

  function openReqcModal(entries) {
    if (!canMoveStorageItem || !entries.length) return
    if (entries.length > 100) {
      setError('Select up to 100 stock rows for one Re-QC move.')
      return
    }
    const invalid = entries.find((row) => getLocationStorageGroup(row.location) === 'ARKLINE')
    if (invalid) {
      setError('Re-QC Reguler only accepts regular stock. Deselect Arkline items first.')
      return
    }
    setReqcEntries(entries)
    setReqcQtys(Object.fromEntries(entries.map((row) => [String(row.id), String(Math.floor(Number(row.qty || 0)))])))
    setReqcError('')
  }

  async function moveToRegularReqc(event) {
    event.preventDefault()
    const uncategorized = reqcEntries.find((row) => !row.category_id)
    if (uncategorized) {
      setReqcError('Set the item category before moving it to Re-QC.')
      return
    }
    const items = reqcEntries.map((row) => ({ warehouse_storage_id: Number(row.id), qty: Number(reqcQtys[String(row.id)]) }))
    if (!items.length || items.some((item, index) => !Number.isInteger(item.qty) || item.qty < 1 || item.qty > Math.floor(Number(reqcEntries[index].qty || 0)))) {
      setReqcError('Enter a whole-number quantity within the available stock for every item.')
      return
    }
    setMovingToReqc(true)
    setReqcError('')
    try {
      const userEmail = await getCurrentUserEmail()
      const { error: moveError } = await supabase.rpc('move_warehouse_storage_selection_to_reqc_queue', {
        p_items: items,
        p_created_by: userEmail,
      })
      if (moveError) {
        setReqcError(moveError.message)
      } else {
        setReqcEntries([])
        setSelectedTemporarySourceIds((current) => current.filter((id) => !items.some((item) => String(item.warehouse_storage_id) === String(id))))
        setSuccess(`${items.reduce((sum, item) => sum + item.qty, 0)} pcs moved to the Re-QC Reguler queue.`)
        await refreshInventoryData({ forceStorage: true })
      }
    } catch (moveError) {
      setReqcError(moveError?.message || 'Could not move the selected items to Re-QC.')
    } finally {
      setMovingToReqc(false)
    }
  }

  function openEditModal(entry) {
    if (!canEditStorageItem) return
    if (getLocationStorageGroup(entry?.location) === 'ARKLINE' && !storageAccess.isAdmin) return
    const sourceEntries = getStorageSourceEntries(entry)
    setEditModalEntry({
      ...entry,
      sourceEntries,
      qty: sourceEntries.reduce((total, sourceEntry) => total + Number(sourceEntry.qty || 0), 0),
    })
    setEditForm({
      itemName: entry.item_name || '',
      size: entry.size || '',
      qty: String(sourceEntries.reduce((total, sourceEntry) => total + Number(sourceEntry.qty || 0), 0) || ''),
      notes: entry.notes || '',
    })
    setError('')
    setSuccess('')
  }

  function openMoveModal(entries) {
    if (!canMoveStorageItem) return
    const selectedEntries = entries.filter(Boolean)
    if (selectedEntries.length === 0) return
    const groups = new Set(selectedEntries.map((entry) => getLocationStorageGroup(entry.location)))
    if (groups.size !== 1) return
    setMoveModalEntry(selectedEntries[0])
    setMoveModalEntries(selectedEntries)
    setMoveQtys(Object.fromEntries(selectedEntries.map((entry) => [String(entry.id), String(entry.qty || '')])))
    setMoveForm({
      locationType: '',
      locationId: '',
      locationCode: '',
      subLocation: '',
    })
    setMoveModalError('')
    setIsMoveLocationCodeMenuOpen(false)
    setError('')
    setSuccess('')
  }

  function toggleCategoryRowSelection(entryId) {
    const normalizedId = String(entryId)

    setSelectedCategoryRowIds((currentIds) => (
      currentIds.some((id) => String(id) === normalizedId)
        ? currentIds.filter((id) => String(id) !== normalizedId)
        : [...currentIds, normalizedId]
    ))
  }

  function toggleVisibleCategoryRows(checked) {
    setSelectedCategoryRowIds((currentIds) => {
      const visibleIdSet = new Set(visibleCategoryRowIds)

      if (!checked) {
        return currentIds.filter((id) => !visibleIdSet.has(String(id)))
      }

      const nextIds = new Set(currentIds.map((id) => String(id)))
      visibleCategoryRowIds.forEach((id) => nextIds.add(String(id)))

      return Array.from(nextIds)
    })
  }

  function openCategoryModal(entries) {
    if (!canCategorizeStorageItem) return
    const selectedEntries = Array.isArray(entries) ? entries.filter(Boolean) : [entries].filter(Boolean)

    if (selectedEntries.length === 0) return

    const uniqueCategoryIds = new Set(selectedEntries.map((entry) => String(entry.category_id || '')))
    const seedEntry = uniqueCategoryIds.size === 1 ? selectedEntries[0] : null
    const categoryPath = seedEntry
      ? getCategoryPath(seedEntry.category || categoryById.get(Number(seedEntry.category_id || 0)), categoryById)
      : []
    const rootCategory = categoryPath[0] || null
    const selectedSubCategory = categoryPath[1] || null
    const selectedItemType = categoryPath[2] || null
    setCategoryModalEntries(selectedEntries)
    setCategoryForm({
      categoryId: rootCategory?.id ? String(rootCategory.id) : '',
      subCategoryId: selectedSubCategory?.id ? String(selectedSubCategory.id) : '',
      itemTypeId: selectedItemType?.id ? String(selectedItemType.id) : '',
    })
    setCategoryModalError('')
    setError('')
    setSuccess('')
  }

  function closeTakeModal() {
    setTakeModalEntry(null)
    setTakeModalError('')
    setTakeForm({
      takeOutAll: false,
      qty: '',
    })
  }

  function closeEditModal() {
    setEditModalEntry(null)
    setEditForm({
      itemName: '',
      size: '',
      qty: '',
      notes: '',
    })
  }

  function closeMoveModal() {
    setMoveModalEntry(null)
    setMoveModalEntries([])
    setMoveQtys({})
    setMoveModalError('')
    setMoveForm({
      locationType: '',
      locationId: '',
      locationCode: '',
      subLocation: '',
    })
    setIsMoveLocationCodeMenuOpen(false)
  }

  function closeCategoryModal() {
    setCategoryModalEntries([])
    setCategoryModalError('')
    setCategoryForm({
      categoryId: '',
      subCategoryId: '',
      itemTypeId: '',
    })
    setCategorizing(false)
  }

  function handleTakeFormChange(event) {
    const { name, value, type, checked } = event.target

    setTakeModalError('')

    if (type === 'checkbox') {
      setTakeForm((prev) => ({
        ...prev,
        [name]: checked,
      }))
      return
    }

    const numericValue = value.replace(/\D/g, '')
    const availableQty = Number(takeModalEntry?.qty || 0)
    const nextQty = Number(numericValue || 0)
    const clampedValue = availableQty > 0 && nextQty > availableQty ? String(availableQty) : numericValue

    setTakeForm((prev) => ({
      ...prev,
      [name]: clampedValue,
    }))
  }

  function handleEditFormChange(event) {
    const { name, value } = event.target

    if (name === 'qty') {
      const numericValue = value.replace(/\D/g, '')
      setEditForm((prev) => ({
        ...prev,
        qty: numericValue && Number(numericValue) < 1 ? '1' : numericValue,
      }))
      return
    }

    setEditForm((prev) => ({
      ...prev,
      [name]: name === 'itemName' ? value.toUpperCase() : value,
    }))
  }

  function handleMoveSelectChange(event) {
    const { name, value } = event.target
    setMoveModalError('')

    if (name === 'locationType') {
      setMoveForm((prev) => ({
        ...prev,
        locationType: value,
        locationId: '',
        locationCode: '',
        subLocation: '',
      }))
      setIsMoveLocationCodeMenuOpen(false)
      return
    }

    if (name === 'locationId') {
      setMoveForm((prev) => ({
        ...prev,
        locationId: value,
        locationCode: '',
        subLocation: '',
      }))
      setIsMoveLocationCodeMenuOpen(false)
      return
    }

    if (name === 'subLocation') {
      setMoveForm((prev) => ({
        ...prev,
        subLocation: value,
      }))
    }
  }

  function handleMoveQtyChange(event) {
    const entryId = String(event.target.dataset.entryId || '')
    const rawValue = String(event.target.value || '').replace(/\D/g, '')
    const entry = moveModalEntries.find((item) => String(item.id) === entryId)
    const availableQty = Number(entry?.qty || 0)
    const nextQty = Number(rawValue || 0)

    setMoveQtys((current) => ({
      ...current,
      [entryId]: availableQty > 0 && nextQty > availableQty ? String(availableQty) : rawValue,
    }))
    setMoveModalError('')
  }

  function handleMoveLocationCodeFocus() {
    if (moveForm.locationCode) {
      setMoveForm((prev) => ({
        ...prev,
        locationCode: '',
        subLocation: '',
      }))
    }

    setMoveModalError('')
    setIsMoveLocationCodeMenuOpen(Boolean(moveForm.locationId))
  }

  function handleMoveLocationCodeInputChange(event) {
    const value = event.target.value.toUpperCase()

    setMoveForm((prev) => ({
      ...prev,
      locationCode: value,
      subLocation: '',
    }))
    setMoveModalError('')
    setIsMoveLocationCodeMenuOpen(true)
  }

  function handleMoveLocationCodeSelect(value) {
    setMoveForm((prev) => ({
      ...prev,
      locationCode: value,
      subLocation: '',
    }))
    setMoveModalError('')
    setIsMoveLocationCodeMenuOpen(false)
  }

  function handleMoveLocationCodeBlur(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsMoveLocationCodeMenuOpen(false)
    }
  }

  function handleRegisterSelectChange(event) {
    const { name, value } = event.target

    if (name === 'locationType') {
      setRegisterForm((prev) => ({
        ...prev,
        locationType: value,
        locationId: '',
        locationCode: '',
        subLocation: '',
      }))
      return
    }

    if (name === 'locationId') {
      setRegisterForm((prev) => ({
        ...prev,
        locationId: value,
        locationCode: '',
        subLocation: '',
      }))
      setIsRegisterLocationCodeMenuOpen(false)
      return
    }

    if (name === 'locationCode') {
      setRegisterForm((prev) => ({
        ...prev,
        locationCode: value,
        subLocation: '',
      }))
      setIsRegisterLocationCodeMenuOpen(false)
      return
    }

    setRegisterForm((prev) => ({
      ...prev,
      [name]: value,
    }))
  }

  function handleRegisterGroupChange(groupCode) {
    const nextGroup = normalizeFilterValue(groupCode)
    if (lockedStorageGroup && nextGroup !== lockedStorageGroup) return

    setRegisterGroup((current) => (current === nextGroup ? '' : nextGroup))
    setRegisterForm((prev) => ({
      ...prev,
      locationType: '',
      locationId: '',
      locationCode: '',
      subLocation: '',
      skuId: '',
      itemName: '',
      size: '',
    }))
    setIsRegisterLocationCodeMenuOpen(false)
    setIsRegisterArklineProductMenuOpen(false)
    setError('')
  }

  function handleRegisterLocationCodeFocus() {
    if (registerForm.locationCode) {
      setRegisterForm((prev) => ({
        ...prev,
        locationCode: '',
        subLocation: '',
      }))
    }

    setIsRegisterLocationCodeMenuOpen(Boolean(registerForm.locationId))
  }

  function handleRegisterLocationCodeInputChange(event) {
    const value = event.target.value.toUpperCase()

    setRegisterForm((prev) => ({
      ...prev,
      locationCode: value,
      subLocation: '',
    }))
    setIsRegisterLocationCodeMenuOpen(true)
  }

  function handleRegisterLocationCodeSelect(value) {
    setRegisterForm((prev) => ({
      ...prev,
      locationCode: value,
      subLocation: '',
    }))
    setIsRegisterLocationCodeMenuOpen(false)
  }

  function handleRegisterLocationCodeBlur(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsRegisterLocationCodeMenuOpen(false)
    }
  }

  function handleRegisterInputChange(event) {
    const { name, value } = event.target

    if (name === 'qty') {
      const numericValue = value.replace(/\D/g, '')
      setRegisterForm((prev) => ({
        ...prev,
        qty: numericValue || '',
      }))
      return
    }

    if (name === 'itemName' && isRegisterArklineLocation) {
      setIsRegisterArklineProductMenuOpen(true)
      const nextItemName = value.toUpperCase()
      const matchedProduct = arklineProducts.find((product) => product.label === nextItemName || product.sku === nextItemName)

      setRegisterForm((prev) => ({
        ...prev,
        itemName: nextItemName,
        skuId: matchedProduct?.sku || '',
      }))
      return
    }

    if (name === 'skuId') {
      setRegisterForm((prev) => ({
        ...prev,
        skuId: value.toUpperCase(),
      }))
      return
    }

    setRegisterForm((prev) => ({
      ...prev,
      [name]:
        name === 'itemName'
          ? value.toUpperCase()
          : name === 'size'
            ? normalizeSizeValue(value)
            : value,
    }))
  }

  function handleRegisterArklineProductFocus() {
    if (isRegisterArklineLocation) {
      setIsRegisterArklineProductMenuOpen(true)
    }
  }

  function handleRegisterArklineProductSelect(product) {
    setRegisterForm((prev) => ({
      ...prev,
      itemName: product.label,
      skuId: product.sku,
    }))
    setIsRegisterArklineProductMenuOpen(false)
  }

  function handleRegisterArklineProductBlur(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsRegisterArklineProductMenuOpen(false)
    }
  }

  function handleQueueSelectChange(event) {
    const { name, value } = event.target

    if (name === 'locationId') {
      setQueueForm((prev) => ({
        ...prev,
        locationId: value,
        locationCode: '',
        subLocation: '',
      }))
      return
    }

    if (name === 'locationCode') {
      setQueueForm((prev) => ({
        ...prev,
        locationCode: value,
        subLocation: '',
      }))
      return
    }

    setQueueForm((prev) => ({
      ...prev,
      [name]: value,
    }))
  }

  function handleQueueInputChange(event) {
    const { name, value } = event.target

    setQueueForm((prev) => ({
      ...prev,
      [name]: value,
    }))
  }

  async function handleRegisterSubmit(event) {
    event.preventDefault()

    if (!canRegisterStorageItem) return

    setRegistering(true)
    setError('')
    setSuccess('')

    if (!registerGroup) {
      setError('Please choose a storage group first.')
      setRegistering(false)
      return
    }

    if (!selectedRegisterLocation) {
      setError('Please complete the location selection first.')
      setRegistering(false)
      return
    }

    if (!registerForm.itemName.trim()) {
      setError('Item name is required.')
      setRegistering(false)
      return
    }

    if (isRegisterArklineLocation && !selectedRegisterArklineProduct) {
      setError('Please choose an active ARKLINE product from the list.')
      setRegistering(false)
      return
    }

    const registerSize = normalizeSizeValue(registerForm.size)
    if (isRegisterArklineLocation && registerSize && !ARKLINE_REGISTER_SIZE_OPTIONS.includes(registerSize)) {
      setError(`Arkline size must be one of ${ARKLINE_REGISTER_SIZE_OPTIONS.join(', ')}.`)
      setRegistering(false)
      return
    }

    const rawItemName = isRegisterArklineLocation
      ? selectedRegisterArklineProduct?.productName || selectedRegisterArklineProduct?.label || ''
      : registerForm.itemName.trim()
    const parsedItem = splitSkuItemName(rawItemName)
    const itemSku = String(
      isRegisterArklineLocation ? selectedRegisterArklineProduct?.sku || '' : registerForm.skuId || ''
    ).trim().toUpperCase() || parsedItem.skuId

    const nextQty = Number(registerForm.qty || 0)

    if (nextQty <= 0) {
      setError('Quantity must be greater than 0.')
      setRegistering(false)
      return
    }

    const payload = {
      rack_location_id: selectedRegisterLocation.id,
      sku_id: itemSku || null,
      item_name: parsedItem.itemName,
      brand_code: registerSkuIdentity.brandCode || null,
      category_id: registerSkuIdentity.categoryId,
      size: registerSize || null,
      qty: nextQty,
      notes: registerForm.notes.trim() || null,
      updated_by: await getCurrentUserEmail(),
    }

    const { data: insertedRows, error: insertError } = await supabase
      .from('warehouse_storage')
      .insert([payload])
      .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)

    if (insertError) {
      setError(insertError.message)
      setRegistering(false)
      return
    }

    setLastRegisterLocationContext({
      group: registerGroup,
      locationType: registerForm.locationType,
      locationId: registerForm.locationId,
      locationCode: registerForm.locationCode,
      subLocation: registerForm.subLocation,
    })
    setStorageEntries((currentRows) => mergeWarehouseStorageRows(currentRows, insertedRows || []))
    setRegisterForm((prev) => ({
      ...prev,
      skuId: '',
      itemName: '',
      size: '',
      qty: '',
      notes: '',
    }))
    setSuccess('Item stored successfully.')
    setRegistering(false)
    closeRegisterModal()
  }

  async function handleQueueStoreSubmit(event) {
    event.preventDefault()

    if (!canStoreQueueItem) return

    const queueEntries = queueModalEntries.length > 0
      ? queueModalEntries
      : queueModalEntry
        ? [queueModalEntry]
        : []

    if (queueEntries.length === 0) {
      return
    }

    setStoringQueue(true)
    setError('')
    setQueueModalError('')
    setSuccess('')

    if (!selectedQueueLocation) {
      setQueueModalError('Please complete the location selection first.')
      setStoringQueue(false)
      return
    }

    const queueItems = queueEntries
      .flatMap((entry) => entry.items || [])
      .filter((item) => Number(item.qty || 0) > 0)
    const queueQty = queueEntries.reduce((sum, entry) => sum + Number(entry.totalQty || 0), 0)

    if (!queueItems.length || queueQty <= 0) {
      setQueueModalError('Queue item quantity must be greater than 0.')
      setStoringQueue(false)
      return
    }

    if (queueModalEntry.package_type === 'ARKLINE_REJECT') {
      const storeQty = Number(queueForm.storeQty || 0)
      if (!Number.isInteger(storeQty) || storeQty < 1 || storeQty > queueModalEntry.totalQty) {
        setQueueModalError(`Enter a whole-number quantity from 1 to ${queueModalEntry.totalQty}.`)
        setStoringQueue(false)
        return
      }
      const { data, error: storeError } = await supabase.rpc('store_arkline_reject_queue_qty', {
        p_outbound_id: queueItems[0].arkline_reject_outbound_id,
        p_rack_location_id: selectedQueueLocation.id,
        p_qty: storeQty,
        p_notes: queueForm.notes.trim() || null,
      })
      if (storeError) {
        setQueueModalError(storeError.message)
        setStoringQueue(false)
        return
      }
      await refreshInventoryData({ forceStorage: true })
      setSelectedQueueKeys((current) => current.filter((key) => String(key) !== String(queueModalEntry.key)))
      setSuccess(`${storeQty} pcs stored. ${Number(data?.remaining_qty || 0)} pcs remain in Storage Queue.`)
      setStoringQueue(false)
      closeQueueModal()
      return
    }

    if (queueModalEntry.package_type === 'ARKLINE_PO_RECEIPT') {
      const storeQty = Number(queueForm.storeQty || 0)
      if (!Number.isInteger(storeQty) || storeQty < 1 || storeQty > queueModalEntry.totalQty) {
        setQueueModalError(`Enter a whole-number quantity from 1 to ${queueModalEntry.totalQty}.`)
        setStoringQueue(false)
        return
      }
      const { data, error: storeError } = await supabase.rpc('store_arkline_po_receipt_qty', {
        p_arkline_po_item_id: queueModalEntry.arkline_po_item_id,
        p_size: queueModalEntry.size_label,
        p_rack_location_id: selectedQueueLocation.id,
        p_qty: storeQty,
        p_notes: queueForm.notes.trim() || null,
        p_receipt_group_id: queueModalEntry.receipt_group_id || null,
      })
      if (storeError) {
        setQueueModalError(storeError.message)
        setStoringQueue(false)
        return
      }
      await refreshInventoryData({ forceStorage: true })
      setSelectedQueueKeys((current) => current.filter((key) => !queueEntries.some((entry) => String(entry.key) === String(key))))
      setSuccess(`${storeQty} pcs of ${queueModalEntry.size_label} stored. ${Number(data?.remaining_qty || 0)} pcs remain in Arkline PO Storage Queue.`)
      setStoringQueue(false)
      closeQueueModal()
      return
    }

    const storedBy = await getCurrentUserEmail()
    const arklineReqcItems = queueItems.filter((item) => item.arkline_reqc_queue_id)
    if (arklineReqcItems.length) {
      if (arklineReqcItems.length !== queueItems.length) {
        setQueueModalError('Store Arkline Re-QC items separately.')
        setStoringQueue(false)
        return
      }

      const storeQty = Number(queueForm.storeQty || 0)
      if (!Number.isInteger(storeQty) || storeQty < 1 || storeQty > queueQty) {
        setQueueModalError(`Enter a whole-number quantity from 1 to ${queueQty}.`)
        setStoringQueue(false)
        return
      }
      const { error: arklineReqcError } = await supabase.rpc('store_arkline_grade_a_qty', {
        p_queue_ids: arklineReqcItems.map((item) => item.arkline_reqc_queue_id),
        p_rack_location_id: selectedQueueLocation.id,
        p_qty: storeQty,
        p_notes: queueForm.notes.trim() || null,
      })
      if (arklineReqcError) {
        setQueueModalError(arklineReqcError.message)
        setStoringQueue(false)
        return
      }

      await refreshInventoryData({ forceStorage: true })
      setSelectedQueueKeys((current) => current.filter((key) => !queueEntries.some((entry) => String(entry.key) === String(key))))
      const workflowLabel = arklineReqcItems[0]?.package_type === 'ARKLINE_QC' ? 'Arkline QC' : 'Arkline Re-QC'
      setSuccess(`${storeQty} pcs of ${workflowLabel} Grade A stored. Remaining quantity stays in Storage Queue.`)
      setStoringQueue(false)
      closeQueueModal()
      return
    }
    const reqcItems = queueItems.filter((item) => item.reqc_result_id)
    if (reqcItems.length) {
      if (reqcItems.length !== queueItems.length) {
        setQueueModalError('Store PL and Re-QC items separately.')
        setStoringQueue(false)
        return
      }

      const { error: reqcError } = await supabase.rpc('store_reqc_grade_a_results', {
        p_result_ids: reqcItems.map((item) => item.reqc_result_id),
        p_rack_location_id: selectedQueueLocation.id,
        p_stored_by: storedBy,
        p_notes: queueForm.notes.trim() || null,
      })
      if (reqcError) {
        setQueueModalError(reqcError.message)
        setStoringQueue(false)
        return
      }

      await refreshInventoryData({ forceStorage: true })
      setSelectedQueueKeys((current) => current.filter((key) => !queueEntries.some((entry) => String(entry.key) === String(key))))
      setSuccess(`${reqcItems.length} Re-QC Grade A item(s) stored successfully.`)
      setStoringQueue(false)
      closeQueueModal()
      return
    }

    const inbound = inboundById.get(Number(queueModalEntry.inbound_id))
    const grnNumber = inbound?.grn_number || ''
    const queueEntryByItemId = new Map(
      queueEntries.flatMap((entry) => (entry.items || []).map((item) => [String(item.id), entry]))
    )
    const storagePayload = queueItems.map((item) => {
      const itemSku = getQueueItemSku(item)
      const sourceEntry = queueEntryByItemId.get(String(item.id)) || queueEntries[0]
      const sourceNote = `Stored from ${getQueueKoliLabel(sourceEntry)}${itemSku ? ` / SKU ${itemSku}` : ''}`
      const userNote = queueForm.notes.trim()

      return {
        rack_location_id: selectedQueueLocation.id,
        source_pl_packing_item_id: sourceEntry.items?.find((sourceItem) => String(sourceItem.id) === String(item.id))?.id || item.id || null,
        source_variant_code: itemSku || null,
        sku_id: itemSku || null,
        item_name: formatStoredQueueItemName(getQueueItemName(item), grnNumber),
        size: normalizeSizeValue(item.size_label) || null,
        category_id: item.category_id || getSkuDirectoryIdentity(itemSku, brandRows, categoryRows).categoryId || null,
        qty: Number(item.qty || 0),
        notes: userNote ? `${sourceNote} | ${userNote}` : sourceNote,
        updated_by: storedBy,
      }
    })

    const { data: insertedRows, error: insertError } = await supabase
      .from('warehouse_storage')
      .insert(storagePayload)
      .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)

    if (insertError) {
      setQueueModalError(insertError.message)
      setStoringQueue(false)
      return
    }

    const insertedStorageIds = (insertedRows || []).map((row) => row.id).filter(Boolean)
    const { error: statusError } = await supabase
      .from('pl_packing_items')
      .update({
        storage_status: 'stored',
        updated_at: new Date().toISOString(),
      })
      .in('id', queueItems.map((item) => item.id))

    if (statusError) {
      if (insertedStorageIds.length) {
        await supabase.from('warehouse_storage').delete().in('id', insertedStorageIds)
      }

      setQueueModalError(statusError.message)
      setStoringQueue(false)
      return
    }

    const storedQueueIds = new Set(queueItems.map((item) => String(item.id)))
    setStorageEntries((currentRows) => mergeWarehouseStorageRows(currentRows, insertedRows || []))
    setStorageQueueRows((currentRows) => currentRows.filter((row) => !storedQueueIds.has(String(row.id))))
    setSelectedQueueKeys((current) => current.filter((key) => !queueEntries.some((entry) => String(entry.key) === String(key))))
    setSuccess(`${queueEntries.length} ${queueEntries.length === 1 ? 'koli' : 'koli'} stored successfully.`)
    setStoringQueue(false)
    closeQueueModal()
  }

  async function handleTakeOut(event) {
    event.preventDefault()

    if (!takeModalEntry) {
      return
    }

    setTaking(true)
    setError('')
    setTakeModalError('')
    setSuccess('')

    const sourceEntries = getStorageSourceEntries(takeModalEntry)
    const currentQty = sourceEntries.reduce((total, entry) => total + Number(entry.qty || 0), 0)
    const takeQty = takeForm.takeOutAll ? currentQty : Number(takeForm.qty || 0)
    if (getLocationStorageGroup(takeModalEntry.location) === 'ARKLINE' ||
      sourceEntries.some((entry) => getLocationStorageGroup(entry.location) === 'ARKLINE')) {
      setTakeModalError('Take out is not available for Arkline. Use Stock Opname for stock corrections.')
      setTaking(false)
      return
    }

    if (!canTakeStorageItem) {
      setTakeModalError('Take out is not available for this role.')
      setTaking(false)
      return
    }

    if (!takeForm.takeOutAll && takeQty <= 0) {
      setTakeModalError('Take out quantity must be greater than 0.')
      setTaking(false)
      return
    }

    if (takeQty > currentQty) {
      setTakeModalError('Take out quantity cannot be greater than available quantity.')
      setTaking(false)
      return
    }

    const updatedBy = await getCurrentUserEmail()
    const allocations = allocateStorageQty(sourceEntries, takeQty)
    const changedRows = []
    const deletedIds = new Set()
    const movementRows = []

    for (const { entry, qty } of allocations) {
      const entryQty = Number(entry.qty || 0)
      const remainingQty = entryQty - qty
      const keepEmptyArklineShelf = remainingQty === 0 && isArklineShelvingLocation(entry.location)

      if (remainingQty === 0 && !keepEmptyArklineShelf) {
        const { data: deletedRows, error: deleteError } = await supabase
          .from('warehouse_storage')
          .delete()
          .eq('id', entry.id)
          .select('id')

        if (deleteError) {
          setTakeModalError(deleteError.message)
          setTaking(false)
          return
        }

        if (!deletedRows || deletedRows.length === 0) {
          setTakeModalError(
            'Take out all could not remove the item. Please check the DELETE policy for warehouse_storage.'
          )
          setTaking(false)
          return
        }
        deletedIds.add(String(entry.id))
      } else {
        const { error: updateError } = await supabase
          .from('warehouse_storage')
          .update({
            qty: keepEmptyArklineShelf ? 0 : remainingQty,
            updated_by: updatedBy,
            updated_at: new Date().toISOString(),
          })
          .eq('id', entry.id)

        if (updateError) {
          setTakeModalError(updateError.message)
          setTaking(false)
          return
        }

        changedRows.push({ ...entry, qty: keepEmptyArklineShelf ? 0 : remainingQty, updated_at: new Date().toISOString() })
      }

      movementRows.push({
        warehouse_storage_id: entry.id,
        movement_type: 'TAKE_OUT',
        qty,
        from_location_label: entry.location ? getLocationLabel(entry.location) : null,
        to_location_label: 'Outbound',
        item_name: entry.item_name || null,
        size: entry.size || null,
        sku_id: entry.sku_id || entry.source_variant_code || null,
        created_by: updatedBy,
      })
    }

    const { error: movementError } = await supabase.from('warehouse_storage_movements').insert(movementRows)

    if (movementError) {
      setTakeModalError(movementError.message)
      setTaking(false)
      return
    }

    setStorageEntries((currentRows) => {
      const changedById = new Map(changedRows.map((row) => [String(row.id), row]))
      const nextRows = currentRows
        .filter((row) => !deletedIds.has(String(row.id)))
        .map((row) => changedById.get(String(row.id)) || row)

      return setWarehouseStorageCache(nextRows)
    })
    setStorageMovementRows((current) => [
      ...movementRows.map((row, index) => ({ ...row, id: `local-${Date.now()}-${index}`, created_at: new Date().toISOString() })),
      ...current,
    ])
    setSuccess('Storage quantity updated successfully.')
    setTaking(false)
    closeTakeModal()
  }

  async function handleEditSubmit(event) {
    event.preventDefault()

    if (!canEditStorageItem) return
    if (getLocationStorageGroup(editModalEntry?.location) === 'ARKLINE' && !storageAccess.isAdmin) return

    if (!editModalEntry) {
      return
    }

    setEditing(true)
    setError('')
    setSuccess('')

    if (!editForm.itemName.trim()) {
      setError('Item name is required.')
      setEditing(false)
      return
    }

    const nextQty = Number(editForm.qty || 0)

    if (nextQty <= 0) {
      setError('Quantity must be greater than 0.')
      setEditing(false)
      return
    }

    const updatedBy = await getCurrentUserEmail()
    const sourceEntries = getStorageSourceEntries(editModalEntry)
    const allocations = distributeStorageEditQty(sourceEntries, nextQty)
    const qtyById = new Map(allocations.map(({ entry, qty }) => [String(entry.id), qty]))
    const updatedAt = new Date().toISOString()
    const updatePayload = {
      item_name: editForm.itemName.trim(),
      size: editForm.size.trim() || null,
      notes: editForm.notes.trim() || null,
      updated_by: updatedBy,
      updated_at: updatedAt,
    }

    for (const entry of sourceEntries) {
      const { error: updateError } = await supabase
        .from('warehouse_storage')
        .update({ ...updatePayload, qty: qtyById.get(String(entry.id)) || 0 })
        .eq('id', entry.id)

      if (updateError) {
        setError(updateError.message)
        setEditing(false)
        return
      }
    }

    setStorageEntries((currentRows) => {
      const nextRows = currentRows.map((row) => {
        const nextQty = qtyById.get(String(row.id))
        return nextQty === undefined
          ? row
          : { ...row, ...updatePayload, qty: nextQty }
      })

      return setWarehouseStorageCache(nextRows)
    })
    setSuccess('Storage item updated successfully.')
    setEditing(false)
    closeEditModal()
  }

  async function handleMoveSubmit(event) {
    event.preventDefault()

    if (!canMoveStorageItem || moving) return

    if (moveModalEntries.length === 0) {
      return
    }

    setMoving(true)
    setMoveModalError('')
    setError('')
    setSuccess('')

    if (!selectedMoveLocation) {
      setMoveModalError('Please complete the destination location first.')
      setMoving(false)
      return
    }

    if (moveModalEntries.some((entry) => String(selectedMoveLocation.id) === String(entry.rack_location_id))) {
      setMoveModalError('At least one selected item is already at this destination.')
      setMoving(false)
      return
    }

    const sourceGroupCode = getLocationStorageGroup(moveModalEntries[0].location)
    const destinationGroupCode = getLocationStorageGroup(selectedMoveLocation)
    if (sourceGroupCode && destinationGroupCode !== sourceGroupCode) {
      setMoveModalError(`Destination must stay inside the ${sourceGroupCode} group.`)
      setMoving(false)
      return
    }

    try {
      const updatedBy = await getCurrentUserEmail()
      const movedIds = []
      const workingStorageRows = storageRows.map((row) => ({ ...row }))
      let failure = ''

      for (const entry of moveModalEntries) {
        const sourceQty = Number(entry.qty || 0)
        const moveQty = Number(moveQtys[String(entry.id)] || 0)
        const remainingQty = sourceQty - moveQty

        if (!Number.isInteger(moveQty) || moveQty <= 0 || moveQty > sourceQty) {
          failure = `Move quantity for ${entry.item_name || 'the selected item'} must be between 1 and ${sourceQty}.`
          break
        }

        const matchingDestinationRow = workingStorageRows.find((row) => (
          String(row.id) !== String(entry.id) &&
          String(row.rack_location_id) === String(selectedMoveLocation.id) &&
          String(row.source_arkline_po_item_receipt_id || '') === String(entry.source_arkline_po_item_receipt_id || '') &&
          normalizeStorageSku(row.sku_id || row.source_variant_code || row.item_name) === normalizeStorageSku(entry.sku_id || entry.source_variant_code || entry.item_name) &&
          normalizeSizeValue(row.size) === normalizeSizeValue(entry.size)
        ))
        let movementStorageId = String(entry.id)

        if (matchingDestinationRow) {
          const { error: destinationError } = await supabase
            .from('warehouse_storage')
            .update({
              qty: Number(matchingDestinationRow.qty || 0) + moveQty,
              updated_by: updatedBy,
              updated_at: new Date().toISOString(),
            })
            .eq('id', matchingDestinationRow.id)

          if (destinationError) {
            failure = destinationError.message
            break
          }

          const destinationIndex = workingStorageRows.findIndex((row) => String(row.id) === String(matchingDestinationRow.id))
          if (destinationIndex >= 0) {
            workingStorageRows[destinationIndex] = {
              ...workingStorageRows[destinationIndex],
              qty: Number(matchingDestinationRow.qty || 0) + moveQty,
            }
          }

          movementStorageId = remainingQty === 0 ? String(matchingDestinationRow.id) : String(entry.id)
          if (remainingQty === 0) {
            const { error: deleteError } = await supabase
              .from('warehouse_storage')
              .delete()
              .eq('id', entry.id)
              .eq('rack_location_id', entry.rack_location_id)

            if (deleteError) {
              failure = deleteError.message
              break
            }
            const sourceIndex = workingStorageRows.findIndex((row) => String(row.id) === String(entry.id))
            if (sourceIndex >= 0) workingStorageRows.splice(sourceIndex, 1)
          } else {
            const { error: sourceError } = await supabase
              .from('warehouse_storage')
              .update({ qty: remainingQty, updated_by: updatedBy, updated_at: new Date().toISOString() })
              .eq('id', entry.id)
              .eq('rack_location_id', entry.rack_location_id)

            if (sourceError) {
              failure = sourceError.message
              break
            }
            const sourceIndex = workingStorageRows.findIndex((row) => String(row.id) === String(entry.id))
            if (sourceIndex >= 0) {
              workingStorageRows[sourceIndex] = { ...workingStorageRows[sourceIndex], qty: remainingQty }
            }
          }
        } else if (remainingQty === 0) {
          const { data: updatedRow, error: updateError } = await supabase
            .from('warehouse_storage')
            .update({ rack_location_id: selectedMoveLocation.id, updated_by: updatedBy, updated_at: new Date().toISOString() })
            .eq('id', entry.id)
            .eq('rack_location_id', entry.rack_location_id)
            .select('id')
            .maybeSingle()

          if (updateError || !updatedRow) {
            failure = updateError?.message || 'An item changed location. Refresh and select it again.'
            break
          }
          const sourceIndex = workingStorageRows.findIndex((row) => String(row.id) === String(entry.id))
          if (sourceIndex >= 0) {
            workingStorageRows[sourceIndex] = {
              ...workingStorageRows[sourceIndex],
              rack_location_id: selectedMoveLocation.id,
            }
          }
        } else {
          const { error: sourceError } = await supabase
            .from('warehouse_storage')
            .update({ qty: remainingQty, updated_by: updatedBy, updated_at: new Date().toISOString() })
            .eq('id', entry.id)
            .eq('rack_location_id', entry.rack_location_id)

          if (sourceError) {
            failure = sourceError.message
            break
          }
          const sourceIndex = workingStorageRows.findIndex((row) => String(row.id) === String(entry.id))
          if (sourceIndex >= 0) {
            workingStorageRows[sourceIndex] = { ...workingStorageRows[sourceIndex], qty: remainingQty }
          }

          const { data: insertedDestination, error: destinationError } = await supabase
            .from('warehouse_storage')
            .insert({
              rack_location_id: selectedMoveLocation.id,
              source_pl_packing_item_id: entry.source_pl_packing_item_id || null,
              source_arkline_po_item_receipt_id: entry.source_arkline_po_item_receipt_id || null,
              source_variant_code: entry.source_variant_code || null,
              sku_id: entry.sku_id || null,
              item_name: entry.item_name || null,
              size: entry.size || null,
              category_id: entry.category_id || null,
              brand_code: entry.brand_code || null,
              qty: moveQty,
              notes: entry.notes || null,
              updated_by: updatedBy,
            })
            .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)
            .single()

          if (destinationError) {
            await supabase
              .from('warehouse_storage')
              .update({ qty: sourceQty, updated_by: updatedBy, updated_at: new Date().toISOString() })
              .eq('id', entry.id)
            failure = destinationError.message
            break
          }

          movementStorageId = String(insertedDestination.id)
          workingStorageRows.push(insertedDestination)
        }

        const { error: movementError } = await supabase.from('warehouse_storage_movements').insert({
          warehouse_storage_id: movementStorageId || null,
          movement_type: 'MOVE',
          qty: moveQty,
          from_location_label: entry.location ? getLocationLabel(entry.location) : null,
          to_location_label: getLocationLabel(selectedMoveLocation),
          item_name: entry.item_name || null,
          size: entry.size || null,
          sku_id: entry.sku_id || null,
          created_by: updatedBy,
        })

        if (movementError) {
          failure = movementError.message
          break
        }

        movedIds.push(String(entry.id))
      }

      if (movedIds.length > 0) {
        const movedSet = new Set(movedIds)
        setSelectedTemporarySourceIds((current) => current.filter((id) => !movedSet.has(String(id))))
        setSelectedCategoryRowIds((current) => current.filter((id) => !movedSet.has(String(id))))
      }
      await refreshInventoryData({ forceStorage: true })

      if (failure) {
        const remaining = moveModalEntries.filter((entry) => !movedIds.includes(String(entry.id)))
        setMoveModalEntries(remaining)
        setMoveModalEntry(remaining[0] || null)
        setMoveModalError(`${movedIds.length} of ${moveModalEntries.length} item(s) moved. ${failure}`)
      } else {
        closeMoveModal()
        setSuccess(`${movedIds.length} storage item(s) moved successfully.`)
      }
    } catch (moveError) {
      setMoveModalError(moveError.message || 'Unable to move the selected items.')
    } finally {
      setMoving(false)
    }
  }

  async function handleCategorySubmit(event) {
    event.preventDefault()

    if (!canCategorizeStorageItem || categoryModalEntries.length === 0) return

    setCategorizing(true)
    setCategoryModalError('')
    setError('')
    setSuccess('')

    if (categoryForm.categoryId && subCategoryOptions.length > 0 && !categoryForm.subCategoryId) {
      setCategoryModalError('Please choose the sub category first.')
      setCategorizing(false)
      return
    }

    if (categoryForm.subCategoryId && itemTypeOptions.length > 0 && !categoryForm.itemTypeId) {
      setCategoryModalError('Please choose the item type first.')
      setCategorizing(false)
      return
    }

    const nextCategoryId = categoryForm.itemTypeId
      ? Number(categoryForm.itemTypeId)
      : categoryForm.subCategoryId
        ? Number(categoryForm.subCategoryId)
        : categoryForm.categoryId
          ? Number(categoryForm.categoryId)
          : null
    const updatedAt = new Date().toISOString()
    const updatedBy = await getCurrentUserEmail()
    const entryIds = categoryModalEntries.map((entry) => entry.id).filter(Boolean)
    const entryIdSet = new Set(entryIds.map((id) => String(id)))

    if (entryIds.length === 0) {
      setCategoryModalError('No selected storage row found.')
      setCategorizing(false)
      return
    }

    const { error: updateError } = await supabase
      .from('warehouse_storage')
      .update({
        category_id: nextCategoryId,
        updated_by: updatedBy,
        updated_at: updatedAt,
      })
      .in('id', entryIds)

    if (updateError) {
      setCategoryModalError(
        isSchemaColumnError(updateError)
          ? 'Category column is not ready yet. Please run the storage category SQL first.'
          : updateError.message
      )
      setCategorizing(false)
      return
    }

    setStorageEntries((currentRows) => {
      const nextRows = currentRows.map((row) => (
        entryIdSet.has(String(row.id))
          ? {
              ...row,
              category_id: nextCategoryId,
              updated_at: updatedAt,
            }
          : row
      ))

      return setWarehouseStorageCache(nextRows)
    })
    setSelectedCategoryRowIds((currentIds) => currentIds.filter((id) => !entryIdSet.has(String(id))))
    setSuccess(`${entryIds.length} storage item(s) categorized successfully.`)
    setCategorizing(false)
    closeCategoryModal()
  }

  function getLocationLabel(location) {
    if (location.location_type === 'STORAGE_QUEUE') return 'Storage Queue / Arkline'
    return `${location.location_type} / ${location.location_id} / ${location.location_code} / ${location.sub_location}`
  }

  if (loading) {
    return <p style={styles.loading}>Loading inventory storage...</p>
  }

  return (
    <section style={styles.panel}>
      <div style={styles.pageHeader}>
        <div style={styles.headerCopy}>
          <p style={styles.eyebrow}>Warehouse</p>
          <div style={styles.titleRow}>
            <h1 style={styles.title}>Inventory Storage</h1>
            <div style={isCompactLayout ? styles.mobileHeaderActions : styles.headerActions}>
              {storageAccess.warehouseMap ? (
              <Link
                href="/dashboard/storage/warehouse-map"
                style={styles.iconActionButton}
                title="Warehouse Map"
                aria-label="Warehouse Map"
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                  <path d="M9 18 3 21V6l6-3 6 3 6-3v15l-6 3-6-3Z" />
                  <path d="M9 3v15" />
                  <path d="M15 6v15" />
                </svg>
              </Link>
              ) : null}
              {storageAccess.brandLookup ? (
              <button
                type="button"
                onClick={() => {
                  setIsBrandLookupOpen(true)
                  setBrandLookupMode('brand')
                  setBrandLookupSearch('')
                }}
                style={styles.iconActionButton}
                title="Brand Lookup"
                aria-label="Brand Lookup"
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                  <path d="M7 7h10" />
                  <path d="M7 12h7" />
                  <path d="M7 17h4" />
                  <path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
                </svg>
              </button>
              ) : null}
              {canCategorizeStorageItem ? (
              <button
                type="button"
                onClick={() => openCategoryModal(selectedCategoryRows)}
                style={{
                  ...styles.iconActionButton,
                  ...styles.iconActionButtonWithBadge,
                  ...(!canCategorizeSelectedStockGroup ? styles.iconActionButtonDisabled : {}),
                }}
                title={canCategorizeSelectedStockGroup ? 'Set Item Category' : selectedCategoryRows.length ? 'Select items from one storage group' : 'Select stock items first'}
                aria-label="Set Item Category"
                disabled={!canCategorizeSelectedStockGroup}
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                  <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
                  <path d="M7.5 7.5h.01" />
                </svg>
                {canCategorizeSelectedStockGroup ? (
                  <span style={styles.actionBadge}>{selectedCategoryGroupCount}</span>
                ) : null}
              </button>
              ) : null}
              {canViewShelvingUpload ? (
              <button
                type="button"
                onClick={() => {
                  setIsShelvingUploadModalOpen(true)
                  refreshInventoryData({ showLoading: false, forceStorage: true })
                }}
                style={styles.iconActionButton}
                title="Upload"
                aria-label="Open Shelving Upload"
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                  <path d="M12 16V4" />
                  <path d="m7 9 5-5 5 5" />
                  <path d="M5 20h14" />
                </svg>
              </button>
              ) : null}
            </div>
          </div>
          <p style={styles.subtitle}>Track stored items, inspect recent stock activity, and register new warehouse entries.</p>
        </div>

        <div style={styles.metricsGrid}>
          <div style={styles.compactMetricCard}>
            <span style={styles.kpiValueLabel}>Pallet Qty</span>
            <strong style={{ ...styles.kpiValue, ...styles.compactMetricValue }}>{palletQty}</strong>
          </div>
          <div style={styles.compactMetricCard}>
            <span style={styles.kpiValueLabel}>Shelving Qty</span>
            <strong style={{ ...styles.kpiValue, ...styles.compactMetricValue }}>{shelvingQty}</strong>
          </div>
          <div style={{ ...styles.compactMetricCard, ...styles.totalMetricCard }}>
            <span style={styles.totalMetricLabel}>Total Qty</span>
            <strong style={{ ...styles.kpiValue, ...styles.totalMetricValue }}>{totalQty}</strong>
          </div>
        </div>
      </div>

      <div style={styles.card}>
        <div style={styles.storageTabs}>
          <div
            style={isCompactLayout
              ? { ...styles.storageTabList, ...styles.storageTabListCompact }
              : styles.storageTabList}
          >
            {storagePrimaryTabItems.map(([mode, label]) => (
              <div
                key={mode}
                style={{ ...styles.storagePrimaryTabWrap, ...(isCompactLayout ? styles.storagePrimaryTabWrapCompact : {}) }}
              >
              <button
                type="button"
                onClick={() => {
                  setActiveListMode(
                    mode === 'storage-location'
                      ? (isStorageLocationMode ? visibleListMode : storageLocationTabItems[0]?.[0] || 'stock')
                      : mode === 'storage-history'
                        ? (isStorageHistoryMode ? visibleListMode : storageHistoryTabItems[0]?.[0] || 'history')
                      : mode
                  )
                  setStockPage(1)
                  setQueuePage(1)
                  setRejectPage(1)
                }}
                style={{
                  ...styles.storageTabButton,
                  ...(isCompactLayout ? styles.storageTabButtonCompact : {}),
                  ...(mode === 'storage-location' && !isCompactLayout ? styles.storageTabButtonWithGuide : {}),
                  ...(visiblePrimaryTabMode === mode ? styles.storageTabButtonActive : {}),
                }}
              >
                <span style={{ ...styles.storageTabLabel, ...(mode === 'storage-location' && isCompactLayout ? styles.storageTabLabelWithGuideCompact : {}) }}>{label}</span>
                {visiblePrimaryTabMode === mode ? <span style={styles.storageTabUnderline} /> : null}
              </button>
              {mode === 'storage-location' ? <StorageLocationHelpButton onClick={() => setShowStorageLocationGuide(true)} /> : null}
              </div>
            ))}
          </div>

          <div style={styles.storageTabPanel}>
        {isStorageLocationMode ? (
          <div
            style={styles.storageWorkspaceTabs}
            aria-label="Storage Location views"
          >
            {storageLocationTabItems.map(([mode, label]) => {
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setActiveListMode(mode === 'queueing-area'
                      ? (storageAccess.storageQueue && queueingAreaMode === 'queue'
                          ? 'queue'
                          : storageAccess.shelvingQueue && queueingAreaMode === 'putaway-queue'
                            ? 'putaway-queue'
                          : storageAccess.storageQueue ? 'queue' : 'putaway-queue')
                      : mode === 'temporary-area'
                        ? (storageAccess.tempSales && temporaryAreaMode === 'temporary-sales'
                            ? 'temporary-sales'
                            : storageAccess.tempReturKeeping && temporaryAreaMode === 'temporary-retur'
                              ? 'temporary-retur'
                            : storageAccess.tempSales ? 'temporary-sales' : 'temporary-retur')
                        : mode)
                    setStockPage(1)
                    setQueuePage(1)
                    setRejectPage(1)
                  }}
                  style={{
                    ...styles.storageWorkspaceTabButton,
                    ...(visibleStorageLocationTabMode === mode ? styles.storageWorkspaceTabButtonActive : {}),
                  }}
                  aria-pressed={visibleStorageLocationTabMode === mode}
                >
                  <span>{label}</span>
                </button>
              )
            })}
          </div>
        ) : null}
        {isStorageHistoryMode ? (
          <div style={styles.storageWorkspaceTabs} aria-label="Storage History views">
            {storageHistoryTabItems.map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setActiveListMode(mode)
                  setStockPage(1)
                }}
                style={{
                  ...styles.storageWorkspaceTabButton,
                  ...(visibleListMode === mode ? styles.storageWorkspaceTabButtonActive : {}),
                }}
                aria-pressed={visibleListMode === mode}
              >
                <span>{label}</span>
              </button>
            ))}
          </div>
        ) : null}
        {visibleStorageLocationTabMode === 'queueing-area' ? (
          <div className={rejectReleaseStyles.sourceHeading}>
            {storageAccess.storageQueue && storageAccess.shelvingQueue ? <button type="button" role="switch" aria-label="Use Shelving Queue" aria-checked={visibleListMode === 'putaway-queue'} className={rejectReleaseStyles.sourceSwitch} onClick={() => {
              const nextMode = visibleListMode === 'queue' ? 'putaway-queue' : 'queue'
              setQueueingAreaMode(nextMode)
              setActiveListMode(nextMode)
              setQueuePage(1)
            }}>
              <span data-active={visibleListMode === 'queue'}>Storage Que.</span>
              <i aria-hidden="true" />
              <span data-active={visibleListMode === 'putaway-queue'}>Shelving Que.</span>
            </button> : null}
            <div className={rejectReleaseStyles.headingTitleRow}>
              <h2 className={arklineReportStyles.sectionTitle}>{visibleListMode === 'putaway-queue' ? 'Shelving Queue' : 'Storage Queue'}</h2>
            </div>
          </div>
        ) : null}
        {visibleListMode === 'stock' ? (
          <div className={rejectReleaseStyles.sourceHeading}>
            <button type="button" role="switch" aria-label="Show stock quantity matrix" aria-checked={stockViewMode === 'quantity'} className={rejectReleaseStyles.sourceSwitch} onClick={() => {
              const nextMode = stockViewMode === 'location' ? 'quantity' : 'location'
              setStockViewMode(nextMode)
              setStockPage(1)
              setSelectedTemporarySourceIds([])
              setSelectedCategoryRowIds([])
              if (nextMode === 'quantity') setFilters((current) => ({ ...current, locationType: '', locationId: '', locationCode: '', locationName: '', subLocation: '' }))
            }}>
              <span data-active={stockViewMode === 'location'}>Location</span>
              <i aria-hidden="true" />
              <span data-active={stockViewMode === 'quantity'}>Quantity</span>
            </button>
            <div className={rejectReleaseStyles.headingTitleRow}>
              <h2 className={arklineReportStyles.sectionTitle}>Current Stock</h2>
            </div>
          </div>
        ) : null}
        {isTemporaryAreaMode ? (
          <div className={rejectReleaseStyles.sourceHeading}>
            {storageAccess.tempSales && storageAccess.tempReturKeeping ? <button type="button" role="switch" aria-label="Use Temp. Retur Keeping" aria-checked={visibleListMode === 'temporary-retur'} className={rejectReleaseStyles.sourceSwitch} onClick={() => {
              const nextMode = visibleListMode === 'temporary-sales' ? 'temporary-retur' : 'temporary-sales'
              setTemporaryAreaMode(nextMode)
              setActiveListMode(nextMode)
              setTemporarySalesStatus('')
              setSelectedTemporarySalesIds([])
            }}>
              <span data-active={visibleListMode === 'temporary-sales'}>Temp. Sales Area <b style={styles.temporaryModeBadge}>{temporaryAreaBadgeCounts.sales}</b></span>
              <i aria-hidden="true" />
              <span data-active={visibleListMode === 'temporary-retur'}>Temp. Retur Keeping <b style={styles.temporaryModeBadge}>{temporaryAreaBadgeCounts.retur}</b></span>
            </button> : null}
            <div className={rejectReleaseStyles.headingTitleRow}>
              <h2 className={arklineReportStyles.sectionTitle}>{visibleListMode === 'temporary-retur' ? 'Temp. Retur Keeping' : 'Temp. Sales Area'}</h2>
            </div>
          </div>
        ) : null}
        {visibleListMode === 'reject-storage' ? (
          <div className={rejectReleaseStyles.sourceHeading}>
            <button type="button" role="switch" aria-label="Use Arkline reject storage" aria-checked={rejectStorageSource === 'arkline'} className={rejectReleaseStyles.sourceSwitch} onClick={() => setRejectStorageSource((source) => source === 'regular' ? 'arkline' : 'regular')}>
              <span data-active={rejectStorageSource === 'regular'}>Reguler</span>
              <i aria-hidden="true" />
              <span data-active={rejectStorageSource === 'arkline'}>Arkline</span>
            </button>
            <div className={rejectReleaseStyles.headingTitleRow}>
              <h2 className={arklineReportStyles.sectionTitle}>Reject Storage</h2>
              {rejectStorageSource === 'arkline' ? (
                <div className={rejectReleaseStyles.viewToggle} role="group" aria-label="Arkline reject storage view">
                  {['koli', 'model'].map((mode) => (
                    <button key={mode} type="button" aria-pressed={arklineRejectViewMode === mode} onClick={() => setArklineRejectViewMode(mode)}>{mode === 'koli' ? 'Koli' : 'Model'}</button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {visibleListMode === 'product-directory' ? (
          <ProductDirectoryClient
            embedded
            activeSection="directory"
            canManage={canManageProductDirectory}
            lockedGroup={lockedStorageGroup}
          />
        ) : visibleListMode === 'stock-opname' ? (
          <StockOpnameClient canCount={Boolean(storageAccess.stockOpnameCount)} canPost={Boolean(storageAccess.stockOpnamePost)} currentUserId={storageAccess.currentUserId} onStockChanged={() => refreshInventoryData({ forceStorage: true })} />
        ) : visibleListMode === 'loans' ? (
          <WarehouseLoansClient
            currentUserId={storageAccess.currentUserId}
            isAdmin={Boolean(storageAccess.isAdmin)}
            userProfilesByEmail={userProfilesByEmail}
            canManage={Boolean(storageAccess.productLoansEdit)}
            canRequest={Boolean(storageAccess.productLoansAdd)}
            openNewRequestOnMount={initialLoanRequestOpen && Boolean(storageAccess.productLoansAdd)}
            defaultGroup={lockedStorageGroup || 'MOB'}
            storageRows={storageRows}
            queueRows={storageQueueRows}
            locations={rackLocations}
            arklineProducts={arklineProducts}
            onStockChanged={() => refreshInventoryData({ forceStorage: true })}
          />
        ) : visibleListMode === 'packaging-supplies' ? (
          <PackagingSuppliesClient canReorder={Boolean(storageAccess.canReorderPackaging)} qrItemId={searchParams.get('packaging_item')} />
        ) : visibleListMode === 'release-history' ? (
          <StorageReleaseHistory regularItems={regularReleaseItems} allowRegular={!storageAccess.arklineStockOnly} getReleasedBy={getDisplayNameByEmail} />
        ) : visibleListMode === 'reject-storage' && rejectStorageSource === 'arkline' ? (
          <ArklineRejectionStoragePanel userEmail={storageAccess.currentUserEmail} canAdd={canAddRejectStorage} canRelease={canEditRejectStorage} storageViewMode={arklineRejectViewMode} />
        ) : (
          <>
        {isTemporaryAreaMode ? (
          <div style={styles.temporarySalesShell}>
            <div
              style={isCompactLayout
                ? { ...styles.temporarySalesKpiGrid, ...styles.temporarySalesKpiGridCompact }
                : styles.temporarySalesKpiGrid}
            >
              {[
                ['Waiting Action', temporarySalesStats.waiting, styles.temporarySalesKpiWaiting],
                ['In Temporary Area', temporarySalesStats.inArea, styles.temporarySalesKpiActive],
                ['Due Soon', temporarySalesStats.dueSoon, styles.temporarySalesKpiDue],
                ['Overdue', temporarySalesStats.overdue, styles.temporarySalesKpiOverdue],
              ].map(([label, value, accentStyle]) => (
                <div key={label} style={{ ...styles.temporarySalesKpiCard, ...accentStyle }}>
                  <span style={styles.temporarySalesKpiLabel}>{label}</span>
                  <strong style={styles.temporarySalesKpiValue}>{value}</strong>
                </div>
              ))}
            </div>

            <div
              style={isCompactLayout
                ? { ...styles.temporarySalesToolbar, ...styles.temporarySalesToolbarCompact }
                : styles.temporarySalesToolbar}
            >
              <div style={styles.field}>
                <label style={styles.label}>Search</label>
                <input
                  value={temporarySalesSearch}
                  onChange={(event) => setTemporarySalesSearch(event.target.value.toUpperCase())}
                  style={styles.input}
                  placeholder="Search product, SKU, or source location"
                />
              </div>
              <div style={styles.field}>
                <label style={styles.label}>Group</label>
                <div style={{ ...styles.storageGroupToggleGrid, ...styles.queueAreaGroupToggleGrid, ...(lockedStorageGroup ? styles.queueAreaGroupToggleLocked : {}) }} aria-label="Temporary area group filter">
                  {(lockedStorageGroup ? [lockedStorageGroup] : STORAGE_GROUP_FILTERS).map((groupCode) => {
                    const shortLabel = groupCode === 'ARKLINE' ? 'ARK' : groupCode
                    const isActive = normalizeFilterValue(temporarySalesGroup) === normalizeFilterValue(groupCode)

                    return (
                      <button
                        key={groupCode}
                        type="button"
                        disabled={Boolean(lockedStorageGroup)}
                        onClick={() => setTemporarySalesGroup((current) => normalizeFilterValue(current) === groupCode ? '' : groupCode)}
                        style={{
                          ...styles.storageGroupToggleButton,
                          ...(isActive ? styles.storageGroupToggleButtonActive : {}),
                          ...(lockedStorageGroup ? styles.storageGroupToggleButtonLocked : {}),
                          ...styles.queueAreaGroupToggleButton,
                        }}
                        aria-pressed={isActive}
                      >
                        {shortLabel}
                      </button>
                    )
                  })}
                </div>
              </div>
                <div style={styles.field}>
                  <label style={styles.label}>Status</label>
                   <div style={styles.temporarySalesStatusToggle} aria-label="Temporary area status filter">
                     {[
                      ['waiting', 'Waiting'],
                      ['in-area', 'In Area'],
                      ['due-soon', 'Due Soon'],
                      ['overdue', 'Overdue'],
                      ['completed', 'Completed'],
                     ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                       disabled={visibleListMode === 'temporary-retur' && ['waiting', 'completed'].includes(value)}
                      onClick={() => setTemporarySalesStatus((current) => current === value ? '' : value)}
                      style={{
                        ...styles.temporarySalesStatusButton,
                        ...(temporarySalesStatus === value ? styles.temporarySalesStatusButtonActive : {}),
                         ...(visibleListMode === 'temporary-retur' && ['waiting', 'completed'].includes(value) ? styles.temporarySalesStatusButtonDisabled : {}),
                      }}
                      aria-pressed={temporarySalesStatus === value}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div style={isCompactLayout ? styles.temporarySalesResetCompact : styles.toolbarIconField}>
                <button
                  type="button"
                  onClick={() => {
                    setTemporarySalesSearch('')
                    setTemporarySalesStatus('')
                    setTemporarySalesGroup('')
                    setSelectedTemporarySalesIds([])
                  }}
                  style={styles.iconResetButton}
                  title="Clear Temporary Sales Filters"
                  aria-label="Clear Temporary Sales Filters"
                >
                  <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                    <path d="M3 12a9 9 0 0 1 15.4-6.4L21 8" />
                    <path d="M21 3v5h-5" />
                    <path d="M21 12a9 9 0 0 1-15.4 6.4L3 16" />
                    <path d="M3 21v-5h5" />
                  </svg>
                </button>
              </div>
              <div style={styles.temporarySalesToolbarAction}>
                <button
                  type="button"
                  onClick={openTemporaryStoreModal}
                  style={{
                    ...styles.iconAddButton,
                    ...styles.iconActionButtonWithBadge,
                    ...(selectedTemporarySalesIds.length === 0 ? styles.iconActionButtonDisabled : {}),
                  }}
                  title="Store selected temporary items"
                  aria-label="Store selected temporary items"
                  disabled={selectedTemporarySalesIds.length === 0}
                >
                  <span style={styles.storeEmoji} aria-hidden="true">🛒</span>
                  {selectedTemporarySalesIds.length > 0 ? <span style={styles.actionBadge}>{selectedTemporarySalesIds.length}</span> : null}
                </button>
              </div>
            </div>
          </div>
        ) : (
        <div
          className={visibleListMode === 'reject-storage' ? `${arklineReportStyles.rejectStorageFields} ${arklineReportStyles.rejectStorageToolbar}` : undefined}
          style={{
            ...styles.searchToolbar,
            ...(visibleListMode === 'movement-history' ? styles.movementHistorySearchToolbar : {}),
            ...(['queue', 'putaway-queue'].includes(visibleListMode) ? styles.queueAreaSearchToolbar : {}),
            ...(visibleListMode === 'stock'
              ? stockViewMode === 'quantity'
                ? canRegisterStorageItem ? styles.stockSearchToolbarWithRegistration : styles.stockSearchToolbar
                : canRegisterStorageItem || canTakeStorageItem
                ? styles.stockSearchToolbarWithAction
                : styles.stockSearchToolbar
              : {}),
            ...(visibleListMode === 'reject-storage'
              ? { gridTemplateColumns: `minmax(0, 1fr) repeat(${rejectToolbarButtonCount}, 35px)`, gap: '8px' }
              : {}),
            ...(isCompactLayout
              ? visibleListMode === 'reject-storage'
                ? { gridTemplateColumns: `minmax(0, 1fr) repeat(${rejectToolbarButtonCount}, 35px)` }
                : ['queue', 'putaway-queue'].includes(visibleListMode)
                  ? styles.queueAreaSearchToolbarCompact
                : visibleListMode === 'stock'
                  ? styles.mobileStockSearchToolbarCompact
                  : styles.searchToolbarCompact
              : {}),
            ...(isCompactLayout && visibleListMode === 'movement-history' ? styles.movementHistorySearchToolbarCompact : {}),
          }}
        >
          <div style={visibleListMode === 'movement-history' && isCompactLayout ? { ...styles.field, ...styles.movementHistorySearchFieldCompact } : visibleListMode === 'stock' && isCompactLayout ? styles.mobileProductSearchField : ['queue', 'putaway-queue'].includes(visibleListMode) && isCompactLayout ? styles.queueAreaMobileSearchField : styles.field}>
            <div style={styles.searchLabelRow}>
              <label style={styles.label}>Search</label>
              {visibleListMode === 'stock' ? (
                <div style={styles.searchLabelActions}>
                  <label style={styles.inlineUncategorizedControl}>
                    <input
                      type="checkbox"
                      name="uncategorized"
                      checked={filters.uncategorized}
                      onChange={handleFilterChange}
                      style={styles.rowCheckbox}
                    />
                    <span>Uncategorized</span>
                  </label>
                  <button type="button" onClick={clearFilters} style={styles.textResetButton}>
                    Reset
                  </button>
                </div>
              ) : null}
            </div>
            <input
              value={productSearch}
              onChange={(event) => {
                setProductSearch(event.target.value.toUpperCase())
                setStockPage(1)
                setQueuePage(1)
                setPutawayPage(1)
                setRejectPage(1)
              }}
              style={styles.input}
              placeholder={visibleListMode === 'reject-storage' ? 'Search koli, product, size, grade, or note' : visibleListMode === 'queue' ? 'Search item, SKU, GRN, or koli' : visibleListMode === 'putaway-queue' ? 'Search item, SKU, or source location' : 'Search product, GRN, or SKU'}
            />
          </div>
          {visibleListMode === 'stock' ? (
            <div style={isCompactLayout ? styles.mobileToolbarQtyField : styles.toolbarQtyField}>
              <span style={styles.filteredQtyCard}>
                 <span style={styles.filteredQtyLabel}>Filtered Qty</span>
                <strong style={styles.filteredQtyValue}>{filteredQty}</strong>
              </span>
            </div>
          ) : null}
          {['queue', 'putaway-queue'].includes(visibleListMode) ? (
            <>
              <div style={styles.field}>
                <label style={styles.label}>Group</label>
                <div style={{ ...styles.storageGroupToggleGrid, ...styles.queueAreaGroupToggleGrid, ...(lockedStorageGroup ? styles.queueAreaGroupToggleLocked : {}) }} aria-label="Queue group filter">
                  {(lockedStorageGroup ? [lockedStorageGroup] : STORAGE_GROUP_FILTERS).map((groupCode) => {
                    const isActive = normalizeFilterValue(visibleListMode === 'queue' ? queueFilters.group : shelvingQueueGroup) === groupCode
                    return <button key={groupCode} type="button" disabled={Boolean(lockedStorageGroup)} aria-pressed={isActive}
                      onClick={() => {
                        if (visibleListMode === 'queue') handleQueueFilterChange('group', groupCode, { toggle: true })
                        else {
                          setShelvingQueueGroup((current) => normalizeFilterValue(current) === groupCode ? '' : groupCode)
                          setPutawayPage(1)
                        }
                      }}
                      style={{ ...styles.storageGroupToggleButton, ...(isActive ? styles.storageGroupToggleButtonActive : {}), ...(lockedStorageGroup ? styles.storageGroupToggleButtonLocked : {}), ...styles.queueAreaGroupToggleButton }}>
                      {groupCode === 'ARKLINE' ? 'ARK' : groupCode}
                    </button>
                  })}
                </div>
              </div>
              <div style={styles.queueAreaToolbarActions}>
                {canStoreQueueItem ? <button type="button" onClick={visibleListMode === 'queue' ? openSelectedQueueModal : openSelectedPutawayModal}
                  style={{ ...styles.iconAddButton, ...styles.queueToolbarButton, ...styles.iconActionButtonWithBadge, ...((visibleListMode === 'queue' ? selectedQueueEntries.length : selectedPutawayEntries.length) === 0 ? styles.iconActionButtonDisabled : {}) }}
                  title={visibleListMode === 'queue' ? 'Store selected queue koli' : 'Store selected shelving items'}
                  aria-label={visibleListMode === 'queue' ? 'Store selected queue koli' : 'Store selected shelving items'}
                  disabled={(visibleListMode === 'queue' ? selectedQueueEntries.length : selectedPutawayEntries.length) === 0}>
                  <span style={styles.storeEmoji} aria-hidden="true">🛒</span>
                  {(visibleListMode === 'queue' ? selectedQueueEntries.length : selectedPutawayEntries.length) > 0 ? <span style={styles.actionBadge}>{visibleListMode === 'queue' ? selectedQueueEntries.length : selectedPutawayEntries.length}</span> : null}
                </button> : null}
                {(canTakeStorageItem || visibleListMode === 'putaway-queue') ? <button type="button" onClick={() => openTemporaryDestinationModal('queue')}
                  style={{ ...styles.iconChecklistButton, ...styles.queueToolbarButton, ...styles.iconActionButtonWithBadge, ...(visibleListMode === 'putaway-queue' || selectedQueueEntries.length === 0 || selectedQueueEntries.some((entry) => normalizeFilterValue(entry.storing_type) === 'ARKLINE') ? styles.iconActionButtonDisabled : {}) }}
                  title={visibleListMode === 'putaway-queue' || selectedQueueEntries.some((entry) => normalizeFilterValue(entry.storing_type) === 'ARKLINE') ? 'Unavailable for Arkline or Shelving Queue' : 'Add selected items to Temp. Sales Area'}
                  aria-label="Add selected items to Temp. Sales Area"
                  disabled={visibleListMode === 'putaway-queue' || selectedQueueEntries.length === 0 || selectedQueueEntries.some((entry) => normalizeFilterValue(entry.storing_type) === 'ARKLINE')}>
                  <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                    <path d="M8 3h8" /><path d="M9 3v3h6V3" /><path d="M6 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-1-2h-1" /><path d="m7 12 2 2 4-4" /><path d="M7 17h8" />
                  </svg>
                  {visibleListMode === 'queue' && selectedQueueEntries.length > 0 ? <span style={styles.actionBadge}>{selectedQueueEntries.length}</span> : null}
                </button> : null}
                <button type="button" onClick={visibleListMode === 'queue' ? clearQueueFilters : () => { setProductSearch(''); setShelvingQueueGroup(lockedStorageGroup); setSelectedPutawayIds([]); setPutawayPage(1) }}
                  style={{ ...styles.iconResetButton, ...styles.queueToolbarButton }} title="Clear Queue Filters" aria-label="Clear Queue Filters">
                  <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                    <path d="M3 12a9 9 0 0 1 15.4-6.4L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16" /><path d="M3 21v-5h5" />
                  </svg>
                </button>
              </div>
            </>
          ) : null}
          {visibleListMode === 'stock' && canRegisterStorageItem ? (
            <div style={styles.toolbarActionField}>
              <button
                type="button"
                onClick={openRegisterModal}
                style={styles.iconAddButton}
                title="Item Registration"
                aria-label="Open Item Registration"
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16h16V8l-6-6Z" />
                  <path d="M14 2v6h6" />
                  <path d="M12 11v6" />
                  <path d="M9 14h6" />
                </svg>
              </button>
            </div>
          ) : null}
          {visibleListMode === 'stock' && stockViewMode === 'location' && canTakeStorageItem ? (
            <div style={styles.toolbarActionField}>
              <button
                type="button"
                onClick={() => openTemporaryDestinationModal('stock')}
                style={canActOnSelectedStockGroup
                  ? { ...styles.iconChecklistButton, ...styles.iconActionButtonWithBadge }
                  : { ...styles.iconChecklistButton, ...styles.iconActionButtonWithBadge, ...styles.iconActionButtonDisabled }}
                title={canActOnSelectedStockGroup ? 'Add selected items to Temp. Sales Area' : selectedMoveRows.length ? 'Select items from one storage group' : 'Select stock items first'}
                aria-label="Add selected items to Temp. Sales Area"
                disabled={!canActOnSelectedStockGroup}
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M8 3h8" />
                  <path d="M9 3v3h6V3" />
                  <path d="M6 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1" />
                  <path d="m7 12 2 2 4-4" />
                  <path d="M7 17h8" />
                </svg>
                {canActOnSelectedStockGroup ? <span style={styles.actionBadge}>{selectedStockGroupCount}</span> : null}
              </button>
            </div>
          ) : null}
          {visibleListMode === 'stock' && stockViewMode === 'location' && canMoveStorageItem ? (
            <div style={styles.toolbarActionField}>
              <button
                type="button"
                onClick={() => openMoveModal(selectedMoveRows)}
                style={{
                  ...styles.iconActionButton,
                  width: '44px',
                  height: '44px',
                  borderRadius: '10px',
                  ...styles.iconActionButtonWithBadge,
                  ...(!canActOnSelectedStockGroup ? styles.iconActionButtonDisabled : {}),
                }}
                title={canActOnSelectedStockGroup ? 'Move selected items to one location' : selectedMoveRows.length ? 'Select items from one storage group' : 'Select stock items first'}
                aria-label="Move selected items to one location"
                disabled={!canActOnSelectedStockGroup}
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                  <path d="M4 12h16" />
                  <path d="m15 7 5 5-5 5" />
                  <path d="M4 6h8" />
                  <path d="M4 18h8" />
                </svg>
                {canActOnSelectedStockGroup ? <span style={styles.actionBadge}>{selectedStockGroupCount}</span> : null}
              </button>
            </div>
          ) : null}
          {visibleListMode === 'stock' && stockViewMode === 'location' && canMoveStorageItem ? (
            <div style={styles.toolbarActionField}>
              <button
                type="button"
                onClick={() => openReqcModal(selectedMoveRows)}
                style={{ ...styles.iconActionButton, width: '44px', height: '44px', borderRadius: '10px', ...styles.iconActionButtonWithBadge, ...(!canMoveSelectionToReqc ? styles.iconActionButtonDisabled : {}) }}
                title={canMoveSelectionToReqc ? 'Move selected items to Re-QC Reguler' : selectedMoveRows.length ? 'Deselect Arkline items to use Re-QC Reguler' : 'Select stock items first'}
                aria-label="Move selected items to Re-QC Reguler"
                disabled={!canMoveSelectionToReqc}
              >
                <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                    <circle cx="11" cy="11" r="6" />
                    <path d="m20 20-4.2-4.2" />
                </svg>
                {canMoveSelectionToReqc ? <span style={styles.actionBadge}>{selectedStockGroupCount}</span> : null}
              </button>
            </div>
          ) : null}
          {visibleListMode === 'reject-storage' && canAddRejectStorage ? (
            <div style={styles.rejectToolbarActionField}>
              <button
                type="button"
                onClick={() => openRejectModal()}
                style={styles.iconAddButton}
                title="Add Reject Koli"
                aria-label="Add Reject Koli"
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              </button>
            </div>
          ) : null}
          {visibleListMode === 'reject-storage' && canEditRejectStorage ? (
            <div style={styles.rejectToolbarActionField}>
              <button type="button" className={rejectReleaseStyles.releaseButton} onClick={() => setRejectReleaseEntryId('all')} disabled={!rejectReleaseReady || !regularReleaseItems.some((item) => item.available > 0)} title="Release from Koli" aria-label="Release from Koli">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14" /><path d="m12 6 6 6-6 6" /><path d="M20 4v16" /></svg>
              </button>
            </div>
          ) : null}
          {visibleListMode === 'reject-storage' && canEditRejectStorage ? (
            <div style={styles.rejectToolbarActionField}>
              <button
                type="button"
                onClick={handleSelectedRejectPost}
                style={canPostSelectedRejectKoli && !savingReject ? styles.iconResetButton : styles.iconResetButtonDisabled}
                title="Post Selected Reject Koli"
                aria-label="Post Selected Reject Koli"
                disabled={!canPostSelectedRejectKoli || savingReject}
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                {selectedRejectKoliGroups.length > 0 ? <span style={styles.actionBadge}>{selectedRejectKoliGroups.length}</span> : null}
              </button>
            </div>
          ) : null}
          {visibleListMode === 'reject-storage' ? (
            <div style={styles.rejectToolbarActionField}>
              <button
                type="button"
                onClick={handleRejectPrintSelected}
                style={canPrintSelectedRejectKoli ? styles.iconResetButton : styles.iconResetButtonDisabled}
                title="Print Selected Reject Koli"
                aria-label="Print Selected Reject Koli"
                disabled={!canPrintSelectedRejectKoli}
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M6 9V2h12v7" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <path d="M6 14h12v8H6z" />
                </svg>
                {selectedRejectKoliGroups.length > 0 ? <span style={styles.actionBadge}>{selectedRejectKoliGroups.length}</span> : null}
              </button>
            </div>
          ) : null}
          {visibleListMode === 'reject-storage' ? (
            <div style={styles.rejectToolbarIconField}>
              <button type="button" onClick={clearRejectFilters} style={styles.iconResetButton} title="Clear Search" aria-label="Clear Search">
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M3 12a9 9 0 0 1 15.4-6.4L21 8" />
                  <path d="M21 3v5h-5" />
                  <path d="M21 12a9 9 0 0 1-15.4 6.4L3 16" />
                  <path d="M3 21v-5h5" />
                </svg>
              </button>
            </div>
          ) : null}
          {visibleListMode === 'movement-history' ? (
            <div style={styles.field}>
              <label htmlFor="storage-movement-group-filter" style={styles.label}>Group</label>
              <select
                id="storage-movement-group-filter"
                value={lockedStorageGroup || movementGroupFilter}
                onChange={(event) => setMovementGroupFilter(event.target.value)}
                disabled={Boolean(lockedStorageGroup)}
                style={styles.select}
              >
                {!lockedStorageGroup ? <option value="">All groups</option> : null}
                {(lockedStorageGroup ? [lockedStorageGroup] : STORAGE_GROUP_FILTERS).map((groupCode) => (
                  <option key={groupCode} value={groupCode}>{groupCode}</option>
                ))}
              </select>
            </div>
          ) : null}
          {visibleListMode === 'movement-history' ? (
            <div style={styles.field}>
              <div style={styles.movementLabelRow}>
                <label htmlFor="storage-movement-filter" style={styles.label}>Movement</label>
                <button
                  type="button"
                  className={storageGuideStyles.helpButton}
                  style={{ position: 'static', flex: 'none' }}
                  onClick={() => setShowStorageMovementGuide(true)}
                  aria-label="Lihat penjelasan jenis movement"
                  title="Penjelasan movement"
                >?</button>
              </div>
              <select
                id="storage-movement-filter"
                value={movementTypeFilter}
                onChange={(event) => setMovementTypeFilter(event.target.value)}
                style={styles.select}
              >
                <option value="">All movements</option>
                {movementTypeOptions.map((movementType) => (
                  <option key={movementType} value={movementType}>{movementType.replaceAll('_', ' ')}</option>
                ))}
              </select>
            </div>
          ) : null}
          {['history', 'movement-history'].includes(visibleListMode) ? (
            <div style={visibleListMode === 'movement-history' ? styles.movementHistoryResetField : styles.toolbarIconField}>
              <button
                type="button"
                onClick={() => {
                  setProductSearch('')
                  setHistoryPickerFilter('')
                  setMovementTypeFilter('')
                  setMovementGroupFilter('')
                }}
                style={styles.iconResetButton}
                title="Reset filters"
                aria-label="Reset filters"
              >
                <svg viewBox="0 0 24 24" style={styles.resetIcon} aria-hidden="true">
                  <path d="M3 12a9 9 0 0 1 15.4-6.4L21 8" />
                  <path d="M21 3v5h-5" />
                  <path d="M21 12a9 9 0 0 1-15.4 6.4L3 16" />
                  <path d="M3 21v-5h5" />
                </svg>
              </button>
            </div>
          ) : null}
        </div>
        )}

        {visibleListMode === 'stock' ? (
          <>
        <div
          style={{
            ...styles.filtersGrid,
            ...styles.stockFiltersGrid,
            ...(stockViewMode === 'quantity' || !filters.locationType ? styles.stockFiltersGridAll : {}),
            ...(isCompactLayout ? styles.filtersGridCompact : {}),
          }}
        >
          <div style={{ ...styles.field, ...styles.typeField }}>
            <label style={styles.label}>Storage Type</label>
            <div style={{ ...styles.typeToggleGroup, height: '36px', minHeight: '36px', boxSizing: 'border-box' }}>
              {[
                ['PALLET', 'Pallet'],
                ['SHELVING', 'Shelving'],
              ].map(([option, label]) => (
                <button
                  key={option || 'ALL'}
                  type="button"
                  onClick={() =>
                    handleFilterChange({
                      target: {
                        name: 'locationType',
                        value: filters.locationType === option ? '' : option,
                        type: 'button',
                      },
                    })
                  }
                  style={{
                    ...styles.typeToggleButton,
                    ...(filters.locationType === option ? styles.typeToggleButtonActive : {}),
                    height: '100%',
                    minHeight: 0,
                    boxSizing: 'border-box',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ ...styles.field, ...styles.compactFilterField }}>
            <label style={styles.label}>Group</label>
            <div style={{ ...styles.storageGroupToggleGrid, height: '36px', minHeight: '36px', boxSizing: 'border-box' }} aria-label="Current stock group filter">
              {(lockedStorageGroup ? [lockedStorageGroup] : STORAGE_GROUP_FILTERS).map((groupCode) => {
                const shortLabel = groupCode === 'ARKLINE' ? 'ARK' : groupCode
                const isActive = normalizeFilterValue(filters.groupCode) === normalizeFilterValue(groupCode)

                return (
                  <button
                    key={groupCode}
                    type="button"
                    disabled={Boolean(lockedStorageGroup)}
                    onClick={() => handleFilterChange({
                      target: {
                        name: 'groupCode',
                        value: groupCode,
                        type: 'button',
                      },
                    })}
                    style={{
                      ...styles.storageGroupToggleButton,
                      ...(isActive ? styles.storageGroupToggleButtonActive : {}),
                      ...(lockedStorageGroup ? styles.storageGroupToggleButtonLocked : {}),
                      height: '100%',
                      minHeight: 0,
                      boxSizing: 'border-box',
                    }}
                    aria-pressed={isActive}
                  >
                    {shortLabel}
                  </button>
                )
              })}
            </div>
          </div>

          {stockViewMode === 'location' && filters.locationType === 'PALLET' ? (
            <div style={{ ...styles.field, ...styles.compactFilterField }}>
              <label style={styles.label}>Warehouse Location</label>
              <select
                name="locationId"
                value={filters.locationId}
                onChange={handleFilterChange}
                style={{ ...styles.select, ...styles.compactFilterControl }}
              >
                <option value="">All Warehouses</option>
                {warehouseLocationOptions.map((option) => (
                  <option key={option} value={String(option)}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {stockViewMode === 'location' && filters.locationType === 'PALLET' ? (
            <div style={{ ...styles.field, ...styles.compactFilterField }}>
              <label style={styles.label}>Pallet Number</label>
              <input
                name="locationCode"
                value={filters.locationCode}
                onChange={handleFilterChange}
                onClick={() => clearFilterOnFilledClick('locationCode')}
                style={{ ...styles.input, ...styles.compactFilterControl }}
                list="location-code-options"
                placeholder="Type or select a pallet number"
              />
              <datalist id="location-code-options">
                {locationCodeOptions.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </div>
          ) : stockViewMode === 'location' && filters.locationType === 'SHELVING' ? (
            <div style={{ ...styles.field, ...styles.compactFilterField }}>
              <label style={styles.label}>Shelving Location</label>
              <input
                name="locationName"
                value={filters.locationName}
                onChange={handleFilterChange}
                style={{ ...styles.input, ...styles.compactFilterControl }}
                list="location-name-options"
                placeholder="Type or select a shelving location name"
              />
              <datalist id="location-name-options">
                {locationNameOptions.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </div>
          ) : null}

          {stockViewMode === 'location' && filters.locationType === 'PALLET' ? (
            <div style={{ ...styles.field, ...styles.compactFilterField }}>
              <label style={styles.label}>Carton Number</label>
              <input
                name="subLocation"
                value={filters.subLocation}
                onChange={handleFilterChange}
                onClick={() => clearFilterOnFilledClick('subLocation')}
                style={{ ...styles.input, ...styles.compactFilterControl }}
                list="sub-location-options"
                placeholder="Type or select a carton number"
              />
              <datalist id="sub-location-options">
                {subLocationOptions.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </div>
          ) : null}

          <div style={{ ...styles.field, ...styles.compactFilterField, ...styles.sizeFilterField }}>
            <label style={styles.label}>Size</label>
            <input
              name="size"
              value={filters.size}
              onChange={handleFilterChange}
              onClick={() => clearFilterOnFilledClick('size')}
              style={{ ...styles.input, ...styles.compactFilterControl }}
              list="size-filter-options"
              placeholder="Type or select a size"
            />
            <datalist id="size-filter-options">
              {sizeOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </div>

          <StockCategoryFilter label="Category" allLabel="All categories" value={filters.categoryId} options={stockCategoryOptions} disabled={filters.uncategorized} onChange={(value) => handleFilterChange({ target: { name: 'categoryId', value } })} />
          <StockCategoryFilter label="Sub Category" allLabel="All sub categories" value={filters.subCategoryId} options={stockSubCategoryOptions} disabled={filters.uncategorized || stockSubCategoryOptions.length === 0} onChange={(value) => handleFilterChange({ target: { name: 'subCategoryId', value } })} />
          <StockCategoryFilter label="Item Type" allLabel="All item types" value={filters.itemTypeId} options={stockItemTypeOptions} disabled={filters.uncategorized || stockItemTypeOptions.length === 0} onChange={(value) => handleFilterChange({ target: { name: 'itemTypeId', value } })} />

        </div>

            <div style={styles.filterFooter}>
              <p style={styles.summary}>
                Showing {stockDisplayRowCount ? stockPageStartIndex + 1 : 0}-{stockPageEndIndex} of {stockDisplayRowCount} {stockViewMode === 'quantity' ? 'product(s)' : 'item group(s)'}
              </p>
              <div style={styles.paginationControls}>
                <button
                  type="button"
                  onClick={() => setStockPage((prev) => Math.max(1, Math.min(prev, totalStockPages) - 1))}
                  style={safeStockPage <= 1 ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                  disabled={safeStockPage <= 1}
                >
                  Previous
                </button>
                <span style={styles.pageIndicator}>
                  Page {safeStockPage} of {totalStockPages}
                </span>
                <button
                  type="button"
                  onClick={() => setStockPage((prev) => Math.min(totalStockPages, Math.min(prev, totalStockPages) + 1))}
                  style={safeStockPage >= totalStockPages ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                  disabled={safeStockPage >= totalStockPages}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        ) : visibleListMode === 'queue' ? (
          <div style={{ ...styles.historyToolbar, ...styles.queueFooterToolbar }}>
            <p style={styles.summary}>
              Showing {filteredQueueRows.length ? queuePageStartIndex + 1 : 0}-{queuePageEndIndex} of {filteredQueueRows.length} storage queue koli
            </p>
            <div style={styles.paginationControls}>
              <button
                type="button"
                onClick={() => setQueuePage((prev) => Math.max(1, Math.min(prev, totalQueuePages) - 1))}
                style={safeQueuePage <= 1 ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                disabled={safeQueuePage <= 1}
              >
                Previous
              </button>
              <span style={styles.pageIndicator}>
                Page {safeQueuePage} of {totalQueuePages}
              </span>
              <button
                type="button"
                onClick={() => setQueuePage((prev) => Math.min(totalQueuePages, Math.min(prev, totalQueuePages) + 1))}
                style={safeQueuePage >= totalQueuePages ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                disabled={safeQueuePage >= totalQueuePages}
              >
                Next
              </button>
            </div>
          </div>
        ) : visibleListMode === 'reject-storage' ? (
          <div style={styles.rejectFooterToolbar}>
            <div style={styles.rejectFooterSummary}>
              <p style={{ ...styles.summary, ...styles.rejectSummary }}>
                Showing {rejectKoliGroups.length ? rejectPageStartIndex + 1 : 0}-{rejectPageEndIndex} of {rejectKoliGroups.length} Koli
              </p>
              <span style={styles.rejectQtySummary}>Available Reject Qty: {totalRejectQty}</span>
            </div>
            <div style={styles.paginationControls}>
              <button
                type="button"
                onClick={() => setRejectPage((prev) => Math.max(1, Math.min(prev, totalRejectPages) - 1))}
                style={safeRejectPage <= 1 ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                disabled={safeRejectPage <= 1}
              >
                Previous
              </button>
              <span style={styles.pageIndicator}>
                Page {safeRejectPage} of {totalRejectPages}
              </span>
              <button
                type="button"
                onClick={() => setRejectPage((prev) => Math.min(totalRejectPages, Math.min(prev, totalRejectPages) + 1))}
                style={safeRejectPage >= totalRejectPages ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton}
                disabled={safeRejectPage >= totalRejectPages}
              >
                Next
              </button>
            </div>
          </div>
        ) : visibleListMode === 'putaway-queue' ? (
          <div style={{ ...styles.historyToolbar, ...styles.queueFooterToolbar }}>
            <p style={styles.summary}>Showing {filteredPutawayRows.length ? putawayPageStartIndex + 1 : 0}-{putawayPageEndIndex} of {filteredPutawayRows.length} shelving queue item(s)</p>
            <div style={styles.paginationControls}>
              <button type="button" onClick={() => setPutawayPage((prev) => Math.max(1, Math.min(prev, totalPutawayPages) - 1))}
                style={safePutawayPage <= 1 ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton} disabled={safePutawayPage <= 1}>Previous</button>
              <span style={styles.pageIndicator}>Page {safePutawayPage} of {totalPutawayPages}</span>
              <button type="button" onClick={() => setPutawayPage((prev) => Math.min(totalPutawayPages, Math.min(prev, totalPutawayPages) + 1))}
                style={safePutawayPage >= totalPutawayPages ? { ...styles.paginationButton, ...styles.paginationButtonDisabled } : styles.paginationButton} disabled={safePutawayPage >= totalPutawayPages}>Next</button>
            </div>
          </div>
        ) : visibleListMode === 'movement-history' ? (
          <div style={styles.historyToolbar}>
            <p style={styles.summary}>Showing {filteredMovementRows.length} storage movement record(s)</p>
          </div>
        ) : isTemporaryAreaMode ? (
          <div style={styles.historyToolbar}>
            <p style={styles.summary}>Showing {filteredTemporarySalesRows.length} {visibleListMode === 'temporary-retur' ? 'temporary retur keeping' : 'temporary sales'} item record(s)</p>
          </div>
        ) : (
          <div style={styles.historyToolbar}>
            <p style={styles.summary}>
              Showing {visibleHistoryRows.length} most recent of {filteredHistoryRows.length} pick history record(s)
            </p>
          </div>
        )}

        {error ? <p style={styles.error}>{error}</p> : null}
        {visibleListMode === 'reject-storage' && rejectStorageSource === 'regular' && rejectReleaseError ? <p style={styles.error}>{rejectReleaseError}. Run supabase/reject_storage_outbound.sql if it has not been applied.</p> : null}
        {success ? <p style={styles.success}>{success}</p> : null}

        {isTemporaryAreaMode ? (
          <div style={styles.temporarySalesTables}>
            <div style={styles.tableWrap}>
              <table style={styles.temporarySalesTable}>
              <colgroup>
                {['4%', '19%', '7%', '9%', '14%', '12%', '9%', '14%', '12%'].map((width, index) => (
                  <col key={index} style={{ width }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh, ...styles.selectTh }}>
                    <input
                      type="checkbox"
                      checked={allVisibleTemporarySalesSelected}
                      onChange={(event) => setSelectedTemporarySalesIds(event.target.checked ? selectableTemporarySalesIds : [])}
                      style={styles.rowCheckbox}
                      aria-label="Select temporary sales items already in area"
                    />
                  </th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Item</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Size</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Qty</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Source Location</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Entered</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Age</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh }}>Status</th>
                  <th style={{ ...styles.th, ...styles.temporarySalesTh, ...styles.actionTh, width: '12%' }} aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filteredTemporarySalesRows.length > 0 ? filteredTemporarySalesRows.map((entry) => (
                  <tr key={entry.id}>
                    <td style={{ ...styles.td, ...styles.selectCell }}>
                      {normalizeFilterValue(entry.status) === 'IN_TEMPORARY_AREA' ? (
                        <input
                          type="checkbox"
                          checked={selectedTemporarySalesIds.includes(String(entry.id))}
                          onChange={(event) => toggleTemporarySalesSelection(entry.id, event.target.checked)}
                          style={styles.rowCheckbox}
                          aria-label={`Select ${entry.item_name || 'temporary sales item'}`}
                        />
                      ) : null}
                    </td>
                    <td style={{ ...styles.temporarySalesValueCell, textAlign: 'left' }}>
                      <div>{entry.sku_id ? `${entry.sku_id} | ` : ''}{entry.item_name || '-'}</div>
                      {visibleListMode === 'temporary-retur' && normalizeFilterValue(entry.priority_restock?.return_case?.status_barang) === 'CANCEL' ? (
                        <div style={styles.temporaryCancelledCaseNote}>
                          Case {entry.priority_restock.return_case.kode_kejadian || '-'} dibatalkan. Kembalikan ke lokasi yang sesuai.
                        </div>
                      ) : null}
                    </td>
                    <td style={styles.temporarySalesValueCell}>{entry.size || '-'}</td>
                    <td style={styles.temporarySalesValueCell}>{Number(entry.qty_in_area || 0)}</td>
                    <td style={styles.temporarySalesValueCell}>{entry.source_location_label || '-'}</td>
                    <td style={styles.temporarySalesValueCell}>{formatDateTime(entry.entered_at)}</td>
                    <td style={styles.temporarySalesValueCell}>{formatDateTime(entry.due_at)}</td>
                    <td style={styles.temporarySalesValueCell}>
                      <span style={getTemporaryStatusStyle(getTemporaryDisplayStatus(entry))}>
                        {getTemporaryDisplayStatus(entry).replaceAll('_', ' ')}
                      </span>
                    </td>
                    <td style={{ ...styles.td, ...styles.actionTd, width: '12%' }}>
                      <div style={styles.temporarySalesActionGroup}>
                        {normalizeFilterValue(entry.status) === 'WAITING' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openTemporaryMoveConfirm(entry)}
                              style={{ ...styles.tableIconButton, ...styles.temporaryMoveOutButton }}
                              title="Move item out to Temporary Sales Area"
                              aria-label="Move item out to Temporary Sales Area"
                            >
                              <span aria-hidden="true">↗</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTemporaryNotRequired(entry)}
                              style={{ ...styles.tableIconButton, ...styles.tableIconButtonDanger }}
                              title="Mark as not required"
                              aria-label="Mark as not required"
                            >
                              <span aria-hidden="true">×</span>
                            </button>
                          </>
                        ) : null}
                        {visibleListMode === 'temporary-retur' && normalizeFilterValue(entry.status) === 'IN_TEMPORARY_AREA' ? (
                          <button
                            type="button"
                            onClick={() => openTemporaryTakeOutModal(entry)}
                            style={{ ...styles.tableIconButton, ...styles.tableIconButtonDark }}
                            title="Take out item"
                            aria-label="Take out item"
                          >
                            <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                              <path d="M16 17l5-5-5-5" />
                              <path d="M21 12H9" />
                            </svg>
                          </button>
                        ) : null}
                        {visibleListMode === 'temporary-sales' && ['IN_TEMPORARY_AREA', 'COMPLETED'].includes(normalizeFilterValue(entry.status)) ? (
                          <button
                            type="button"
                            onClick={() => openTemporaryDiscrepancyModal(entry)}
                            style={styles.tableIconButton}
                            title="Report discrepancy"
                            aria-label="Report discrepancy"
                          >
                            <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                              <path d="M12 3 2.8 20h18.4L12 3Z" />
                              <path d="M12 9v5" />
                              <path d="M12 17h.01" />
                            </svg>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={9} style={styles.temporarySalesEmptyCell}>
                      <div style={styles.temporarySalesEmptyState}>
                        <span style={styles.temporarySalesEmptyIcon} aria-hidden="true">
                          <svg viewBox="0 0 24 24" style={styles.actionIcon}>
                            <path d="M4 7h16" />
                            <path d="M6 7v12h12V7" />
                            <path d="M9 11h6" />
                            <path d="M8 4h8l1 3H7l1-3Z" />
                          </svg>
                        </span>
                        <strong>{visibleListMode === 'temporary-retur' ? 'No temporary retur items yet' : 'No temporary sales items yet'}</strong>
                        <span>{visibleListMode === 'temporary-retur' ? 'Items moved for return keeping will appear here.' : 'Selected items moved for sales staging will appear here.'}</span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {visibleListMode === 'stock' && stockViewMode === 'quantity' ? quantityRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No stored items found for the selected filters.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={{ ...styles.table, ...styles.stockQuantityTable }}>
              <thead><tr>
                <th style={{ ...styles.th, ...styles.stockQuantityItemHeader }} aria-sort={quantitySort.key === 'name' ? quantitySort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
                  <button type="button" style={styles.stockQuantitySortButton} onClick={() => { setQuantitySort((current) => ({ key: 'name', direction: current.key === 'name' && current.direction === 'asc' ? 'desc' : 'asc' })); setStockPage(1) }}>Item</button>
                </th>
                {visibleQuantitySizes.map((size) => <th key={size} style={{ ...styles.th, ...styles.stockQuantitySizeCell }}>{size}</th>)}
                <th style={{ ...styles.th, ...styles.stockQuantityTotalCell }} aria-sort={quantitySort.key === 'total' ? quantitySort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
                  <button type="button" style={styles.stockQuantitySortButton} onClick={() => { setQuantitySort((current) => ({ key: 'total', direction: current.key === 'total' && current.direction === 'asc' ? 'desc' : 'asc' })); setStockPage(1) }}>Total</button>
                </th>
              </tr></thead>
              <tbody>{visibleQuantityRows.map((row) => <tr key={row.key}>
                <td style={{ ...styles.td, ...styles.stockQuantityItemCell }}>
                  <span>{row.sku ? `${row.sku} | ` : ''}{row.name}</span>
                </td>
                {visibleQuantitySizes.map((size) => <td key={size} style={{ ...styles.td, ...styles.stockQuantitySizeCell }}>{row.sizes.get(size) ? row.sizes.get(size).toLocaleString() : ''}</td>)}
                <td style={{ ...styles.td, ...styles.stockQuantityTotalCell }}>{row.totalQty.toLocaleString()}</td>
              </tr>)}</tbody>
              <tfoot><tr>
                <th style={{ ...styles.th, ...styles.stockQuantityItemCell, ...styles.stockQuantityFooterCell }}>Page Total</th>
                {visibleQuantitySizes.map((size) => <th key={size} style={{ ...styles.th, ...styles.stockQuantitySizeCell, ...styles.stockQuantityFooterCell }}>{visibleQuantityRows.reduce((sum, row) => sum + Number(row.sizes.get(size) || 0), 0).toLocaleString()}</th>)}
                <th style={{ ...styles.th, ...styles.stockQuantityTotalCell, ...styles.stockQuantityFooterPosition }}>{visibleQuantityTotal.toLocaleString()}</th>
              </tr></tfoot>
            </table>
          </div>
        ) : null}

        {visibleListMode === 'stock' && stockViewMode === 'location' ? aggregatedFilteredRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No stored items found for the selected filters.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  {canSelectCurrentStockRows ? (
                    <th style={{ ...styles.th, ...styles.selectTh }}>
                      <input
                        type="checkbox"
                        checked={allVisibleCurrentStockRowsSelected}
                        onChange={(event) => toggleVisibleTemporarySourceSelection(event.target.checked)}
                        style={styles.rowCheckbox}
                        aria-label="Select visible current stock rows"
                      />
                    </th>
                  ) : null}
                  <th style={styles.th}>Location</th>
                  <th style={styles.th}>Item</th>
                  <th style={styles.th}>Size</th>
                  <th style={styles.th}>Qty</th>
                  {canShowStorageLocationActions ? <th style={{ ...styles.th, ...styles.actionTh }}>Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleStockRows.map((entry) => {
                  const sourceIds = entry.sourceRowIds || [String(entry.id)]
                  const allGroupRowsSelected = sourceIds.length > 0 && sourceIds.every((id) => selectedTemporarySourceIdSet.has(String(id)))

                  return (
                    <tr key={entry.aggregateKey || entry.id}>
                        {canSelectCurrentStockRows ? (
                          <td style={{ ...styles.td, ...styles.selectTd }}>
                            {!entry.isStorageQueue ? <input
                              type="checkbox"
                              checked={allGroupRowsSelected}
                              onChange={(event) => toggleStorageDisplayGroupSelection(entry, event.target.checked)}
                              style={styles.rowCheckbox}
                              aria-label={`Select ${getStorageItemDisplayName(entry)}`}
                            /> : null}
                          </td>
                        ) : null}
                        <td style={styles.td}>{getLocationLabel(entry.location)}</td>
                        <td style={styles.td}>
                          <div style={styles.cellStack}>
                            <span>{getStorageItemDisplayName(entry)}</span>
                            <span style={styles.cellMeta}>{entry.category ? getCategoryDisplayName(entry.category) : 'Uncategorized'}</span>
                          </div>
                        </td>
                        <td style={styles.td}>{entry.size || '-'}</td>
                        <td style={styles.td}>{entry.qty}</td>
                        {canShowStorageLocationActions ? (
                          <td style={{ ...styles.td, ...styles.actionTd }}>
                            <div style={styles.actionGroup}>
                                {!entry.isStorageQueue && canEditStorageItem && (getLocationStorageGroup(entry.location) !== 'ARKLINE' || storageAccess.isAdmin) ? (
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(entry)}
                                    style={styles.tableIconButton}
                                    title="Edit item detail"
                                    aria-label="Edit item detail"
                                  >
                                    <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                                      <path d="M12 20h9" />
                                      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
                                    </svg>
                                  </button>
                                ) : null}
                                {!entry.isStorageQueue && canTakeStorageItem && getLocationStorageGroup(entry.location) !== 'ARKLINE' ? (
                                  <button
                                    type="button"
                                    onClick={() => openTakeModal(entry)}
                                    style={{ ...styles.tableIconButton, ...styles.tableIconButtonDark }}
                                    title="Take out item"
                                    aria-label="Take out item"
                                  >
                                    <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                                      <path d="M16 17l5-5-5-5" />
                                      <path d="M21 12H9" />
                                    </svg>
                                  </button>
                                ) : null}
                            </div>
                          </td>
                        ) : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {visibleListMode === 'queue' ? filteredQueueRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No storage queue koli found.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  {canStoreQueueItem || canTakeStorageItem ? (
                    <th style={{ ...styles.th, ...styles.selectTh }}>
                      <input
                        type="checkbox"
                        checked={allVisibleQueueSelected}
                        onChange={(event) => toggleVisibleQueueSelection(event.target.checked)}
                        style={styles.rowCheckbox}
                        disabled={visibleQueueKeys.length === 0}
                        aria-label="Select visible storage queue koli"
                      />
                    </th>
                  ) : null}
                  <th style={styles.th}>GRN / PO</th>
                  <th style={styles.th}>Koli / Receipt</th>
                  <th style={styles.th}>SKU</th>
                  <th style={styles.th}>Item</th>
                  <th style={styles.th}>Size</th>
                  <th style={styles.th}>Qty</th>
                  <th style={styles.th}>Type</th>
                </tr>
              </thead>
              <tbody>
                {visibleQueueRows.map((entry) => {
                  const inbound = inboundById.get(Number(entry.inbound_id))

                  return (
                    <tr key={entry.key}>
                      {canStoreQueueItem || canTakeStorageItem ? (
                        <td style={{ ...styles.td, ...styles.selectTd }}>
                          <input
                            type="checkbox"
                            checked={selectedQueueKeySet.has(String(entry.key))}
                            onChange={(event) => toggleQueueSelection(entry.key, event.target.checked)}
                            style={styles.rowCheckbox}
                            disabled={entry.package_type === 'ARKLINE_REWORK_RECEIPT'}
                            title={entry.package_type === 'ARKLINE_REWORK_RECEIPT' ? 'Awaiting Re-QC Grade A finalization' : undefined}
                            aria-label={`Select ${getQueueKoliLabel(entry)}`}
                          />
                        </td>
                      ) : null}
                      <td style={styles.td}>{['ARKLINE_PO_RECEIPT', 'ARKLINE_REWORK_RECEIPT', 'ARKLINE_QC', 'ARKLINE_RE_QC'].includes(entry.package_type) ? entry.po_id || '-' : inbound?.grn_number || '-'}</td>
                      <td style={styles.td}>{getQueueKoliLabel(entry)}</td>
                      <td style={styles.td}>{getSkuList(entry.items).join(', ') || '-'}</td>
                      <td style={styles.td}>{getQueueGroupItemsLabel(entry.items)}</td>
                      <td style={styles.td}>{getQueueGroupSizeLabel(entry.items)}</td>
                      <td style={styles.td}>{entry.totalQty}</td>
                      <td style={styles.td}>{entry.package_type === 'ARKLINE_REWORK_RECEIPT'
                        ? `Awaiting Re-QC${entry.qc_allocated_qty > 0 ? ` · ${entry.qc_allocated_qty} allocated` : ''}`
                        : entry.storing_type || '-'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {visibleListMode === 'queue' ? (
          <WarehouseLoanQueueReturns
            locations={rackLocations}
            lockedGroup={lockedStorageGroup}
            canManage={canStoreQueueItem}
            onStockChanged={() => refreshInventoryData({ forceStorage: true })}
          />
        ) : null}

        {visibleListMode === 'putaway-queue' ? filteredPutawayRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No items are waiting in the Shelving Queue.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  {canStoreQueueItem ? <th style={{ ...styles.th, ...styles.selectTh }}>
                    <input type="checkbox" checked={allVisiblePutawaySelected} onChange={(event) => setSelectedPutawayIds(event.target.checked ? Array.from(new Set([...selectedPutawayIds, ...selectablePutawayIds])) : selectedPutawayIds.filter((id) => !selectablePutawayIds.includes(id)))} style={styles.rowCheckbox} aria-label="Select visible Shelving Queue items in the same group" />
                  </th> : null}
                  <th style={styles.th}>Item</th>
                  <th style={styles.th}>SKU</th>
                  <th style={styles.th}>Size</th>
                  <th style={styles.th}>Group</th>
                  <th style={styles.th}>Qty</th>
                  <th style={styles.th}>Source Location</th>
                </tr>
              </thead>
              <tbody>
                {visiblePutawayRows.map((entry) => (
                  <tr key={entry.id}>
                    {canStoreQueueItem ? <td style={{ ...styles.td, ...styles.selectCell }}>
                      <input type="checkbox" checked={selectedPutawayIds.includes(String(entry.id))} onChange={(event) => togglePutawaySelection(entry, event.target.checked)} disabled={Boolean(selectedPutawayGroup && normalizeFilterValue(entry.group_code) !== selectedPutawayGroup)} title={selectedPutawayGroup && normalizeFilterValue(entry.group_code) !== selectedPutawayGroup ? `Only ${selectedPutawayGroup} items can be selected together` : undefined} style={styles.rowCheckbox} aria-label={`Select ${getStorageItemDisplayName(entry)}`} />
                    </td> : null}
                    <td style={styles.td}>{getStorageItemDisplayName(entry)}</td>
                    <td style={styles.td}>{entry.sku_id || '-'}</td>
                    <td style={styles.td}>{entry.size || '-'}</td>
                    <td style={styles.td}>{entry.group_code || '-'}</td>
                    <td style={styles.td}>{entry.qty}</td>
                    <td style={styles.td}>{entry.source_location_label || 'Location is not found'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {visibleListMode === 'reject-storage' ? rejectKoliGroups.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No reject koli found.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={{ ...styles.th, ...styles.selectTh }}>
                    <input
                      type="checkbox"
                      checked={allVisibleRejectKoliSelected}
                      onChange={(event) => toggleVisibleRejectKoliSelection(event.target.checked)}
                      style={styles.rowCheckbox}
                      aria-label="Select visible reject koli"
                    />
                  </th>
                  <th style={styles.th}>Koli Number</th>
                  <th style={styles.th}>Items</th>
                  <th style={styles.th}>Total Qty</th>
                  <th style={styles.th}>Status</th>
                  <th style={styles.th}>Created</th>
                </tr>
              </thead>
              <tbody>
                {visibleRejectGroups.map((group) => {
                  const isExpanded = expandedRejectKoliSet.has(group.koliNumber)
                  const isSelected = selectedRejectKoliSet.has(group.koliNumber)
                  const isDraft = group.status === 'DRAFT'
                  const isPosted = group.status === 'POSTED'
                  const statusStyle = isPosted ? styles.rejectStatusPosted : isDraft ? styles.rejectStatusDraft : styles.rejectStatusMixed

                  return (
                    <Fragment key={group.koliNumber}>
                      <tr className={arklineReportStyles.storageParentRow}>
                        <td style={styles.td}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(event) => toggleRejectKoliSelection(group.koliNumber, event.target.checked)}
                            style={styles.rowCheckbox}
                            aria-label={`Select ${group.koliNumber}`}
                          />
                        </td>
                        <td style={styles.td}>
                          <div className={arklineReportStyles.storageKoliCell}>
                            <button type="button" className={arklineReportStyles.storageTableToggle}
                              onClick={() => toggleRejectKoliExpanded(group.koliNumber)}
                              aria-expanded={isExpanded} aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${group.koliNumber}`}>
                              {isExpanded ? '-' : '+'}
                            </button>
                            <strong>{group.koliNumber}</strong>
                          </div>
                        </td>
                        <td style={styles.td}>
                          <span style={styles.cellMeta}>{group.rows.length} item(s)</span>
                        </td>
                        <td style={styles.td}>{group.totalQty}</td>
                        <td style={styles.td}>
                          <span style={statusStyle}>{group.status}</span>
                        </td>
                        <td style={styles.td}>
                          <div style={styles.cellStack}>
                            <span>{formatDateTime(group.createdAt)}</span>
                            <span style={styles.cellMeta}>{getDisplayNameByEmail(group.createdBy)}</span>
                          </div>
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className={arklineReportStyles.storageExpandedRow}>
                          <td colSpan={6}>
                            <div className={arklineReportStyles.storageNestedPanel}>
                            <table className={`${arklineReportStyles.table} ${arklineReportStyles.storageProductTable}`}>
                              <thead>
                                <tr>
                                  <th>Product</th>
                                  <th>Size</th>
                                  <th>Category</th>
                                  <th className={arklineReportStyles.centerNumberCell}>Available Qty</th>
                                  <th>Grade</th>
                                  <th>Reject Note</th>
                                  {canEditRejectStorage ? <th>Action</th> : null}
                                </tr>
                              </thead>
                              <tbody>
                                {group.rows.map((entry) => {
                                  const categoryLabel = getRejectCategoryLabel(entry, categoryById)
                                  const isEntryDraft = normalizeRejectStatus(entry.status) === 'DRAFT'

                                  return (
                                    <tr key={entry.id}>
                                      <td>{entry.product_name || '-'}</td>
                                      <td>{entry.size || '-'}</td>
                                      <td>{categoryLabel}</td>
                                      <td className={arklineReportStyles.centerNumberCell}>{entry.available_qty}</td>
                                      <td>{entry.grade || '-'}</td>
                                      <td>{entry.reject_note || '-'}</td>
                                      {canEditRejectStorage ? (
                                        <td style={{ verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <button
                                              type="button"
                                              onClick={() => openRejectModal(entry)}
                                              style={isEntryDraft && !entry.delivery_return_item_id ? styles.tableIconButton : { ...styles.tableIconButton, ...styles.tableIconButtonDisabled }}
                                              disabled={!isEntryDraft || Boolean(entry.delivery_return_item_id) || deletingReject}
                                              title={entry.delivery_return_item_id ? 'Delivery source is managed in Return Preparation' : isEntryDraft ? 'Edit reject item' : 'Posted koli cannot be edited'}
                                              aria-label="Edit reject item"
                                            >
                                              <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                                                <path d="M12 20h9" />
                                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
                                              </svg>
                                            </button>
                                            {rejectReleaseReady && normalizeRejectStatus(entry.status) === 'POSTED' && entry.available_qty > 0 ? (
                                              <button
                                                type="button"
                                                onClick={() => setRejectReleaseEntryId(String(entry.id))}
                                                style={{ ...styles.tableIconButton, ...styles.tableIconButtonDark }}
                                                title="Release from reject koli"
                                                aria-label={`Release ${entry.product_name || 'item'} from reject koli`}
                                              >
                                                <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true"><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg>
                                              </button>
                                            ) : null}
                                            {canDeleteRejectStorageEntry(entry) ? (
                                              <button
                                                type="button"
                                                onClick={() => openRejectDeleteConfirmation(entry)}
                                                style={{ ...styles.tableIconButton, ...styles.tableIconButtonDanger }}
                                                disabled={deletingReject}
                                                title="Delete draft reject item"
                                                aria-label="Delete draft reject item"
                                              >
                                                <svg viewBox="0 0 24 24" style={styles.tableActionIcon} aria-hidden="true">
                                                  <path d="M3 6h18" />
                                                  <path d="M8 6V4h8v2" />
                                                  <path d="M5 6l1 15h12l1-15" />
                                                  <path d="M10 10v7" />
                                                  <path d="M14 10v7" />
                                                </svg>
                                              </button>
                                            ) : null}
                                          </div>
                                        </td>
                                      ) : null}
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {rejectReleaseEntryId && visibleListMode === 'reject-storage' && rejectStorageSource === 'regular' ? (
          <RejectStorageRelease sourceType="REGULAR" items={regularReleaseItems} initialItemId={rejectReleaseEntryId === 'all' ? '' : rejectReleaseEntryId} onSaved={refreshRejectOutbounds} onClose={() => setRejectReleaseEntryId(null)} />
        ) : null}

        {visibleListMode === 'history' ? filteredHistoryRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No pick history found for that product.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Item</th>
                  <th style={styles.th}>Requester</th>
                  <th style={styles.th}>Size</th>
                  <th style={styles.th}>Qty</th>
                  <th style={styles.th}>Taken From</th>
                  <th style={styles.th}>Picked By</th>
                  <th style={styles.th}>Status</th>
                  {storageAccess.canReverseRestock ? <th style={styles.th}>Action</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleHistoryRows.map((entry) => (
                  <tr key={entry.id}>
                    <td style={styles.td}>{getStorageItemDisplayName(entry)}</td>
                    <td style={styles.td}>{entry.requester_name || '-'}</td>
                    <td style={styles.td}>{entry.size || '-'}</td>
                    <td style={styles.td}>{entry.qty}</td>
                    <td style={styles.td}>{formatTakeFromLabel(entry.take_from)}</td>
                    <td style={styles.td}>{getDisplayNameByEmail(entry.completed_by)}</td>
                    <td style={styles.td}>
                      <div style={styles.cellStack}>
                        <strong>{entry.request_status || '-'}</strong>
                        <span style={styles.cellMeta}>{formatDateTime(entry.completed_at || entry.created_at)}</span>
                      </div>
                    </td>
                    {storageAccess.canReverseRestock ? (
                      <td style={styles.td}>
                        {entry.destination_area === 'PICKER' && !entry.return_case_id && (entry.request_status === 'completed' || entry.request_status === 'cancelled') ? (
                          <button
                            type="button"
                            title={entry.request_status === 'cancelled' ? 'Delete cancelled pick' : 'Reverse pick and restore stock'}
                            aria-label={entry.request_status === 'cancelled' ? 'Delete cancelled pick' : 'Reverse pick and restore stock'}
                            onClick={() => { setPickHistoryAction(entry); setLegacyPickedQty(String(entry.qty || '')); setPickHistoryActionError('') }}
                            disabled={Boolean(reversingRestockId)}
                            style={reversingRestockId ? { ...styles.tableIconButton, ...styles.tableIconButtonDisabled } : { ...styles.tableIconButton, ...styles.tableIconButtonDanger }}
                          >
                            {entry.request_status === 'cancelled' ? <Trash2 size={17} strokeWidth={2.2} /> : <RotateCcw size={17} strokeWidth={2.2} />}
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {visibleListMode === 'movement-history' ? filteredMovementRows.length === 0 ? (
          <div style={styles.emptyState}>
            <p style={{ margin: 0 }}>No storage movement history found for the selected filters.</p>
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Date</th>
                  <th style={styles.th}>Movement</th>
                  <th style={styles.th}>Item</th>
                  <th style={styles.th}>Size</th>
                  <th style={styles.th}>Qty</th>
                  <th style={styles.th}>From</th>
                  <th style={styles.th}>To</th>
                  <th style={styles.th}>By</th>
                </tr>
              </thead>
              <tbody>
                {filteredMovementRows.map((entry) => (
                  <tr key={entry.id}>
                    <td style={styles.td}>{formatDateTime(entry.created_at)}</td>
                    <td style={styles.td}>{entry.movement_type || '-'}</td>
                    <td style={styles.td}>{getStorageItemDisplayName(entry)}</td>
                    <td style={styles.td}>{entry.size || '-'}</td>
                    <td style={styles.td}>{entry.qty}</td>
                    <td style={styles.td}>{entry.from_location_label || '-'}</td>
                    <td style={styles.td}>{entry.to_location_label || '-'}</td>
                    <td style={styles.td}>{getDisplayNameByEmail(entry.created_by)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {visibleListMode === 'history' ? renderHistoryRankingPanel() : null}
          </>
        )}
          </div>
        </div>
      </div>

      {showStorageLocationGuide ? <StorageLocationGuide onClose={() => setShowStorageLocationGuide(false)} /> : null}
      {showStorageMovementGuide ? <StorageMovementGuide onClose={() => setShowStorageMovementGuide(false)} /> : null}
      {pickHistoryAction ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.confirmationModalCard} role="dialog" aria-modal="true" aria-labelledby="pick-history-action-title">
            <p style={styles.modalEyebrow}>Pick History</p>
            <h2 id="pick-history-action-title" style={styles.modalTitle}>
              {pickHistoryAction.request_status === 'cancelled' ? 'Delete Cancelled Pick?' : 'Reverse This Pick?'}
            </h2>
            <p style={styles.confirmationModalText}>
              {pickHistoryAction.request_status === 'cancelled'
                ? <>Remove <strong>{getStorageItemDisplayName(pickHistoryAction)}</strong> from Pick History?</>
                : <>Return the picked stock for <strong>{getStorageItemDisplayName(pickHistoryAction)}</strong> to its original location and remove this pick? If the stock has already been used elsewhere, the reverse will be blocked.</>}
            </p>
            {pickHistoryAction.request_status === 'completed' && pickHistoryAction.fulfilled_qty == null ? (
              <label style={{ display: 'grid', gap: '8px', marginBottom: '16px', fontWeight: 600 }}>
                Actual Picked Qty
                <input type="number" min="1" step="1" value={legacyPickedQty} onChange={(event) => { setLegacyPickedQty(event.target.value); setPickHistoryActionError('') }} style={{ width: '100%', minHeight: '42px', padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '16px' }} />
              </label>
            ) : null}
            {pickHistoryActionError ? <p style={{ ...styles.modalInlineError, marginBottom: '16px' }}>{pickHistoryActionError}</p> : null}
            <div style={styles.modalHeaderActions}>
              <button type="button" style={styles.modalCloseButton} disabled={Boolean(reversingRestockId)} onClick={() => setPickHistoryAction(null)}>Cancel</button>
              <button type="button" style={reversingRestockId || pickHistoryQtyInvalid ? { ...styles.modalDeleteButton, opacity: 0.6, cursor: 'not-allowed' } : styles.modalDeleteButton} disabled={Boolean(reversingRestockId) || pickHistoryQtyInvalid} onClick={confirmPickHistoryAction}>
                {reversingRestockId ? 'Processing...' : pickHistoryAction.request_status === 'cancelled' ? 'Delete' : 'Reverse'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {rejectDeleteEntry ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.confirmationModalCard} role="dialog" aria-modal="true" aria-labelledby="reject-delete-title">
            <p style={styles.modalEyebrow}>Reject Storage</p>
            <h2 id="reject-delete-title" style={styles.modalTitle}>Delete Draft Item?</h2>
            <p style={styles.confirmationModalText}>
              Delete <strong>{rejectDeleteEntry.product_name}</strong> from {rejectDeleteEntry.koli_number}? This cannot be undone.
            </p>
            {rejectDeleteError ? <p style={{ ...styles.modalInlineError, marginBottom: '16px' }}>{rejectDeleteError}</p> : null}
            <div style={styles.modalHeaderActions}>
              <button type="button" onClick={closeRejectDeleteConfirmation} style={styles.modalCloseButton} disabled={deletingReject}>Cancel</button>
              <button type="button" onClick={handleRejectDelete} style={deletingReject ? { ...styles.modalDeleteButton, opacity: 0.6, cursor: 'not-allowed' } : styles.modalDeleteButton} disabled={deletingReject}>
                {deletingReject ? 'Deleting...' : 'Delete Draft'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {isRejectModalOpen ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide} className={arklineReportStyles.rejectStorageFields}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>{rejectModalEntry ? 'Edit Reject Koli' : 'Reject Storage'}</h2>
              </div>
              <div className={arklineReportStyles.modalIconActions}>
                <button
                  type="submit"
                  form="reject-storage-form"
                  className={arklineReportStyles.iconSaveButton}
                  disabled={savingReject}
                  aria-label="Save Reject Koli"
                  title="Save Reject Koli"
                >
                  ✓
                </button>
                <button
                  type="button"
                  onClick={closeRejectModal}
                  className={`${arklineReportStyles.closeButton} ${arklineReportStyles.dangerCloseButton}`}
                  aria-label="Close"
                  title="Close"
                >
                  X
                </button>
              </div>
            </div>

            <form id="reject-storage-form" onSubmit={handleRejectSubmit} style={styles.modalForm}>
              <div style={styles.filtersGrid}>
                <div style={{ ...styles.field, ...styles.fullWidthField }}>
                  {rejectModalEntry ? (
                    <div style={styles.rejectKoliPanel}>
                      <span style={styles.selectedLocationLabel}>Current</span>
                      <strong style={styles.selectedLocationValue}>{rejectModalEntry.koli_number || '-'}</strong>
                    </div>
                  ) : (
                    <div style={styles.rejectKoliPanel}>
                      <div style={styles.rejectKoliPanelHeader}>
                        <div style={styles.rejectKoliToggleGroup}>
                          {[
                            ['new', 'New'],
                            ['existing', 'Existing'],
                          ].map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() =>
                                handleRejectFormChange({
                                  target: { name: 'koliMode', value: mode },
                                })
                              }
                              style={{
                                ...styles.rejectKoliToggleButton,
                                ...(rejectForm.koliMode === mode ? styles.rejectKoliToggleButtonActive : {}),
                              }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <strong style={styles.rejectKoliNumberBadge}>
                          {rejectForm.koliMode === 'existing' ? rejectForm.koliNumber || '-' : nextRejectKoliNumber}
                        </strong>
                      </div>
                      {rejectForm.koliMode === 'existing' ? (
                        <select
                          name="koliNumber"
                          value={rejectForm.koliNumber}
                          onChange={handleRejectFormChange}
                          style={draftRejectKoliOptions.length === 0 ? { ...styles.select, ...styles.rejectKoliSelect, ...styles.controlDisabled } : { ...styles.select, ...styles.rejectKoliSelect }}
                          disabled={draftRejectKoliOptions.length === 0}
                          required
                        >
                          <option value="">{draftRejectKoliOptions.length === 0 ? 'No draft koli available' : 'Select existing draft koli'}</option>
                          {draftRejectKoliOptions.map((koliNumber) => (
                            <option key={koliNumber} value={koliNumber}>
                              {koliNumber}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>

              <div style={styles.filtersGrid}>
                <div style={{ ...styles.field, ...styles.fullWidthField }}>
                  <label style={styles.label}>Product Name</label>
                  <input
                    name="productName"
                    value={rejectForm.productName}
                    onChange={handleRejectFormChange}
                    style={styles.input}
                    placeholder="Enter product name"
                    required
                  />
                </div>
              </div>

              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Size</label>
                  <input
                    name="size"
                    value={rejectForm.size}
                    onChange={handleRejectFormChange}
                    style={styles.input}
                    placeholder="Enter size"
                    required
                  />
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Qty</label>
                  <input
                    name="qty"
                    value={rejectForm.qty}
                    onChange={handleRejectFormChange}
                    style={styles.input}
                    inputMode="numeric"
                    type="number"
                    min="1"
                    step="1"
                    placeholder="Enter qty"
                    required
                  />
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Grade</label>
                  <select
                    name="grade"
                    value={rejectForm.grade}
                    onChange={handleRejectFormChange}
                    style={styles.select}
                    required
                  >
                    {REJECT_GRADES.map((grade) => (
                      <option key={grade} value={grade}>
                        Grade {grade}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Category</label>
                  <select
                    name="categoryId"
                    value={rejectForm.categoryId}
                    onChange={handleRejectFormChange}
                    style={styles.select}
                    required
                  >
                    <option value="">Select category</option>
                    {categoryOptions.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Sub Category</label>
                  <select
                    name="subCategoryId"
                    value={rejectForm.subCategoryId}
                    onChange={handleRejectFormChange}
                    style={rejectSubCategoryOptions.length === 0 ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                    disabled={rejectSubCategoryOptions.length === 0}
                    required
                  >
                    <option value="">Select sub category</option>
                    {rejectSubCategoryOptions.map((subCategory) => (
                      <option key={subCategory.id} value={subCategory.id}>
                        {subCategory.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Item Type</label>
                  <select
                    name="itemTypeId"
                    value={rejectForm.itemTypeId}
                    onChange={handleRejectFormChange}
                    style={rejectItemTypeOptions.length === 0 ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                    disabled={rejectItemTypeOptions.length === 0}
                  >
                    <option value="">{rejectItemTypeOptions.length === 0 ? 'No item type available' : 'Select item type'}</option>
                    {rejectItemTypeOptions.map((itemType) => (
                      <option key={itemType.id} value={itemType.id}>
                        {itemType.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Reject Note</label>
                <textarea
                  name="rejectNote"
                  value={rejectForm.rejectNote}
                  onChange={handleRejectFormChange}
                  style={styles.textarea}
                  placeholder="Describe the reject reason"
                  required
                />
              </div>

              {rejectModalError ? <p style={styles.modalInlineError}>{rejectModalError}</p> : null}
            </form>
          </div>
        </div>
      ) : null}

      {isRegisterModalOpen && canRegisterStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Item Registration</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="submit" form="item-registration-form" style={styles.modalIconSaveButton} disabled={registering} title={registering ? 'Saving...' : 'Save to Storage'} aria-label="Save to Storage">
                  <svg viewBox="0 0 24 24" style={styles.actionIcon} aria-hidden="true">
                    <path d="M5 3h11l3 3v15H5z" />
                    <path d="M8 3v6h8V3" />
                    <path d="M8 21v-7h8v7" />
                  </svg>
                </button>
                <button type="button" onClick={closeRegisterModal} style={styles.modalIconCloseButton} title="Cancel" aria-label="Cancel">
                  ×
                </button>
              </div>
            </div>

            <form id="item-registration-form" onSubmit={handleRegisterSubmit} style={styles.modalForm}>
              <div style={styles.field}>
                <label style={styles.label}>Group</label>
                <div style={styles.storageGroupToggleGrid} role="group" aria-label="Item registration storage group">
                  {(lockedStorageGroup ? [lockedStorageGroup] : STORAGE_GROUP_FILTERS).map((groupCode) => {
                    const shortLabel = groupCode === 'ARKLINE' ? 'ARKLINE' : groupCode
                    const isActive = registerGroup === groupCode

                    return (
                      <button
                        key={groupCode}
                        type="button"
                        onClick={() => handleRegisterGroupChange(groupCode)}
                        disabled={Boolean(lockedStorageGroup)}
                        style={{
                          ...styles.storageGroupToggleButton,
                          ...(isActive ? styles.storageGroupToggleButtonActive : {}),
                          ...(lockedStorageGroup ? styles.storageGroupToggleButtonLocked : {}),
                        }}
                        aria-pressed={isActive}
                      >
                        {shortLabel}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Destination</label>
                  <select
                    name="locationType"
                    value={registerForm.locationType}
                    onChange={handleRegisterSelectChange}
                    style={styles.select}
                    required
                  >
                    <option value="">Select location type</option>
                    {registerLocationTypeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>{registerForm.locationType === 'SHELVING' ? 'Aisle Number' : 'Warehouse Location'}</label>
                  <select
                    name="locationId"
                    value={registerForm.locationId}
                    onChange={handleRegisterSelectChange}
                    style={!registerForm.locationType ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                    disabled={!registerForm.locationType}
                    required
                  >
                    <option value="">Select location id</option>
                    {registerLocationIdOptions.map((option) => (
                      <option key={option} value={String(option)}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>{registerForm.locationType === 'SHELVING' ? 'Rack Number' : 'Pallet Number'}</label>
                  <div style={styles.typeaheadWrap} onBlur={handleRegisterLocationCodeBlur}>
                    <input
                      name="locationCode"
                      value={registerForm.locationCode}
                      onChange={handleRegisterLocationCodeInputChange}
                      onFocus={handleRegisterLocationCodeFocus}
                      onClick={handleRegisterLocationCodeFocus}
                      style={!registerForm.locationId ? { ...styles.input, ...styles.controlDisabled } : styles.input}
                      disabled={!registerForm.locationId}
                      placeholder="Type or select location"
                      autoComplete="off"
                      required
                    />
                    {isRegisterLocationCodeMenuOpen && registerForm.locationId ? (
                      <div style={styles.typeaheadMenu}>
                        {filteredRegisterLocationCodeOptions.length > 0 ? filteredRegisterLocationCodeOptions.map((option) => (
                          <button
                            key={option}
                            type="button"
                            style={styles.typeaheadOption}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => handleRegisterLocationCodeSelect(option)}
                          >
                            {option}
                          </button>
                        )) : (
                          <div style={styles.typeaheadEmpty}>No location found.</div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>{registerForm.locationType === 'SHELVING' ? (isRegisterArklineLocation ? 'ARKLINE Level' : 'Level') : 'Carton Number'}</label>
                  <select
                    name="subLocation"
                    value={registerForm.subLocation}
                    onChange={handleRegisterSelectChange}
                    style={registerSubLocationRequired && registerForm.locationCode ? styles.select : { ...styles.select, ...styles.controlDisabled }}
                    disabled={!registerSubLocationRequired || !registerForm.locationCode}
                    required={registerSubLocationRequired}
                  >
                    <option value="">{registerSubLocationRequired ? 'Select sub location' : 'Not required for ARKLINE pallet'}</option>
                    {registerSubLocationOptions.map((option) => (
                      <option key={option.id} value={option.sub_location}>
                        {option.sub_location}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={styles.selectedLocationBox}>
                <span style={styles.selectedLocationLabel}>Selected Slot</span>
                <strong style={styles.selectedLocationValue}>
                  {selectedRegisterLocation ? getLocationLabel(selectedRegisterLocation) : 'Choose a full location first'}
                </strong>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>SKU</label>
                <input
                  name="skuId"
                  value={registerForm.skuId || ''}
                  onChange={handleRegisterInputChange}
                  style={isRegisterArklineLocation ? { ...styles.input, ...styles.controlReadOnly } : styles.input}
                  placeholder="SKU ID"
                  autoComplete="off"
                  readOnly={isRegisterArklineLocation}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>{isRegisterArklineLocation ? 'ARKLINE Product' : 'Item Name'}</label>
                <div style={styles.typeaheadWrap} onBlur={handleRegisterArklineProductBlur}>
                  <input
                    name="itemName"
                    value={registerForm.itemName}
                    onChange={handleRegisterInputChange}
                    onFocus={handleRegisterArklineProductFocus}
                    style={styles.input}
                    placeholder={isRegisterArklineLocation ? 'Type or select ARKLINE product' : 'ITEM NAME'}
                    autoComplete="off"
                    required
                  />
                  {isRegisterArklineLocation && isRegisterArklineProductMenuOpen ? (
                    <div style={styles.typeaheadMenuWide}>
                      {filteredArklineProducts.length > 0 ? filteredArklineProducts.map((product) => (
                        <button
                          key={product.label}
                          type="button"
                          style={styles.typeaheadOption}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => handleRegisterArklineProductSelect(product)}
                        >
                          {product.label}
                        </button>
                      )) : (
                        <div style={styles.typeaheadEmpty}>No active ARKLINE product found.</div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>

              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Size</label>
                  <input
                    name="size"
                    value={registerForm.size}
                    onChange={handleRegisterInputChange}
                    style={styles.input}
                    placeholder="SIZE"
                    list={isRegisterArklineLocation ? 'arkline-register-size-options' : undefined}
                  />
                  {isRegisterArklineLocation ? (
                    <datalist id="arkline-register-size-options">
                      {ARKLINE_REGISTER_SIZE_OPTIONS.map((size) => <option key={size} value={size} />)}
                    </datalist>
                  ) : null}
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Qty</label>
                  <input
                    name="qty"
                    value={registerForm.qty}
                    onChange={handleRegisterInputChange}
                    style={styles.input}
                    inputMode="numeric"
                    placeholder="Enter qty"
                    required
                  />
                </div>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Notes</label>
                <textarea
                  name="notes"
                  value={registerForm.notes}
                  onChange={handleRegisterInputChange}
                  style={styles.textarea}
                  placeholder="Optional notes"
                />
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {isBrandLookupOpen ? (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, ...styles.lookupModalCard }}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Directory Lookup</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button
                  type="button"
                  onClick={() => setIsBrandLookupOpen(false)}
                  style={styles.modalCancelButton}
                >
                  Close
                </button>
              </div>
            </div>

            <div style={styles.lookupModeToggle} aria-label="Lookup mode">
              {[
                ['brand', 'Brand'],
                ['category', 'Category'],
              ].map(([mode, label]) => {
                const isActive = brandLookupMode === mode

                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setBrandLookupMode(mode)
                      setBrandLookupSearch('')
                    }}
                    style={{
                      ...styles.lookupModeButton,
                      ...(isActive ? styles.lookupModeButtonActive : {}),
                    }}
                    aria-pressed={isActive}
                  >
                    {label}
                  </button>
                )
              })}
            </div>

            <div style={styles.field}>
              <label style={styles.label}>{brandLookupMode === 'category' ? 'Search Category' : 'Search Brand'}</label>
              <input
                value={brandLookupSearch}
                onChange={(event) => setBrandLookupSearch(event.target.value.toUpperCase())}
                style={styles.input}
                placeholder={brandLookupMode === 'category' ? 'Search category code, name, or SKU' : 'Search brand name or code'}
                autoComplete="off"
              />
            </div>

            <div style={styles.brandLookupTableWrap}>
              <table style={styles.table}>
                {brandLookupMode === 'category' ? (
                  <>
                    <thead>
                      <tr>
                        <th style={styles.th}>Full Code</th>
                        <th style={styles.th}>Category Name</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleLookupCategoryRows.length > 0 ? visibleLookupCategoryRows.map((category) => (
                        <tr key={category.id}>
                          <td style={styles.td}>{category.full_code || '-'}</td>
                          <td style={styles.td}>{getCategoryDisplayName(category)}</td>
                        </tr>
                      )) : (
                        <tr>
                          <td style={styles.td} colSpan={2}>No category found.</td>
                        </tr>
                      )}
                    </tbody>
                  </>
                ) : (
                  <>
                    <thead>
                      <tr>
                        <th style={styles.th}>Brand Code</th>
                        <th style={styles.th}>Brand Name</th>
                        <th style={{ ...styles.th, ...styles.centerCell }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleBrandRows.length > 0 ? visibleBrandRows.map((brand) => (
                        <tr key={brand.id}>
                          <td style={styles.td}>{brand.brand_code || '-'}</td>
                          <td style={styles.td}>{brand.brand_name || '-'}</td>
                          <td style={{ ...styles.td, ...styles.centerCell }}>
                            {brand.is_active === false ? 'Inactive' : 'Active'}
                          </td>
                        </tr>
                      )) : (
                        <tr>
                          <td style={styles.td} colSpan={3}>No brand found.</td>
                        </tr>
                      )}
                    </tbody>
                  </>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {putawayModalEntries.length > 0 && storageAccess.shelvingQueueEdit ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Shelving</p>
                <h2 style={styles.modalTitle}>Store Shelving Queue Items</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closePutawayModal} style={styles.modalCancelButton} disabled={storingPutaway}>Cancel</button>
                <button type="submit" form="putaway-storage-form" style={styles.registerButton} disabled={storingPutaway}>
                  {storingPutaway ? 'Saving...' : 'Store to Shelving'}
                </button>
              </div>
            </div>
            {putawayError ? <p style={styles.modalInlineError}>{putawayError}</p> : null}
            <div style={styles.queueConfirmBox}>
              <div style={styles.rankingHeader}>
                <span style={styles.selectedLocationLabel}>Confirm Items</span>
                <strong style={styles.rankingBadgeText}>{putawayModalEntries.length} selected / {putawayConfirmationRows.reduce((sum, row) => sum + row.qty, 0)} pcs</strong>
              </div>
              <div style={styles.tableWrap}>
                <table style={styles.table}>
                  <thead><tr><th style={styles.th}>Item</th><th style={styles.th}>SKU</th><th style={styles.th}>Size</th><th style={styles.th}>Qty</th></tr></thead>
                  <tbody>{putawayConfirmationRows.map((row) => <tr key={row.key}>
                    <td style={styles.td}>{row.itemName}</td>
                    <td style={styles.td}>{row.sku || '-'}</td>
                    <td style={styles.td}>{row.size}</td>
                    <td style={styles.td}>{row.qty}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </div>
            <form id="putaway-storage-form" onSubmit={handlePutawaySubmit} style={styles.modalForm}>
              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Aisle Number</label>
                  <select name="locationId" value={putawayForm.locationId} onChange={handlePutawayLocationChange} style={styles.select} disabled={storingPutaway} required>
                    <option value="">Select aisle</option>
                    {putawayLocationIdOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Rack Number</label>
                  <input name="locationCode" value={putawayForm.locationCode} onChange={handlePutawayLocationChange} style={!putawayForm.locationId ? { ...styles.input, ...styles.controlDisabled } : styles.input} disabled={!putawayForm.locationId || storingPutaway} list="putaway-location-code-options" placeholder="Type or select rack" required />
                  <datalist id="putaway-location-code-options">{putawayLocationOptions.locationCodeOptions.map((option) => <option key={option} value={option} />)}</datalist>
                </div>
                <div style={styles.field}>
                  <label style={styles.label}>Level</label>
                  <select name="subLocation" value={putawayForm.subLocation} onChange={handlePutawayLocationChange} style={!putawayForm.locationCode ? { ...styles.select, ...styles.controlDisabled } : styles.select} disabled={!putawayForm.locationCode || storingPutaway} required>
                    <option value="">Select level</option>
                    {putawayLocationOptions.subLocationOptions.map((option) => <option key={option.id} value={option.sub_location}>{option.sub_location}</option>)}
                  </select>
                </div>
              </div>
              <div style={styles.selectedLocationBox}>
                <span style={styles.selectedLocationLabel}>Selected Shelving Location</span>
                <strong style={styles.selectedLocationValue}>{putawayLocationOptions.selectedLocation ? getLocationLabel(putawayLocationOptions.selectedLocation) : 'Choose a full shelving location first'}</strong>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {queueModalEntry && canStoreQueueItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>{queueModalEntry.package_type === 'ARKLINE_PO_RECEIPT' ? 'Store Arkline PO Receipt' : 'Store Queue Item'}</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeQueueModal} style={styles.modalCancelButton}>
                  Cancel
                </button>
                <button type="submit" form="storage-queue-form" style={styles.registerButton} disabled={storingQueue}>
                  {storingQueue ? 'Saving...' : 'Save to Storage'}
                </button>
              </div>
            </div>

            <div style={styles.selectedLocationBox}>
              <span style={styles.selectedLocationLabel}>
                {queueModalEntries.length > 1
                  ? `${queueModalEntries.length} Koli Selected`
                  : `${queueModalEntry.package_type === 'ARKLINE_PO_RECEIPT' ? `Arkline PO ${queueModalEntry.po_id || '-'}` : queueModalEntry.package_type === 'ARKLINE_QC' ? `Arkline QC ${queueModalEntry.po_id || '-'}` : queueModalEntry.package_type === 'ARKLINE_RE_QC' ? 'Arkline Re-QC' : queueModalEntry.package_type === 'RE_QC' ? 'Re-QC' : inboundById.get(Number(queueModalEntry.inbound_id))?.grn_number || 'PL Item'} / ${getQueueKoliLabel(queueModalEntry)}`}
              </span>
              <strong style={styles.selectedLocationValue}>
                {queueModalEntries.length > 1
                  ? `${queueModalEntries.reduce((sum, entry) => sum + Number(entry.items?.length || 0), 0)} item row(s)`
                  : getQueueGroupItemsLabel(queueModalEntry.items)}
              </strong>
              <span style={styles.cellMeta}>
                {queueModalEntries.length > 1
                  ? `Total Qty ${queueModalEntries.reduce((sum, entry) => sum + Number(entry.totalQty || 0), 0)} / ${queueModalEntry.storing_type || '-'}`
                  : `SKU ${getSkuList(queueModalEntry.items).join(', ') || '-'} / Size ${getQueueGroupSizeLabel(queueModalEntry.items)} / Total Qty ${queueModalEntry.totalQty} / ${queueModalEntry.storing_type || '-'}`}
              </span>
            </div>

            {queueModalError ? <p style={styles.modalInlineError}>{queueModalError}</p> : null}

            <div style={styles.queueConfirmBox}>
              <div style={styles.rankingHeader}>
                <span style={styles.selectedLocationLabel}>Confirm Koli Content</span>
                <strong style={styles.rankingBadgeText}>
                  {queueModalEntries.reduce((sum, entry) => sum + Number(entry.items?.length || 0), 0)} row(s)
                </strong>
              </div>
              <div style={styles.queueConfirmList}>
                {queueModalEntries.map((entry) => (
                  <div key={entry.key} style={styles.queueConfirmGroup}>
                    <span style={styles.selectedLocationLabel}>
                      {entry.package_type === 'ARKLINE_PO_RECEIPT' ? `Arkline PO ${entry.po_id || '-'}` : entry.package_type === 'ARKLINE_QC' ? `Arkline QC ${entry.po_id || '-'}` : entry.package_type === 'ARKLINE_RE_QC' ? 'Arkline Re-QC' : entry.package_type === 'RE_QC' ? 'Re-QC' : inboundById.get(Number(entry.inbound_id))?.grn_number || 'PL Item'} / {getQueueKoliLabel(entry)}
                    </span>
                    {entry.items.map((item) => (
                      <div key={item.id} style={styles.queueConfirmRow}>
                        <span style={styles.queueSkuText}>{getQueueItemSku(item) || '-'}</span>
                        <strong style={styles.queueItemText}>{getQueueItemName(item)}</strong>
                        <span style={styles.queueMetaText}>Size {item.size_label || '-'} / Qty {item.qty}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <form id="storage-queue-form" onSubmit={handleQueueStoreSubmit} style={styles.modalForm}>
              {['ARKLINE_REJECT', 'ARKLINE_PO_RECEIPT', 'ARKLINE_QC', 'ARKLINE_RE_QC'].includes(queueModalEntry.package_type) ? (
                <div style={styles.field}>
                  <label style={styles.label}>Pallet / Shelving Location</label>
                  <select
                    style={styles.select}
                    value={queueForm.rackLocationId || ''}
                    onChange={(event) => setQueueForm((current) => ({ ...current, rackLocationId: event.target.value }))}
                    required
                  >
                    <option value="">Select location</option>
                    {queueEligibleRackLocations.map((location) => (
                      <option key={location.id} value={String(location.id)}>{getLocationLabel(location)}</option>
                    ))}
                  </select>
                </div>
              ) : <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Warehouse Location</label>
                  <select
                    name="locationId"
                    value={queueForm.locationId}
                    onChange={handleQueueSelectChange}
                    style={styles.select}
                    required
                  >
                    <option value="">Select location id</option>
                    {queueLocationIdOptions.map((option) => (
                      <option key={option} value={String(option)}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Pallet / Reserve Shelf</label>
                  <input
                    name="locationCode"
                    value={queueForm.locationCode}
                    onChange={handleQueueSelectChange}
                    style={!queueForm.locationId ? { ...styles.input, ...styles.controlDisabled } : styles.input}
                    disabled={!queueForm.locationId}
                    list="queue-location-code-options"
                    placeholder="Type or select a pallet number"
                    required
                  />
                  <datalist id="queue-location-code-options">
                    {queueLocationCodeOptions.map((option) => (
                      <option key={option} value={option} />
                    ))}
                  </datalist>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Carton Number</label>
                  <select
                    name="subLocation"
                    value={queueForm.subLocation}
                    onChange={handleQueueSelectChange}
                    style={!queueForm.locationCode ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                    disabled={!queueForm.locationCode}
                    required
                  >
                    <option value="">Select sub location</option>
                    {queueSubLocationOptions.map((option) => (
                      <option key={option.id} value={option.sub_location}>
                        {option.sub_location}
                      </option>
                    ))}
                  </select>
                </div>
              </div>}

              <div style={styles.selectedLocationBox}>
                <span style={styles.selectedLocationLabel}>Selected Slot</span>
                <strong style={styles.selectedLocationValue}>
                  {selectedQueueLocation ? getLocationLabel(selectedQueueLocation) : 'Choose a full location first'}
                </strong>
              </div>

              {['ARKLINE_PO_RECEIPT', 'ARKLINE_REJECT', 'ARKLINE_QC', 'ARKLINE_RE_QC'].includes(queueModalEntry.package_type) ? (
                <div style={styles.field}>
                  <label style={styles.label} htmlFor="arkline-po-store-qty">Qty to Store (available {queueModalEntry.totalQty} pcs)</label>
                  <input
                    id="arkline-po-store-qty"
                    name="storeQty"
                    type="number"
                    min="1"
                    max={queueModalEntry.totalQty}
                    step="1"
                    value={queueForm.storeQty || ''}
                    onChange={handleQueueInputChange}
                    style={styles.input}
                    disabled={storingQueue}
                    required
                  />
                </div>
              ) : null}

              <div style={styles.field}>
                <label style={styles.label}>Notes</label>
                <textarea
                  name="notes"
                  value={queueForm.notes}
                  onChange={handleQueueInputChange}
                  style={styles.textarea}
                  placeholder="Optional notes"
                />
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {temporaryStoreModalRows.length > 0 && canStoreQueueItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Temporary Sales</p>
                <h2 style={styles.modalTitle}>
                  {temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'Move to Temp. Retur Keeping' : 'Store Back to Warehouse'}
                </h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeTemporaryStoreModal} style={styles.modalCancelButton}>Cancel</button>
                <button type="submit" form="temporary-sales-store-form" style={styles.registerButton} disabled={storingTemporarySales || filteredTemporaryStoreModalRows.length === 0}>
                  {storingTemporarySales ? 'Processing...' : temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'Move to Retur' : 'Store'}
                </button>
              </div>
            </div>

            {temporaryStoreError ? <p style={styles.modalInlineError}>{temporaryStoreError}</p> : null}

            <form id="temporary-sales-store-form" onSubmit={handleTemporaryStoreSubmit} style={styles.modalForm}>
              {temporaryStoreForm.locationType !== 'RETUR_KEEPING' ? (
                <div style={styles.field}>
                  <label style={styles.label}>Group</label>
                  <div style={{ ...styles.storageGroupToggleGrid, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }} role="group" aria-label="Store back group filter">
                    {TEMPORARY_SALES_GROUP_FILTERS.map((groupCode) => (
                      <button
                        key={groupCode}
                        type="button"
                        onClick={() => {
                          setTemporaryStoreGroup((current) => current === groupCode ? '' : groupCode)
                          setTemporaryStoreForm((current) => ({ ...current, locationId: '', locationCode: '', subLocation: '' }))
                          setTemporaryStoreBundleId('')
                          setTemporaryStoreBundleSize('')
                          setTemporaryStoreBundleQty('')
                          setTemporaryStoreError('')
                        }}
                        style={{
                          ...styles.storageGroupToggleButton,
                          minHeight: '32px',
                          ...(temporaryStoreGroup === groupCode ? styles.storageGroupToggleButtonActive : {}),
                        }}
                        aria-pressed={temporaryStoreGroup === groupCode}
                      >
                        {groupCode}
                      </button>
                    ))}
                  </div>
                  {filteredTemporaryStoreModalRows.length === 0 ? (
                    <p style={styles.modalText}>No selected items in this group.</p>
                  ) : null}
                </div>
              ) : null}
              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Storage Type</label>
                  <div style={{ ...styles.temporaryStoreTypeToggle, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }} role="group" aria-label="Temporary return destination">
                    {['PALLET', 'SHELVING', 'RETUR_KEEPING'].map((locationType) => (
                      <button
                        key={locationType}
                        type="button"
                        onClick={() => handleTemporaryStoreLocationChange({ target: { name: 'locationType', value: locationType } })}
                        disabled={locationType === 'RETUR_KEEPING' && filteredTemporaryStoreModalRows.some((row) => normalizeFilterValue(row.area_type || 'SALES') !== 'SALES')}
                        style={{
                          ...styles.typeToggleButton,
                          ...(temporaryStoreForm.locationType === locationType ? styles.typeToggleButtonActive : {}),
                          ...(locationType === 'RETUR_KEEPING' && filteredTemporaryStoreModalRows.some((row) => normalizeFilterValue(row.area_type || 'SALES') !== 'SALES') ? styles.controlDisabled : {}),
                        }}
                        aria-pressed={temporaryStoreForm.locationType === locationType}
                        title={locationType === 'RETUR_KEEPING' ? 'Temp. Retur Keeping' : undefined}
                      >
                        {locationType === 'PALLET' ? 'Pallet' : locationType === 'SHELVING' ? 'Shelving' : 'Retur Keep.'}
                      </button>
                    ))}
                  </div>
                </div>
                {temporaryStoreForm.locationType !== 'RETUR_KEEPING' ? (
                  <>
                    <div style={styles.field}>
                      <label style={styles.label}>{temporaryStoreForm.locationType === 'SHELVING' ? 'Aisle Number' : 'Warehouse Location'}</label>
                      <select name="locationId" value={temporaryStoreForm.locationId} onChange={handleTemporaryStoreLocationChange} style={styles.select} required>
                        <option value="">Select location id</option>
                        {temporaryStoreLocationIdOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    </div>
                    <div style={styles.field}>
                      <label style={styles.label}>{temporaryStoreForm.locationType === 'SHELVING' ? 'Rack Number' : 'Pallet Number'}</label>
                      <input
                        name="locationCode"
                        value={temporaryStoreForm.locationCode}
                        onChange={handleTemporaryStoreLocationChange}
                        style={!temporaryStoreForm.locationId ? { ...styles.input, ...styles.controlDisabled } : styles.input}
                        disabled={!temporaryStoreForm.locationId}
                        list="temporary-store-location-code-options"
                        required
                      />
                      <datalist id="temporary-store-location-code-options">
                        {temporaryStoreLocationCodeOptions.map((option) => <option key={option} value={option} />)}
                      </datalist>
                    </div>
                    <div style={styles.field}>
                      <label style={styles.label}>{temporaryStoreForm.locationType === 'SHELVING' ? 'Level' : 'Carton Number'}</label>
                      <select
                        name="subLocation"
                        value={temporaryStoreForm.subLocation}
                        onChange={handleTemporaryStoreLocationChange}
                        style={!temporaryStoreForm.locationCode ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                        disabled={!temporaryStoreForm.locationCode}
                        required
                      >
                        <option value="">Select sub location</option>
                        {temporaryStoreSubLocationOptions.map((option) => <option key={option.id} value={option.sub_location}>{option.sub_location}</option>)}
                      </select>
                    </div>
                  </>
                ) : null}
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Store format</label>
                <div style={styles.temporaryStoreTypeToggle} role="group" aria-label="Store format">
                  {[
                    ['COMPONENT', 'Store as SKU'],
                    ['BUNDLE', 'Store as Bundle'],
                  ].map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setTemporaryStoreMode(mode)
                        setTemporaryStoreError('')
                        if (mode === 'COMPONENT') {
                          setTemporaryStoreBundleId('')
                          setTemporaryStoreBundleSize('')
                          setTemporaryStoreBundleQty('')
                        }
                      }}
                      style={{
                        ...styles.typeToggleButton,
                        ...(temporaryStoreMode === mode ? styles.typeToggleButtonActive : {}),
                      }}
                      aria-pressed={temporaryStoreMode === mode}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {temporaryStoreMode === 'BUNDLE' ? (
                <div style={styles.filtersGrid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Available bundle</label>
                    <select
                      value={temporaryStoreBundleId}
                      onChange={(event) => {
                        setTemporaryStoreBundleId(event.target.value)
                        setTemporaryStoreBundleSize('')
                        setTemporaryStoreBundleQty('')
                        setTemporaryStoreError('')
                      }}
                      style={styles.select}
                      required
                    >
                      <option value="">Select bundle</option>
                      {temporaryStoreBundleOptions.map((bundle) => (
                        <option key={bundle.id} value={bundle.id}>
                          {bundle.bundle_code} | {bundle.bundle_name || 'Unnamed bundle'} ({bundle.is_size_dependent ? `${bundle.sizeOptions.length} sizes` : `${bundle.maxBundleQty} available`})
                        </option>
                      ))}
                    </select>
                  </div>
                  {selectedTemporaryStoreBundle?.is_size_dependent ? (
                    <div style={styles.field}>
                      <label style={styles.label}>Bundle size</label>
                      <select
                        value={temporaryStoreBundleSize}
                        onChange={(event) => {
                          setTemporaryStoreBundleSize(event.target.value)
                          setTemporaryStoreBundleQty('')
                          setTemporaryStoreError('')
                        }}
                        style={styles.select}
                        required
                      >
                        <option value="">Select size</option>
                        {selectedTemporaryStoreBundle.sizeOptions.map((option) => (
                          <option key={option.size} value={option.size}>
                            {option.size} ({option.maxBundleQty} available)
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <div style={styles.field}>
                    <label style={styles.label}>Bundle quantity</label>
                    <input
                      type="number"
                      min="1"
                      max={selectedTemporaryStoreBundleMaxQty || undefined}
                      value={temporaryStoreBundleQty}
                      onChange={(event) => {
                        const rawValue = event.target.value
                        setTemporaryStoreBundleQty(rawValue === '' ? '' : String(Math.min(Number(rawValue) || 0, selectedTemporaryStoreBundleMaxQty || 0)))
                      }}
                      style={styles.input}
                      placeholder={selectedTemporaryStoreBundleMaxQty ? `Max ${selectedTemporaryStoreBundleMaxQty}` : 'Enter bundle qty'}
                      required
                    />
                  </div>
                </div>
              ) : temporaryStoreForm.locationType === 'RETUR_KEEPING' ? (
                <div style={styles.queueConfirmList}>
                  {filteredTemporaryStoreModalRows.map((row) => (
                    <div key={row.id} style={styles.queueConfirmRow}>
                      <div style={styles.temporaryStoreItemSummary}>
                        <strong style={styles.queueItemText}>{row.sku_id ? `${row.sku_id} | ` : ''}{row.item_name || '-'}</strong>
                        <span style={styles.queueMetaText}>Size {row.size || '-'} / Available {Number(row.qty_in_area || 0)}</span>
                      </div>
                      <input
                        value={temporaryStoreQtys[String(row.id)] || ''}
                        onChange={(event) => {
                          const rawValue = event.target.value
                          const availableQty = Number(row.qty_in_area || 0)
                          const nextValue = rawValue === '' ? '' : String(Math.min(Math.max(0, Number(rawValue) || 0), availableQty))
                          setTemporaryStoreQtys((current) => ({ ...current, [String(row.id)]: nextValue }))
                        }}
                        style={{ ...styles.input, ...styles.temporaryStoreQtyInput }}
                        inputMode="numeric"
                        min="1"
                        max={Number(row.qty_in_area || 0)}
                        placeholder="Qty to move"
                        required
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div style={styles.queueConfirmList}>
                  {filteredTemporaryStoreModalRows.map((row) => (
                    <div key={row.id} style={styles.queueConfirmRow}>
                      <div style={styles.temporaryStoreItemSummary}>
                        <strong style={styles.queueItemText}>{row.sku_id ? `${row.sku_id} | ` : ''}{row.item_name}</strong>
                        <span style={styles.queueMetaText}>Size {row.size || '-'} / Available {row.qty_in_area}</span>
                      </div>
                      <input
                        value={temporaryStoreQtys[String(row.id)] || ''}
                        onChange={(event) => {
                          const rawValue = event.target.value
                          const availableQty = Number(row.qty_in_area || 0)
                          const nextValue = rawValue === '' ? '' : String(Math.min(Math.max(0, Number(rawValue) || 0), availableQty))
                          setTemporaryStoreQtys((current) => ({ ...current, [String(row.id)]: nextValue }))
                        }}
                        style={{ ...styles.input, ...styles.temporaryStoreQtyInput }}
                        inputMode="numeric"
                        min="1"
                        max={Number(row.qty_in_area || 0)}
                        placeholder="Qty"
                        required
                      />
                    </div>
                  ))}
                </div>
              )}

              {temporaryStoreMode === 'BUNDLE' ? (
                <p style={styles.modalText}>
                  The selected components will be converted into the chosen bundle SKU before they are {temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'moved to Temp. Retur Keeping' : 'stored'}.
                </p>
              ) : null}

              {temporaryStoreForm.locationType !== 'RETUR_KEEPING' && temporaryStoreMode === 'COMPONENT' ? (
                <div style={styles.field}>
                  <label style={styles.label}>Notes</label>
                  <textarea name="notes" value={temporaryStoreForm.notes} onChange={handleTemporaryStoreLocationChange} style={styles.textarea} placeholder="Optional notes" />
                </div>
              ) : null}
            </form>
          </div>
        </div>
      ) : null}

      {temporaryTakeOutModalRows.length > 0 && !temporaryTakeOutConfirmOpen ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Temp. Retur Keeping</p>
                <h2 style={styles.modalTitle}>Item Take Out</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeTemporaryTakeOutModal} style={styles.modalCancelButton}>Cancel</button>
                <button type="submit" form="temporary-retur-take-out-form" style={styles.takeButton}>Take Out</button>
              </div>
            </div>
            <p style={styles.modalText}>Enter the quantity to take out from Temp. Retur Keeping.</p>
            <form id="temporary-retur-take-out-form" onSubmit={handleTemporaryTakeOutSubmit} style={styles.modalForm}>
              {temporaryTakeOutModalRows.length === 1 ? (
                <div style={styles.takeModalSummaryGrid}>
                  <div style={styles.takeModalItemCard}>
                    <span style={styles.selectedLocationLabel}>Item</span>
                    <strong style={styles.takeModalItemName}>{temporaryTakeOutModalRows[0].sku_id ? `${temporaryTakeOutModalRows[0].sku_id} | ` : ''}{temporaryTakeOutModalRows[0].item_name || '-'}</strong>
                    <div style={styles.takeModalSizeBlock}>
                      <span style={styles.takeModalSizeLabel}>Size</span>
                      <strong style={styles.takeModalSizeValue}>{temporaryTakeOutModalRows[0].size || '-'}</strong>
                    </div>
                  </div>
                  <div style={styles.takeModalInfoCard}>
                    <span style={styles.selectedLocationLabel}>Source</span>
                    <strong style={styles.takeModalLocation}>Temp. Retur Keeping</strong>
                  </div>
                  <div style={styles.takeModalInfoCard}>
                    <span style={styles.selectedLocationLabel}>Available Qty</span>
                    <strong style={styles.takeModalQty}>{temporaryTakeOutModalRows[0].qty_in_area}</strong>
                  </div>
                </div>
              ) : null}
              <div style={styles.queueConfirmList}>
                {temporaryTakeOutModalRows.map((row) => (
                  <div key={row.id} style={styles.queueConfirmRow}>
                    <div style={styles.temporaryStoreItemSummary}>
                      <strong style={styles.queueItemText}>{row.sku_id ? `${row.sku_id} | ` : ''}{row.item_name}</strong>
                      <span style={styles.queueMetaText}>Size {row.size || '-'} / Available {row.qty_in_area}</span>
                    </div>
                    <input
                      value={temporaryTakeOutQtys[String(row.id)] || ''}
                      onChange={(event) => setTemporaryTakeOutQtys((current) => ({ ...current, [String(row.id)]: event.target.value }))}
                      style={{ ...styles.input, ...styles.temporaryStoreQtyInput }}
                      inputMode="numeric"
                      min="1"
                      max={Number(row.qty_in_area || 0)}
                      placeholder="Qty"
                      required
                    />
                  </div>
                ))}
              </div>
              {temporaryTakeOutError ? <p style={styles.modalInlineError}>{temporaryTakeOutError}</p> : null}
            </form>
          </div>
        </div>
      ) : null}

      {temporaryTakeOutConfirmOpen && temporaryTakeOutModalRows.length > 0 ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.confirmationModalCard} role="dialog" aria-modal="true" aria-labelledby="temporary-retur-take-out-confirmation-title">
            <p style={styles.modalEyebrow}>Temp. Retur Keeping</p>
            <h2 id="temporary-retur-take-out-confirmation-title" style={styles.modalTitle}>Confirm Take Out?</h2>
            <p style={styles.confirmationModalText}>
              Take out {temporaryTakeOutModalRows.reduce((sum, row) => sum + Number(temporaryTakeOutQtys[String(row.id)] || 0), 0)} total unit(s) from Temp. Retur Keeping?
            </p>
            <div style={styles.modalHeaderActions}>
              <button type="button" onClick={() => setTemporaryTakeOutConfirmOpen(false)} style={styles.modalCancelButton} disabled={takingTemporarySales}>Back</button>
              <button type="button" onClick={handleConfirmedTemporaryTakeOut} style={styles.takeButton} disabled={takingTemporarySales}>
                {takingTemporarySales ? 'Processing...' : 'Confirm Take Out'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {temporaryDestinationModal ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.temporarySelectionModalCard} role="dialog" aria-modal="true" aria-labelledby="temporary-destination-title">
            <div style={styles.modalHeader}>
              <h2 id="temporary-destination-title" style={styles.modalTitle}>Temp. Sales Area</h2>
              <button
                type="button"
                onClick={closeTemporarySelectionModal}
                style={styles.modalIconCloseButton}
                aria-label="Close temporary sales modal"
                title="Close"
                disabled={creatingTemporaryChecklist}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <form onSubmit={createTemporarySalesChecklist} style={styles.temporarySelectionForm}>
              <div style={styles.temporarySelectionToolbar}>
                <span style={styles.temporarySelectionCount}>
                  {temporarySelectionRows.length} {temporarySelectionRows.length === 1 ? 'item' : 'items'} / {temporarySelectionRows.reduce((total, row) => total + Number(temporarySelectionQtys[row.key] || 0), 0)} pcs selected
                </span>
                {temporaryDestinationModal === 'stock' ? (
                  <button type="button" onClick={useAllTemporarySelection} style={creatingTemporaryChecklist ? { ...styles.temporarySelectionAllButton, ...styles.processingButton } : styles.temporarySelectionAllButton} disabled={creatingTemporaryChecklist}>
                    Use All
                  </button>
                ) : null}
              </div>
              <div style={styles.temporarySelectionList}>
                {temporarySelectionRows.map((row) => (
                  <div key={row.key} style={styles.temporarySelectionRow}>
                    <div style={styles.temporaryStoreItemSummary}>
                      <strong style={styles.temporarySelectionItemName}>{row.label}</strong>
                      <span style={styles.queueMetaText}>{row.detail} / Available {row.maxQty}</span>
                    </div>
                    {row.source === 'stock' ? (
                      <input
                        type="number"
                        step="1"
                        min="1"
                        max={row.maxQty}
                        value={temporarySelectionQtys[row.key] ?? ''}
                        onChange={(event) => {
                          setTemporarySelectionQtys((current) => ({ ...current, [row.key]: event.target.value }))
                          setTemporarySelectionError('')
                        }}
                        style={{ ...styles.input, ...styles.temporaryStoreQtyInput }}
                        inputMode="numeric"
                        placeholder="Qty"
                        aria-label={`Quantity to move for ${row.label}`}
                        disabled={creatingTemporaryChecklist}
                      />
                    ) : <strong style={styles.temporarySelectionFixedQty}>{row.maxQty} pcs</strong>}
                  </div>
                ))}
              </div>
              {temporarySelectionError ? <p style={styles.modalInlineError}>{temporarySelectionError}</p> : null}
              <div style={styles.modalHeaderActions}>
                <button
                  type="submit"
                  style={creatingTemporaryChecklist ? { ...styles.registerButton, ...styles.processingButton } : styles.registerButton}
                  disabled={creatingTemporaryChecklist}
                >
                  {creatingTemporaryChecklist ? 'Processing...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {temporaryDiscrepancyEntry ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard} role="dialog" aria-modal="true" aria-labelledby="temporary-discrepancy-title">
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Temporary Sales Area</p>
                <h2 id="temporary-discrepancy-title" style={styles.modalTitle}>Report Discrepancy</h2>
              </div>
              <button type="button" onClick={closeTemporaryDiscrepancyModal} style={styles.modalCancelButton} disabled={savingTemporaryDiscrepancy}>Cancel</button>
            </div>
            <div style={styles.takeModalSummaryGrid}>
              <div style={styles.takeModalItemCard}>
                <span style={styles.selectedLocationLabel}>Item</span>
                <strong style={styles.takeModalItemName}>{temporaryDiscrepancyEntry.sku_id ? `${temporaryDiscrepancyEntry.sku_id} | ` : ''}{temporaryDiscrepancyEntry.item_name || '-'}</strong>
                <div style={styles.takeModalSizeBlock}>
                  <span style={styles.takeModalSizeLabel}>Size</span>
                  <strong style={styles.takeModalSizeValue}>{temporaryDiscrepancyEntry.size || '-'}</strong>
                </div>
              </div>
              <div style={styles.takeModalInfoCard}>
                <span style={styles.selectedLocationLabel}>System Qty</span>
                <strong style={styles.takeModalQty}>{Number(temporaryDiscrepancyEntry.qty_in_area || 0)}</strong>
              </div>
            </div>
            <form onSubmit={handleTemporaryDiscrepancySubmit} style={styles.modalForm}>
              <div style={styles.field}>
                <label style={styles.label}>Actual Qty</label>
                <input
                  value={temporaryDiscrepancyQty}
                  onChange={(event) => setTemporaryDiscrepancyQty(event.target.value)}
                  style={styles.input}
                  inputMode="numeric"
                  min="0"
                  step="1"
                  placeholder="Enter physical qty"
                  required
                />
              </div>
              <div style={styles.field}>
                <label style={styles.label}>Notes</label>
                <textarea
                  value={temporaryDiscrepancyNotes}
                  onChange={(event) => setTemporaryDiscrepancyNotes(event.target.value)}
                  style={styles.textarea}
                  placeholder="Explain the difference"
                />
              </div>
              {temporaryDiscrepancyError ? <p style={styles.modalInlineError}>{temporaryDiscrepancyError}</p> : null}
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeTemporaryDiscrepancyModal} style={styles.modalCancelButton} disabled={savingTemporaryDiscrepancy}>Cancel</button>
                <button type="submit" style={styles.registerButton} disabled={savingTemporaryDiscrepancy}>
                  {savingTemporaryDiscrepancy ? 'Saving...' : 'Save Discrepancy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {temporaryStoreConfirmOpen && filteredTemporaryStoreModalRows.length > 0 ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.confirmationModalCard} role="dialog" aria-modal="true" aria-labelledby="temporary-store-confirmation-title">
            <p style={styles.modalEyebrow}>{temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'Temp. Retur Keeping' : 'Confirm Storage'}</p>
            <h2 id="temporary-store-confirmation-title" style={styles.modalTitle}>
              {temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'Move to Temp. Retur Keeping?' : 'Store Back to Warehouse?'}
            </h2>
            <p style={styles.confirmationModalText}>
              {temporaryStoreForm.locationType === 'RETUR_KEEPING'
                ? temporaryStoreMode === 'BUNDLE'
                  ? `Move ${Number(temporaryStoreBundleQty || 0)} bundle(s) of ${selectedTemporaryStoreBundle?.bundle_code || 'the selected bundle'}${selectedTemporaryStoreBundle?.is_size_dependent ? `, size ${temporaryStoreBundleSize}` : ''} from Temporary Sales Area to Temp. Retur Keeping?`
                  : `Move ${filteredTemporaryStoreModalRows.reduce((sum, row) => sum + Number(temporaryStoreQtys[String(row.id)] || 0), 0)} total unit(s) from Temporary Sales Area to Temp. Retur Keeping?`
                : temporaryStoreMode === 'BUNDLE'
                  ? `Store ${Number(temporaryStoreBundleQty || 0)} bundle(s) of ${selectedTemporaryStoreBundle?.bundle_code || 'the selected bundle'}${selectedTemporaryStoreBundle?.is_size_dependent ? `, size ${temporaryStoreBundleSize}` : ''} to ${selectedTemporaryStoreLocation ? getLocationLabel(selectedTemporaryStoreLocation) : 'the selected location'}?`
                  : `Store ${filteredTemporaryStoreModalRows.reduce((sum, row) => sum + Number(temporaryStoreQtys[String(row.id)] || 0), 0)} total unit(s) to ${selectedTemporaryStoreLocation ? getLocationLabel(selectedTemporaryStoreLocation) : 'the selected location'}?`}
            </p>
            <div style={styles.modalHeaderActions}>
              <button type="button" onClick={() => setTemporaryStoreConfirmOpen(false)} style={styles.modalCancelButton}>Back</button>
              <button type="button" onClick={handleConfirmedTemporaryStore} style={styles.registerButton} disabled={storingTemporarySales}>
                {storingTemporarySales ? 'Processing...' : temporaryStoreForm.locationType === 'RETUR_KEEPING' ? 'Confirm Move' : 'Confirm Store'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {temporaryMoveConfirmEntry ? (
        <div style={{ ...styles.modalOverlay, zIndex: 70 }}>
          <div style={styles.confirmationModalCard} role="dialog" aria-modal="true" aria-labelledby="temporary-move-confirmation-title">
            <p style={styles.modalEyebrow}>Temporary Sales Area</p>
            <h2 id="temporary-move-confirmation-title" style={styles.modalTitle}>Move Item to Temporary Sales?</h2>
            <p style={styles.confirmationModalText}>
              Confirm that <strong>{temporaryMoveConfirmEntry.sku_id ? `${temporaryMoveConfirmEntry.sku_id} | ` : ''}{temporaryMoveConfirmEntry.item_name || 'this item'}</strong> will be moved with {Number(temporaryMoveConfirmEntry.qty_in_area || 0)} unit(s) from storage to the Temporary Sales Area.
            </p>
            <div style={styles.modalHeaderActions}>
              <button
                type="button"
                onClick={() => setTemporaryMoveConfirmEntry(null)}
                style={styles.modalCancelButton}
                disabled={movingTemporarySales}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleTemporaryMoveOut(temporaryMoveConfirmEntry)}
                style={styles.registerButton}
                disabled={movingTemporarySales}
              >
                {movingTemporarySales ? 'Moving...' : 'Confirm Move'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {reqcEntries.length > 0 && canMoveStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide} role="dialog" aria-modal="true" aria-label="Move to Re-QC Reguler">
            <form onSubmit={moveToRegularReqc} style={{ display: 'grid', gap: '16px' }}>
              <div style={styles.modalHeader}>
                <div style={styles.modalTitleGroup}>
                  <p style={styles.modalEyebrow}>Current Stock</p>
                  <h2 style={styles.modalTitle}>Move to Re-QC Reguler</h2>
                </div>
                <div style={styles.modalHeaderActions}>
                  <button type="button" onClick={() => setReqcEntries([])} style={styles.modalCancelButton} disabled={movingToReqc}>Cancel</button>
                  <button type="submit" style={styles.takeButton} disabled={movingToReqc}>{movingToReqc ? 'Moving...' : 'Move to Re-QC'}</button>
                </div>
              </div>
              <div style={{ maxHeight: 'min(56vh, 460px)', overflowY: 'auto', display: 'grid', gap: '8px' }}>
                {reqcEntries.map((entry) => (
                  <div key={entry.id} style={{ ...styles.takeModalItemCard, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(84px, 120px)', alignItems: 'end', gap: isCompactLayout ? '8px' : '16px' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ ...styles.takeModalItemName, overflowWrap: 'anywhere' }}>{getStorageItemDisplayName(entry)}</strong>
                      <div style={styles.moveMetaRow}>
                        <span style={styles.moveMetaPill}>Size {entry.size || '-'}</span>
                        <span style={styles.moveMetaPill}>Available {entry.qty}</span>
                        <span style={styles.moveMetaPill}>{getLocationLabel(entry.location)}</span>
                      </div>
                    </div>
                    <label style={{ ...styles.moveQtyField, flexDirection: 'column', alignItems: 'stretch' }}>
                      <span style={styles.moveQtyLabel}>Move Qty</span>
                      <input type="number" min="1" max={Math.floor(Number(entry.qty || 0))} step="1" inputMode="numeric" value={reqcQtys[String(entry.id)] ?? ''} onChange={(event) => setReqcQtys((current) => ({ ...current, [String(entry.id)]: event.target.value }))} style={{ ...styles.moveQtyInput, width: '100%', minWidth: 0 }} required />
                    </label>
                  </div>
                ))}
              </div>
              <strong style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>Total {reqcEntries.reduce((sum, entry) => sum + (Number(reqcQtys[String(entry.id)]) || 0), 0)} pcs</strong>
              {reqcError ? <p style={styles.modalInlineError} role="alert">{reqcError}</p> : null}
            </form>
          </div>
        </div>
      ) : null}

      {takeModalEntry && canTakeStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Item Take Out</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeTakeModal} style={styles.modalCancelButton}>
                  Cancel
                </button>
                <button type="submit" form="item-take-out-form" style={styles.takeButton} disabled={taking}>
                  {taking ? 'Processing...' : 'Take Out'}
                </button>
              </div>
            </div>

            <div style={styles.takeModalSummaryGrid}>
              <div style={styles.takeModalItemCard}>
                <span style={styles.selectedLocationLabel}>Item</span>
                <strong style={styles.takeModalItemName}>{getStorageItemDisplayName(takeModalEntry)}</strong>
                <div style={styles.takeModalSizeBlock}>
                  <span style={styles.takeModalSizeLabel}>Size</span>
                  <strong style={styles.takeModalSizeValue}>{takeModalEntry.size || '-'}</strong>
                </div>
              </div>
              <div style={styles.takeModalInfoCard}>
                <span style={styles.selectedLocationLabel}>Location</span>
                <strong style={styles.takeModalLocation}>{getLocationLabel(takeModalEntry.location)}</strong>
              </div>
              <div style={styles.takeModalInfoCard}>
                <span style={styles.selectedLocationLabel}>Available Qty</span>
                <strong style={styles.takeModalQty}>{takeModalEntry.qty}</strong>
              </div>
            </div>

            <form id="item-take-out-form" onSubmit={handleTakeOut} style={styles.modalForm}>
              <div style={styles.takeControlPanel}>
                <div style={{ ...styles.field, ...styles.takeQtyField }}>
                  <label style={styles.label}>Take Out Qty</label>
                  <input
                    name="qty"
                    value={takeForm.qty}
                    onChange={handleTakeFormChange}
                    style={styles.input}
                    inputMode="numeric"
                    placeholder="Enter qty"
                    min="1"
                    max={Number(takeModalEntry.qty || 0)}
                    disabled={takeForm.takeOutAll}
                    required={!takeForm.takeOutAll}
                  />
                </div>

                <label style={styles.takeAllToggle}>
                  <input
                    type="checkbox"
                    name="takeOutAll"
                    checked={takeForm.takeOutAll}
                    onChange={handleTakeFormChange}
                  />
                  Take out all
                </label>

                {takeModalError ? <p style={styles.modalInlineError}>{takeModalError}</p> : null}
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {moveModalEntry && canMoveStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCardWide}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Move Item Location</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeMoveModal} style={styles.modalCancelButton}>
                  Cancel
                </button>
                <button type="submit" form="move-item-location-form" style={styles.takeButton} disabled={moving}>
                  {moving ? 'Moving...' : 'Move To'}
                </button>
              </div>
            </div>

            <div style={{
              ...styles.moveSummaryGrid,
              ...(isCompactLayout ? { gridTemplateColumns: 'minmax(0, 1fr)' } : {}),
              maxHeight: '240px',
              overflowY: 'auto',
            }}>
              <div style={styles.takeModalItemCard}>
                <span style={styles.selectedLocationLabel}>{moveModalEntries.length} Selected Item(s)</span>
                {moveModalEntries.map((entry) => (
                  <div key={entry.id} style={{ padding: '8px 0', borderBottom: '1px solid #e2e8f0' }}>
                    <strong style={{ ...styles.takeModalItemName, overflowWrap: 'anywhere' }}>{getStorageItemDisplayName(entry)}</strong>
                    <div style={styles.moveMetaRow}>
                      <span style={styles.moveMetaPill}>Size {entry.size || '-'}</span>
                      <span style={styles.moveMetaPill}>Available {entry.qty || 0}</span>
                      <span style={styles.moveMetaPill}>{getLocationLabel(entry.location)}</span>
                    </div>
                    <label style={styles.moveQtyField}>
                      <span style={styles.moveQtyLabel}>Move Qty</span>
                      <input
                        type="number"
                        min="1"
                        max={Number(entry.qty || 0)}
                        step="1"
                        value={moveQtys[String(entry.id)] || ''}
                        data-entry-id={String(entry.id)}
                        onChange={handleMoveQtyChange}
                        style={styles.moveQtyInput}
                        inputMode="numeric"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </div>

            <form id="move-item-location-form" onSubmit={handleMoveSubmit} style={styles.modalForm}>
              <div style={styles.filtersGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Storage Type</label>
                  <select
                    name="locationType"
                    value={moveForm.locationType}
                    onChange={handleMoveSelectChange}
                    style={styles.select}
                    required
                  >
                    <option value="">Select location type</option>
                    {moveLocationTypeOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>{isMoveShelvingLocation ? 'Aisle Number' : 'Warehouse Location'}</label>
                  <select
                    name="locationId"
                    value={moveForm.locationId}
                    onChange={handleMoveSelectChange}
                    style={!moveForm.locationType ? { ...styles.select, ...styles.controlDisabled } : styles.select}
                    disabled={!moveForm.locationType}
                    required
                  >
                    <option value="">Select location id</option>
                    {moveLocationIdOptions.map((option) => (
                      <option key={option} value={String(option)}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>{isMoveShelvingLocation ? 'Rack Number' : 'Pallet Number'}</label>
                  <div style={styles.typeaheadWrap} onBlur={handleMoveLocationCodeBlur}>
                    <input
                      name="locationCode"
                      value={moveForm.locationCode}
                      onChange={handleMoveLocationCodeInputChange}
                      onFocus={handleMoveLocationCodeFocus}
                      onClick={handleMoveLocationCodeFocus}
                      style={!moveForm.locationId ? { ...styles.input, ...styles.controlDisabled } : styles.input}
                      disabled={!moveForm.locationId}
                      placeholder="Type or select location"
                      autoComplete="off"
                      required
                    />
                    {isMoveLocationCodeMenuOpen && moveForm.locationId ? (
                      <div style={styles.typeaheadMenu}>
                        {filteredMoveLocationCodeOptions.length > 0 ? filteredMoveLocationCodeOptions.map((option) => (
                          <button
                            key={option}
                            type="button"
                            style={styles.typeaheadOption}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => handleMoveLocationCodeSelect(option)}
                          >
                            {option}
                          </button>
                        )) : (
                          <div style={styles.typeaheadEmpty}>No location found.</div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>
                    {isMoveShelvingLocation
                      ? (isMoveArklineLocation ? 'ARKLINE Level' : 'Level')
                      : isMoveArklineLocation ? 'Carton Number (Optional)' : 'Carton Number'}
                  </label>
                  <select
                    name="subLocation"
                    value={moveForm.subLocation}
                    onChange={handleMoveSelectChange}
                    style={isMoveSubLocationEnabled ? styles.select : { ...styles.select, ...styles.controlDisabled }}
                    disabled={!isMoveSubLocationEnabled}
                    required={isMoveSubLocationRequired}
                  >
                    <option value="">
                      {isMoveShelvingLocation
                        ? 'Select level'
                        : isMoveArklineLocation ? 'Not required for Arkline pallet' : 'Select carton number'}
                    </option>
                    {moveSubLocationOptions.map((option) => (
                      <option key={option.id} value={option.sub_location}>
                        {option.sub_location}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={styles.selectedLocationBox}>
                <span style={styles.selectedLocationLabel}>Destination Slot</span>
                <strong style={styles.selectedLocationValue}>
                  {selectedMoveLocation ? getLocationLabel(selectedMoveLocation) : 'Choose a destination location first'}
                </strong>
              </div>

              {moveModalError ? <p style={styles.modalInlineError}>{moveModalError}</p> : null}
            </form>
          </div>
        </div>
      ) : null}

      {categoryModalEntries.length > 0 && canCategorizeStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Set Item Category</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeCategoryModal} style={styles.modalCancelButton}>
                  Cancel
                </button>
                <button type="submit" form="item-category-form" style={styles.editButton} disabled={categorizing}>
                  {categorizing ? 'Saving...' : 'Save Category'}
                </button>
              </div>
            </div>

            {categoryModalEntries.length === 1 ? (
              <>
                <p style={styles.modalText}>
                  <strong>Item:</strong> {getStorageItemDisplayName(categoryModalEntries[0])}
                </p>
                <p style={styles.modalText}>
                  <strong>Location:</strong> {getLocationLabel(categoryModalEntries[0].location)}
                </p>
              </>
            ) : (
              <p style={styles.modalText}>
                <strong>Selected Items:</strong> {categoryModalEntries.length} storage row(s)
              </p>
            )}

            <form id="item-category-form" onSubmit={handleCategorySubmit} style={styles.modalForm}>
              <div style={styles.field}>
                <label style={styles.label}>Category</label>
                <select
                  name="categoryId"
                  value={categoryForm.categoryId}
                  onChange={(event) => setCategoryForm({
                    categoryId: event.target.value,
                    subCategoryId: '',
                    itemTypeId: '',
                  })}
                  style={styles.select}
                >
                  <option value="">Uncategorized</option>
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </div>
              {categoryForm.categoryId ? (
                <div style={styles.field}>
                  <label style={styles.label}>Sub Category</label>
                  <select
                    name="subCategoryId"
                    value={categoryForm.subCategoryId}
                    onChange={(event) => setCategoryForm((prev) => ({
                      ...prev,
                      subCategoryId: event.target.value,
                      itemTypeId: '',
                    }))}
                    style={styles.select}
                    disabled={subCategoryOptions.length === 0}
                    required={subCategoryOptions.length > 0}
                  >
                    <option value="">{subCategoryOptions.length > 0 ? 'Select sub category' : 'No sub category available'}</option>
                    {subCategoryOptions.map((subCategory) => (
                      <option key={subCategory.id} value={subCategory.id}>
                        {subCategory.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {categoryForm.subCategoryId ? (
                <div style={styles.field}>
                  <label style={styles.label}>Item Type</label>
                  <select
                    name="itemTypeId"
                    value={categoryForm.itemTypeId}
                    onChange={(event) => setCategoryForm((prev) => ({ ...prev, itemTypeId: event.target.value }))}
                    style={styles.select}
                    disabled={itemTypeOptions.length === 0}
                    required={itemTypeOptions.length > 0}
                  >
                    <option value="">{itemTypeOptions.length > 0 ? 'Select item type' : 'No item type available'}</option>
                    {itemTypeOptions.map((itemType) => (
                      <option key={itemType.id} value={itemType.id}>
                        {itemType.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {categoryModalError ? <p style={styles.modalInlineError}>{categoryModalError}</p> : null}
            </form>
          </div>
        </div>
      ) : null}

      {isShelvingUploadModalOpen && canViewShelvingUpload ? (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCardWide, ...styles.shelvingUploadModalCard }}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Storage</p>
                <h2 style={styles.modalTitle}>Upload</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button
                  type="button"
                  onClick={() => setIsShelvingUploadModalOpen(false)}
                  style={styles.modalCloseButton}
                >
                  Close
                </button>
              </div>
            </div>
            <ShelvingUploadClient
              showHeader={false}
              storageRows={storageRows}
              temporarySalesRows={temporarySalesRows}
              bundleRows={storageBundles}
              bundleComponentRows={storageBundleComponents}
              canUpload={canAddShelvingUpload}
              canManage={canManageShelvingUpload}
              canRetry={Boolean(storageAccess.isAdmin)}
              lockedGroup={lockedStorageGroup}
              onInventoryChanged={() => refreshInventoryData({ showLoading: false, forceStorage: true })}
            />
          </div>
        </div>
      ) : null}

      {editModalEntry && canEditStorageItem ? (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <div style={styles.modalTitleGroup}>
                <p style={styles.modalEyebrow}>Warehouse</p>
                <h2 style={styles.modalTitle}>Edit Item Detail</h2>
              </div>
              <div style={styles.modalHeaderActions}>
                <button type="button" onClick={closeEditModal} style={styles.modalCancelButton}>
                  Cancel
                </button>
                <button type="submit" form="edit-item-detail-form" style={styles.editButton} disabled={editing}>
                  {editing ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>

            <p style={styles.modalText}>
              <strong>Location:</strong> {getLocationLabel(editModalEntry.location)}
            </p>

            <form id="edit-item-detail-form" onSubmit={handleEditSubmit} style={styles.modalForm}>
              <div style={styles.field}>
                <label style={styles.label}>Item Name</label>
                <input
                  name="itemName"
                  value={editForm.itemName}
                  onChange={handleEditFormChange}
                  style={styles.input}
                  required
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Size</label>
                <input
                  name="size"
                  value={editForm.size}
                  onChange={handleEditFormChange}
                  style={styles.input}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Qty</label>
                <input
                  name="qty"
                  value={editForm.qty}
                  onChange={handleEditFormChange}
                  style={styles.input}
                  inputMode="numeric"
                  min="1"
                  required
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Notes</label>
                <textarea
                  name="notes"
                  value={editForm.notes}
                  onChange={handleEditFormChange}
                  style={styles.textarea}
                />
              </div>

            </form>
          </div>
        </div>
      ) : null}
    </section>
  )
}

const styles = {
  wrapper: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px',
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
    padding: '18px',
    border: '1px solid #dbe4f0',
    borderRadius: '22px',
    background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.99) 0%, rgba(241, 246, 252, 0.98) 100%)',
    boxShadow: '0 24px 54px rgba(15, 23, 42, 0.08)',
  },
  pageHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '16px',
    flexWrap: 'wrap',
  },
  mapButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '40px',
    padding: '0 16px',
    borderRadius: '10px',
    background: '#111827',
    color: '#fff',
    fontSize: '14px',
    fontWeight: '700',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    marginTop: '6px',
  },
  headerCopy: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    flex: '1 1 280px',
    maxWidth: '720px',
  },
  eyebrow: {
    margin: 0,
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '800',
    letterSpacing: 0,
    lineHeight: 1,
    textTransform: 'uppercase',
  },
  iconActionButton: {
    width: '38px',
    height: '38px',
    borderRadius: '12px',
    border: '1px solid #dbe4ef',
    background: '#fff',
    color: '#0f172a',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    textDecoration: 'none',
    boxShadow: '0 10px 22px rgba(15, 23, 42, 0.06)',
    padding: 0,
  },
  iconActionButtonWithBadge: {
    position: 'relative',
  },
  iconActionButtonDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed',
  },
  actionBadge: {
    position: 'absolute',
    top: '-6px',
    right: '-6px',
    minWidth: '18px',
    height: '18px',
    padding: '0 5px',
    borderRadius: '999px',
    background: '#111827',
    color: '#fff',
    border: '2px solid #fff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '10px',
    fontWeight: '900',
    lineHeight: 1,
    boxSizing: 'border-box',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
  },
  mobileHeaderActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flex: '0 0 100%',
    width: '100%',
    flexWrap: 'nowrap',
    marginTop: '2px',
  },
  actionIcon: {
    width: '20px',
    height: '20px',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  storeEmoji: {
    display: 'block',
    fontSize: '20px',
    lineHeight: 1,
  },
  registerButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '40px',
    padding: '0 16px',
    border: 'none',
    borderRadius: '10px',
    background: '#2563eb',
    color: '#fff',
    fontSize: '14px',
    fontWeight: '700',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  processingButton: {
    background: '#cbd5e1',
    color: '#64748b',
    cursor: 'not-allowed',
    boxShadow: 'none',
  },
  title: {
    margin: 0,
    width: 'auto',
    fontSize: '30px',
    fontWeight: '900',
    lineHeight: 1,
    color: '#0f172a',
  },
  subtitle: {
    margin: '8px 0 0',
    color: '#64748b',
    fontSize: '13px',
    lineHeight: 1.5,
  },
  card: {
    background: 'transparent',
    border: 'none',
    borderRadius: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  kpiCard: {
    background: 'rgba(255, 255, 255, 0.98)',
    border: '1px solid #e2e8f0',
    borderRadius: '16px',
    padding: '18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  kpiTopRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: '10px',
    alignItems: 'stretch',
  },
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))',
    gap: '10px',
    alignItems: 'stretch',
    flex: '1 1 320px',
    maxWidth: '560px',
    marginLeft: 'auto',
    minWidth: 0,
  },
  kpiHeader: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    gap: '16px',
    flexWrap: 'wrap',
  },
  kpiTitle: {
    margin: 0,
    fontSize: '20px',
  },
  kpiText: {
    marginTop: '8px',
    marginBottom: 0,
    color: '#6b7280',
    fontSize: '14px',
  },
  kpiDateField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    minWidth: 0,
  },
  summaryMetricGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: '10px',
  },
  compactMetricCard: {
    minWidth: 0,
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    overflow: 'hidden',
  },
  palletMetricCard: {
    background: '#eff6ff',
    borderColor: '#bfdbfe',
  },
  shelvingMetricCard: {
    background: '#f0fdf4',
    borderColor: '#bbf7d0',
  },
  totalMetricCard: {
    background: '#0f172a',
    borderColor: '#0f172a',
    justifyContent: 'center',
  },
  totalMetricLabel: {
    fontSize: '11px',
    fontWeight: '800',
    color: '#e2e8f0',
    textTransform: 'uppercase',
    letterSpacing: 0,
  },
  activityStack: {
    display: 'grid',
    gridTemplateColumns: '1fr',
    gap: '10px',
  },
  recordedMetricCard: {
    minHeight: '82px',
  },
  kpiValueLabel: {
    fontSize: '11px',
    fontWeight: '800',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0,
    lineHeight: 1.15,
    overflowWrap: 'anywhere',
  },
  kpiValue: {
    fontSize: 'clamp(20px, 6vw, 28px)',
    lineHeight: 1,
    color: '#0f172a',
    fontVariantNumeric: 'tabular-nums',
    overflowWrap: 'anywhere',
  },
  compactMetricValue: {
    fontSize: 'clamp(19px, 5.4vw, 22px)',
  },
  totalMetricValue: {
    fontSize: 'clamp(21px, 6vw, 26px)',
    color: '#fff',
  },
  kpiFootnote: {
    fontSize: '12px',
    color: '#476089',
    fontWeight: '600',
  },
  filtersGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 136px), 1fr))',
    gap: '10px',
    alignItems: 'end',
    minWidth: 0,
    maxWidth: '100%',
  },
  palletFiltersGrid: {
    gridTemplateColumns: 'minmax(190px, 0.9fr) minmax(200px, 1fr) minmax(186px, 1fr) minmax(144px, 0.68fr) minmax(120px, 0.56fr)',
  },
  shelvingFiltersGrid: {
    gridTemplateColumns: 'minmax(178px, 0.75fr) minmax(320px, 1.3fr) minmax(150px, 0.65fr)',
    justifyContent: 'flex-start',
    alignItems: 'end',
  },
  allStorageFiltersGrid: {
    gridTemplateColumns: 'minmax(178px, 210px) minmax(150px, 170px)',
    justifyContent: 'flex-start',
  },
  filtersGridCompact: {
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 136px), 1fr))',
  },
  fullWidthField: {
    gridColumn: '1 / -1',
  },
  rejectKoliPanel: {
    width: 'min(100%, 380px)',
    border: '1px solid #dbeafe',
    background: '#eff6ff',
    borderRadius: '12px',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  rejectKoliPanelHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'nowrap',
  },
  rejectKoliToggleGroup: {
    display: 'inline-grid',
    gridTemplateColumns: 'repeat(2, minmax(58px, 1fr))',
    gap: '3px',
    padding: '3px',
    border: '1px solid #bfdbfe',
    borderRadius: '9px',
    background: '#fff',
  },
  rejectKoliToggleButton: {
    height: '26px',
    border: '1px solid transparent',
    borderRadius: '7px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '11px',
    fontWeight: '800',
    cursor: 'pointer',
    fontFamily: 'inherit',
    padding: '0 8px',
  },
  rejectKoliToggleButtonActive: {
    border: '1px solid #111827',
    background: '#111827',
    color: '#fff',
  },
  rejectKoliNumberBadge: {
    minWidth: '104px',
    color: '#111827',
    fontSize: '26px',
    fontWeight: '900',
    lineHeight: 1,
    letterSpacing: 0,
    textAlign: 'right',
    whiteSpace: 'nowrap',
  },
  rejectKoliSelect: {
    height: '40px',
    fontSize: '13px',
  },
  storageTabs: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
    position: 'relative',
    isolation: 'isolate',
  },
  storageTabList: {
    position: 'relative',
    zIndex: 2,
    display: 'inline-flex',
    alignSelf: 'flex-start',
    alignItems: 'flex-end',
    gap: '2px',
    marginBottom: '-1px',
    maxWidth: '100%',
    overflowX: 'auto',
  },
  storageTabListCompact: {
    width: '100%',
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    overflowX: 'hidden',
  },
  storagePrimaryTabWrap: {
    display: 'flex',
    position: 'relative',
    minWidth: 0,
  },
  storagePrimaryTabWrapCompact: {
    width: '100%',
  },
  storageTabButton: {
    minHeight: '42px',
    minWidth: '138px',
    padding: '0 14px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRadius: '16px 16px 0 0',
    background: 'transparent',
    color: '#94a3b8',
    cursor: 'pointer',
    display: 'flex',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  storageTabButtonCompact: {
    width: '100%',
    minWidth: 0,
    padding: '0 6px',
  },
  storageTabButtonWithGuide: {
    minWidth: '174px',
    paddingRight: '30px',
  },
  storageTabButtonActive: {
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderLeftWidth: '1px',
    borderTopColor: '#e2e8f0',
    borderRightColor: '#e2e8f0',
    borderLeftColor: '#e2e8f0',
    background: '#fff',
    color: '#111827',
  },
  storageTabLabel: {
    fontSize: '13px',
    fontWeight: '750',
    lineHeight: 1.1,
    whiteSpace: 'nowrap',
  },
  storageTabLabelWithGuideCompact: {
    maxWidth: 'calc(100% - 18px)',
    fontSize: '11px',
    whiteSpace: 'normal',
  },
  storageTabUnderline: {
    position: 'absolute',
    right: '16px',
    bottom: '8px',
    left: '16px',
    height: '2px',
    borderRadius: '999px',
    background: '#111827',
  },
  storageTabPanel: {
    position: 'relative',
    zIndex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '18px',
    border: '1px solid #e2e8f0',
    borderRadius: '0 22px 22px 22px',
    background: 'rgba(248, 250, 252, 0.98)',
    boxShadow: '0 16px 34px rgba(15, 23, 42, 0.05)',
  },
  rejectSourceToggle: {
    display: 'inline-flex',
    alignSelf: 'flex-start',
    gap: '4px',
    padding: '4px',
    border: '1px solid #dbe2ea',
    borderRadius: '8px',
    background: '#f1f5f9',
  },
  rejectHeadingRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '12px',
    marginTop: '12px',
    marginBottom: '8px',
  },
  rejectSourceToggleButton: {
    minHeight: '36px',
    minWidth: '96px',
    padding: '0 14px',
    border: 0,
    borderRadius: '5px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  rejectSourceToggleButtonActive: {
    background: '#fff',
    color: '#111827',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
  },
  storageWorkspaceTabs: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    maxWidth: '100%',
    marginTop: '-19px',
    marginBottom: '2px',
    marginLeft: '-18px',
    padding: '5px 7px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#e2e8f0',
    borderRightColor: '#e2e8f0',
    borderBottomColor: '#e2e8f0',
    borderLeftColor: '#e2e8f0',
    borderRadius: '0 18px 18px 18px',
    background: '#fff',
    overflowX: 'auto',
    alignSelf: 'flex-start',
    scrollbarWidth: 'none',
    boxShadow: 'none',
  },
  storageWorkspaceTabButton: {
    minHeight: '28px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    padding: '0 10px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRadius: '999px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '800',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  storageWorkspaceTabButtonActive: {
    background: '#111827',
    color: '#fff',
  },
  temporarySalesShell: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    minWidth: 0,
    padding: 0,
  },
  temporarySalesHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '14px',
    flexWrap: 'wrap',
  },
  temporarySalesEyebrow: {
    margin: '0 0 4px',
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  temporarySalesTitle: {
    margin: 0,
    color: '#0f172a',
    fontSize: '20px',
    fontWeight: '900',
    lineHeight: 1.15,
  },
  temporarySalesSubtitle: {
    margin: '6px 0 0',
    maxWidth: '680px',
    color: '#64748b',
    fontSize: '12px',
    lineHeight: 1.45,
  },
  temporarySalesActiveBadge: {
    minHeight: '28px',
    display: 'inline-flex',
    alignItems: 'center',
    padding: '0 10px',
    borderRadius: '999px',
    background: '#eef2ff',
    color: '#3730a3',
    fontSize: '11px',
    fontWeight: '900',
    whiteSpace: 'nowrap',
  },
  temporarySalesKpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
    gap: '8px',
  },
  temporarySalesKpiGridCompact: {
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  },
  temporarySalesKpiCard: {
    minHeight: '72px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: '4px',
    padding: '10px 12px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#e2e8f0',
    borderRightColor: '#e2e8f0',
    borderBottomColor: '#e2e8f0',
    borderLeftColor: '#e2e8f0',
    borderRadius: '10px',
  },
  temporarySalesKpiWaiting: {
    background: '#f8fafc',
  },
  temporarySalesKpiActive: {
    background: '#eff6ff',
  },
  temporarySalesKpiDue: {
    background: '#fffbeb',
  },
  temporarySalesKpiOverdue: {
    background: '#fff1f2',
  },
  temporarySalesKpiLabel: {
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  temporarySalesKpiValue: {
    color: '#0f172a',
    fontSize: '24px',
    fontWeight: '900',
    lineHeight: 1,
    fontVariantNumeric: 'tabular-nums',
  },
  temporarySalesToolbar: {
    display: 'grid',
    gridTemplateColumns: 'minmax(240px, 1fr) minmax(160px, 220px) minmax(360px, auto) 44px 44px',
    gap: '10px',
    alignItems: 'end',
  },
  temporarySalesToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr)',
  },
  temporarySalesResetCompact: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  temporarySalesToolbarAction: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: '8px',
  },
  temporarySalesStatusToggle: {
    minHeight: '44px',
    width: 'fit-content',
    maxWidth: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: '3px',
    padding: '4px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#dbe4ef',
    borderRightColor: '#dbe4ef',
    borderBottomColor: '#dbe4ef',
    borderLeftColor: '#dbe4ef',
    borderRadius: '10px',
    background: '#f8fafc',
    overflowX: 'auto',
  },
  temporarySalesStatusButton: {
    minHeight: '34px',
    padding: '0 10px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRadius: '8px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '11px',
    fontWeight: '800',
    fontFamily: 'inherit',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  temporarySalesStatusButtonActive: {
    background: '#111827',
    color: '#fff',
  },
  temporarySalesStatusButtonDisabled: {
    color: '#a8b1bd',
    cursor: 'not-allowed',
    opacity: 0.55,
  },
  temporaryModeBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '18px',
    height: '18px',
    padding: '0 4px',
    marginLeft: '4px',
    borderRadius: '9px',
    background: '#e2e8f0',
    color: '#334155',
    fontSize: '10px',
    fontWeight: 800,
    fontVariantNumeric: 'tabular-nums',
  },
  temporarySalesTable: {
    width: '100%',
    minWidth: '1040px',
    borderCollapse: 'collapse',
    tableLayout: 'fixed',
  },
  temporarySalesValueCell: {
    padding: '8px 10px',
    borderBottom: '1px solid #f3f4f6',
    fontSize: '12px',
    lineHeight: 1.35,
    textAlign: 'center',
    verticalAlign: 'middle',
  },
  temporaryCancelledCaseNote: {
    marginTop: '4px',
    color: '#9a3412',
    fontSize: '11px',
    fontWeight: '600',
    lineHeight: 1.4,
  },
  temporarySalesTh: {
    textAlign: 'center',
    verticalAlign: 'middle',
  },
  temporarySalesTables: {
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
    minWidth: 0,
  },
  temporarySalesHistorySection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    minWidth: 0,
  },
  temporarySalesHistoryHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  temporarySalesHistoryTitle: {
    margin: 0,
    color: '#111827',
    fontSize: '16px',
    fontWeight: '800',
  },
  temporarySalesHistorySubtitle: {
    margin: '4px 0 0',
    color: '#64748b',
    fontSize: '12px',
  },
  temporarySalesHistoryCount: {
    color: '#64748b',
    fontSize: '12px',
    fontWeight: '800',
    whiteSpace: 'nowrap',
  },
  temporarySalesEmptyCell: {
    padding: '40px 20px',
    textAlign: 'center',
    background: '#fff',
  },
  temporarySalesEmptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    color: '#0f172a',
    fontSize: '13px',
  },
  temporaryStoreItemSummary: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    flex: '1 1 auto',
  },
  temporaryStoreQtyInput: {
    width: '112px',
    flex: '0 0 112px',
  },
  temporaryStoreTypeToggle: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '3px',
    minHeight: '44px',
    padding: '3px',
    border: '1px solid #dbe4ef',
    borderRadius: '10px',
    background: '#f8fafc',
  },
  confirmationModalCard: {
    width: 'min(440px, calc(100vw - 32px))',
    padding: '24px',
    border: '1px solid #dbe4ef',
    borderRadius: '16px',
    background: '#fff',
    boxShadow: '0 20px 50px rgba(15, 23, 42, 0.18)',
  },
  confirmationModalText: {
    margin: '12px 0 24px',
    color: '#475569',
    fontSize: '14px',
    lineHeight: 1.5,
  },
  temporarySelectionModalCard: {
    width: 'min(640px, calc(100vw - 32px))',
    maxHeight: 'calc(100dvh - 32px)',
    padding: 'clamp(16px, 3vw, 24px)',
    border: '1px solid #dbe4ef',
    borderRadius: '8px',
    background: '#fff',
    boxShadow: '0 20px 50px rgba(15, 23, 42, 0.18)',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    overflow: 'hidden',
  },
  temporarySelectionForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    flex: '1 1 auto',
    minHeight: 0,
    overflow: 'hidden',
  },
  temporarySelectionToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  temporarySelectionCount: {
    color: '#475569',
    fontSize: '13px',
    fontWeight: '700',
    fontVariantNumeric: 'tabular-nums',
  },
  temporarySelectionAllButton: {
    minHeight: '32px',
    padding: '0 12px',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    background: '#f8fafc',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  temporarySelectionList: {
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minHeight: 0,
    maxHeight: 'min(50dvh, 480px)',
    overflowY: 'auto',
    borderTop: '1px solid #e2e8f0',
    borderBottom: '1px solid #e2e8f0',
  },
  temporarySelectionRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '16px',
    flexWrap: 'wrap',
    padding: '12px 0',
    borderBottom: '1px solid #f1f5f9',
  },
  temporarySelectionItemName: {
    color: '#111827',
    fontSize: '14px',
    fontWeight: '700',
    lineHeight: 1.35,
    overflowWrap: 'anywhere',
  },
  temporarySelectionFixedQty: {
    flex: '0 0 auto',
    color: '#111827',
    fontSize: '14px',
    fontWeight: '800',
    fontVariantNumeric: 'tabular-nums',
  },
  modalHint: {
    margin: '0 0 16px',
    color: '#64748b',
    fontSize: '12px',
    lineHeight: 1.45,
  },
  temporarySalesEmptyIcon: {
    width: '40px',
    height: '40px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: '4px',
    borderRadius: '10px',
    background: '#f1f5f9',
    color: '#475569',
  },
  searchToolbar: {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 1fr) auto auto minmax(76px, 84px) minmax(170px, 220px)',
    gap: '12px',
    alignItems: 'flex-end',
  },
  searchToolbarCompact: {
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  },
  movementHistorySearchToolbar: {
    gridTemplateColumns: 'minmax(220px, 1fr) minmax(140px, 180px) minmax(170px, 220px) 44px',
  },
  movementHistorySearchToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 44px',
    gap: '8px',
  },
  movementHistorySearchFieldCompact: {
    gridColumn: '1 / -1',
  },
  queueAreaSearchToolbar: {
    gridTemplateColumns: 'minmax(220px, 1fr) minmax(170px, 220px) auto',
    gap: '12px',
  },
  queueAreaSearchToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gap: '8px',
  },
  queueAreaGroupToggleGrid: {
    boxSizing: 'border-box',
    height: '44px',
    minHeight: '44px',
    borderRadius: '10px',
  },
  queueAreaGroupToggleLocked: {
    gridTemplateColumns: '1fr',
  },
  queueAreaGroupToggleButton: {
    minHeight: '36px',
    borderRadius: '7px',
    fontSize: '12px',
  },
  queueAreaMobileSearchField: {
    gridColumn: '1 / -1',
    minWidth: 0,
  },
  queueAreaToolbarActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '8px',
    minHeight: '44px',
  },
  queueSearchToolbar: {
    gridTemplateColumns: 'minmax(280px, 1fr) minmax(180px, 240px) minmax(200px, 280px) auto',
  },
  queueSearchToolbarWithStore: {
    gridTemplateColumns: 'minmax(280px, 1fr) 44px minmax(180px, 240px) minmax(200px, 280px) auto',
  },
  queueSearchToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) auto',
  },
  queueSearchToolbarCompactWithStore: {
    gridTemplateColumns: 'minmax(0, 1fr) 44px minmax(0, 1fr) minmax(0, 1fr) auto',
  },
  stockSearchToolbar: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(96px, 112px)',
  },
  stockSearchToolbarWithAction: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(96px, 112px) repeat(4, 44px)',
  },
  stockSearchToolbarWithRegistration: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(96px, 112px) 44px',
  },
  stockSearchToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr) minmax(96px, 112px) repeat(4, 44px)',
  },
  mobileStockSearchToolbarCompact: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    alignItems: 'flex-end',
  },
  mobileProductSearchField: {
    flex: '1 1 100%',
    minWidth: 0,
  },
  mobileToolbarQtyField: {
    flex: '1 1 120px',
    minWidth: 0,
  },
  stockFiltersGrid: {
    gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
    gap: '6px',
  },
  stockFiltersGridAll: {
    gridTemplateColumns: 'minmax(120px, 0.72fr) minmax(120px, 0.72fr) minmax(104px, 0.58fr) repeat(3, minmax(0, 1fr))',
    gap: '6px',
  },
  rejectSearchToolbar: {
    gridTemplateColumns: 'minmax(320px, 1fr) 44px',
  },
  rejectSearchToolbarWithActions: {
    gridTemplateColumns: 'minmax(320px, 1fr) 44px 44px',
  },
  rejectSearchToolbarCompact: {
    gridTemplateColumns: 'minmax(0, 1fr) 44px',
  },
  rejectSearchToolbarCompactWithActions: {
    gridTemplateColumns: 'minmax(0, 1fr) 44px 44px',
  },
  queueGroupField: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    minWidth: 0,
  },
  queueGroupToggle: {
    display: 'inline-grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(58px, 1fr))',
    gap: '3px',
    padding: '2px',
    border: '1px solid #dbe4ef',
    borderRadius: '10px',
    background: '#fff',
  },
  queueGroupButton: {
    minHeight: '30px',
    padding: '0 8px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRadius: '8px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '12px',
    fontWeight: '800',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  queueGroupButtonActive: {
    background: '#111827',
    color: '#fff',
  },
  toolbarActionField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    minHeight: '44px',
    minWidth: 0,
    marginRight: '-4px',
  },
  queueToolbarButton: {
    width: '44px',
    height: '44px',
    minHeight: '44px',
    borderRadius: '9px',
  },
  toolbarIconField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    minHeight: '44px',
    minWidth: 0,
    marginLeft: '-4px',
  },
  movementHistoryResetField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    minHeight: '44px',
  },
  rejectToolbarActionField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    minHeight: '35px',
    minWidth: 0,
  },
  rejectToolbarIconField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    minHeight: '35px',
    minWidth: 0,
  },
  toolbarGroupField: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    minHeight: '66px',
    minWidth: 0,
    gap: '6px',
  },
  toolbarGroupFieldLocked: {
    minHeight: '52px',
    justifyContent: 'flex-end',
    gap: '5px',
  },
  toolbarQtyField: {
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'flex-end',
    minHeight: '44px',
    minWidth: 0,
  },
  searchLabelRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    minWidth: 0,
  },
  searchLabelActions: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  inlineUncategorizedControl: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    minWidth: 0,
    color: '#475569',
    fontSize: '11px',
    fontWeight: '800',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },
  textResetButton: {
    minHeight: '28px',
    padding: '0 10px',
    border: '1px solid #d1d5db',
    borderRadius: '8px',
    background: '#fff',
    color: '#334155',
    fontSize: '11px',
    fontWeight: '800',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  registerInlineButton: {
    height: '44px',
    width: 'auto',
    maxWidth: '220px',
    minWidth: 0,
    padding: '0 16px',
    borderRadius: '10px',
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    background: '#111827',
    color: '#fff',
    fontSize: '13px',
    fontWeight: '800',
    cursor: 'pointer',
    whiteSpace: 'normal',
    lineHeight: 1.15,
    textAlign: 'center',
  },
  segmentedControl: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '4px',
    border: '1px solid #dbe4ef',
    borderRadius: '12px',
    background: '#f8fafc',
  },
  segmentedButton: {
    minHeight: '36px',
    padding: '0 12px',
    border: 'none',
    borderRadius: '9px',
    background: 'transparent',
    color: '#475569',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  segmentedButtonActive: {
    background: '#111827',
    color: '#fff',
    boxShadow: '0 8px 18px rgba(15, 23, 42, 0.12)',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    minWidth: 0,
  },
  compactFilterField: {
    gap: '6px',
    minWidth: 0,
  },
  compactFilterControl: {
    height: '36px',
    minHeight: '36px',
    fontSize: '13px',
    paddingLeft: '10px',
    paddingRight: '10px',
  },
  stockCategoryDropdown: {
    position: 'relative',
    minWidth: 0,
  },
  stockCategoryButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
    minWidth: 0,
    height: '36px',
    padding: '0 10px',
    border: '1px solid #d1d5db',
    borderRadius: '10px',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
  },
  stockCategoryButtonText: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  stockCategoryCaret: {
    flex: '0 0 auto',
    color: '#64748b',
    fontSize: '10px',
  },
  stockCategoryMenu: {
    position: 'absolute',
    zIndex: 80,
    top: 'calc(100% + 6px)',
    left: 0,
    right: 0,
    maxHeight: '240px',
    overflowY: 'auto',
    padding: '6px',
    border: '1px solid #dbe4ef',
    borderRadius: '10px',
    background: '#fff',
    boxShadow: '0 18px 40px rgba(15, 23, 42, 0.14)',
  },
  stockCategorySearch: {
    boxSizing: 'border-box',
    width: '100%',
    height: '34px',
    marginBottom: '6px',
    padding: '0 10px',
    border: '1px solid #d1d5db',
    borderRadius: '8px',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
  },
  stockCategoryOption: {
    display: 'block',
    width: '100%',
    minHeight: '34px',
    padding: '8px 10px',
    border: 'none',
    borderRadius: '8px',
    background: 'transparent',
    color: '#334155',
    fontSize: '13px',
    fontFamily: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
  },
  stockCategoryOptionActive: {
    background: '#111827',
    color: '#fff',
  },
  stockCategoryEmpty: {
    padding: '8px 10px',
    color: '#64748b',
    fontSize: '13px',
  },
  uncategorizedFilterControl: {
    width: '100%',
    minWidth: 0,
    height: '44px',
    boxSizing: 'border-box',
    padding: '0 12px',
    border: '1px solid #d1d5db',
    borderRadius: '10px',
    background: '#fff',
    color: '#334155',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '13px',
    fontWeight: '700',
    cursor: 'pointer',
  },
  uncategorizedFilterControlActive: {
    border: '1px solid #111827',
    background: '#f8fafc',
    color: '#111827',
  },
  typeaheadWrap: {
    position: 'relative',
    width: '100%',
    minWidth: 0,
  },
  typeaheadMenu: {
    position: 'absolute',
    zIndex: 70,
    top: 'calc(100% + 6px)',
    left: 0,
    right: 0,
    maxHeight: '260px',
    overflowY: 'auto',
    border: '1px solid #dbe4ef',
    borderRadius: '14px',
    background: '#fff',
    boxShadow: '0 18px 42px rgba(15, 23, 42, 0.14)',
    padding: '6px',
  },
  typeaheadMenuWide: {
    position: 'absolute',
    zIndex: 70,
    top: 'calc(100% + 6px)',
    left: 0,
    right: 0,
    maxHeight: '320px',
    overflowY: 'auto',
    border: '1px solid #dbe4ef',
    borderRadius: '14px',
    background: '#fff',
    boxShadow: '0 18px 42px rgba(15, 23, 42, 0.14)',
    padding: '8px',
  },
  typeaheadOption: {
    width: '100%',
    minHeight: '40px',
    padding: '9px 12px',
    border: 'none',
    borderRadius: '10px',
    background: '#fff',
    color: '#0f172a',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: '700',
    lineHeight: 1.3,
    textAlign: 'left',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
  },
  typeaheadEmpty: {
    padding: '12px',
    color: '#64748b',
    fontSize: '13px',
    fontWeight: '700',
  },
  resetField: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    minHeight: '66px',
  },
  filteredQtyField: {
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    minHeight: '66px',
    minWidth: 0,
  },
  filteredQtyCard: {
    minHeight: '44px',
    minWidth: '96px',
    width: '100%',
    maxWidth: '112px',
    padding: '7px 10px',
    borderRadius: '10px',
    border: '1px solid #dbe4ef',
    background: '#fff',
    color: '#0f172a',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: '2px',
  },
  filteredQtyLabel: {
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '800',
    lineHeight: 1,
    textTransform: 'uppercase',
    letterSpacing: 0,
  },
  filteredQtyValue: {
    color: '#0f172a',
    fontSize: '18px',
    lineHeight: 1,
    fontWeight: '900',
    fontVariantNumeric: 'tabular-nums',
  },
  sizeFilterField: {
    minWidth: 0,
    gap: '6px',
  },
  storageGroupToggleGrid: {
    display: 'inline-grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: '3px',
    width: '100%',
    minWidth: 0,
    padding: '3px',
    border: '1px solid #dbe4ef',
    borderRadius: '10px',
    background: '#fff',
  },
  storageGroupToggleGridLocked: {
    display: 'inline-flex',
    alignItems: 'center',
    width: 'max-content',
    minWidth: '66px',
    minHeight: '36px',
    padding: '4px',
  },
  groupFilterLabel: {
    color: '#111827',
    fontSize: '14px',
    fontWeight: '600',
    lineHeight: 1,
  },
  storageGroupToggleButton: {
    minHeight: '20px',
    padding: '0 6px',
    border: 'none',
    borderRadius: '7px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '850',
    lineHeight: 1,
    cursor: 'pointer',
  },
  storageGroupToggleButtonLocked: {
    minHeight: '28px',
    padding: '0 12px',
    fontSize: '12px',
    cursor: 'default',
  },
  storageGroupToggleButtonActive: {
    background: '#111827',
    color: '#fff',
  },
  typeField: {
    gap: '6px',
  },
  checkboxFilter: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    minHeight: '40px',
    padding: '0 12px',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    background: '#fff',
    fontSize: '14px',
    fontWeight: '600',
    color: '#111827',
  },
  filterFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
    paddingTop: 0,
    marginBottom: '-4px',
  },
  typeToggleGroup: {
    display: 'inline-flex',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: '3px',
    minHeight: '28px',
    width: '100%',
    padding: '3px',
    border: '1px solid #dbe4ef',
    borderRadius: '10px',
    background: '#fff',
  },
  typeToggleButton: {
    minHeight: '20px',
    minWidth: 0,
    flex: '1 1 0',
    padding: '0 6px',
    border: 'none',
    borderRadius: '7px',
    background: 'transparent',
    color: '#64748b',
    fontSize: '10px',
    fontWeight: '800',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  typeToggleButtonActive: {
    background: '#111827',
    color: '#fff',
  },
  iconResetButton: {
    width: '44px',
    height: '44px',
    borderRadius: '10px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  iconResetButtonDisabled: {
    width: '44px',
    height: '44px',
    borderRadius: '10px',
    border: '1px solid #dbe4ef',
    background: '#f8fafc',
    color: '#94a3b8',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'not-allowed',
    opacity: 0.75,
  },
  iconAddButton: {
    width: '44px',
    height: '44px',
    borderRadius: '10px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#111827',
    borderRightColor: '#111827',
    borderBottomColor: '#111827',
    borderLeftColor: '#111827',
    background: '#111827',
    color: '#fff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  iconChecklistButton: {
    width: '44px',
    height: '44px',
    borderRadius: '10px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#c7d2fe',
    borderRightColor: '#c7d2fe',
    borderBottomColor: '#c7d2fe',
    borderLeftColor: '#c7d2fe',
    background: '#eef2ff',
    color: '#3730a3',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  temporaryReturToolbarButton: {
    borderTopColor: '#0f766e',
    borderRightColor: '#0f766e',
    borderBottomColor: '#0f766e',
    borderLeftColor: '#0f766e',
    background: '#0f766e',
    color: '#fff',
  },
  iconToolbarButtonDisabled: {
    borderTopColor: '#dbe4ef',
    borderRightColor: '#dbe4ef',
    borderBottomColor: '#dbe4ef',
    borderLeftColor: '#dbe4ef',
    background: '#f8fafc',
    color: '#94a3b8',
    cursor: 'not-allowed',
    opacity: 0.75,
  },
  resetIcon: {
    width: '18px',
    height: '18px',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  label: {
    fontSize: '14px',
    fontWeight: '600',
  },
  movementLabelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  select: {
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    height: '44px',
    borderRadius: '10px',
    border: '1px solid #d1d5db',
    padding: '0 12px',
    fontSize: '14px',
    background: '#fff',
  },
  input: {
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    height: '44px',
    borderRadius: '10px',
    border: '1px solid #d1d5db',
    paddingTop: 0,
    paddingRight: '12px',
    paddingBottom: 0,
    paddingLeft: '12px',
    fontSize: '14px',
    background: '#fff',
  },
  textarea: {
    minHeight: '90px',
    borderRadius: '10px',
    border: '1px solid #d1d5db',
    padding: '12px',
    fontSize: '14px',
    resize: 'vertical',
    fontFamily: 'inherit',
  },
  controlDisabled: {
    color: '#94a3b8',
    background: '#f8fafc',
    cursor: 'not-allowed',
  },
  controlReadOnly: {
    color: '#334155',
    background: '#f8fafc',
    cursor: 'default',
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  summary: {
    margin: 0,
    color: '#374151',
    fontSize: '14px',
    fontWeight: '600',
  },
  rejectSummary: {
    fontSize: '10px',
    lineHeight: 1.4,
  },
  rejectFooterSummary: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
    minWidth: 0,
  },
  rejectQtySummary: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: '22px',
    padding: '0 8px',
    borderRadius: '999px',
    background: '#eef2ff',
    color: '#3730a3',
    fontSize: '11px',
    fontWeight: '800',
    whiteSpace: 'nowrap',
  },
  rejectFooterToolbar: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    alignItems: 'center',
    gap: '12px',
    marginBottom: '-4px',
    width: '100%',
  },
  paginationControls: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  paginationButton: {
    minHeight: '36px',
    padding: '0 12px',
    borderRadius: '9px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '800',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  paginationButtonDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed',
  },
  pageIndicator: {
    color: '#64748b',
    fontSize: '13px',
    fontWeight: '700',
    whiteSpace: 'nowrap',
  },
  historyToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: '12px',
    flexWrap: 'wrap',
    marginBottom: '-4px',
  },
  queueFooterToolbar: {
    justifyContent: 'space-between',
  },
  historyRankingGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
    gap: '10px',
  },
  rankingCard: {
    background: '#fff7ed',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: '#fed7aa',
    borderRightColor: '#fed7aa',
    borderBottomColor: '#fed7aa',
    borderLeftColor: '#fed7aa',
    borderRadius: '12px',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    boxShadow: '0 12px 26px rgba(15, 23, 42, 0.04)',
  },
  itemRankingCard: {
    background: '#fff7ed',
    borderTopColor: '#fed7aa',
    borderRightColor: '#fed7aa',
    borderBottomColor: '#fed7aa',
    borderLeftColor: '#fed7aa',
  },
  pickerRankingCard: {
    background: '#eff6ff',
    borderTopColor: '#bfdbfe',
    borderRightColor: '#bfdbfe',
    borderBottomColor: '#bfdbfe',
    borderLeftColor: '#bfdbfe',
  },
  rankingHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
  },
  rankingBadgeText: {
    borderRadius: '999px',
    padding: '3px 7px',
    background: 'rgba(255, 255, 255, 0.75)',
    color: '#334155',
    fontSize: '11px',
    fontWeight: '800',
  },
  rankingList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  rankingRow: {
    width: '100%',
    display: 'grid',
    gridTemplateColumns: '26px minmax(0, 1fr)',
    alignItems: 'center',
    gap: '8px',
    padding: '6px',
    borderTopWidth: '1px',
    borderRightWidth: '1px',
    borderBottomWidth: '1px',
    borderLeftWidth: '1px',
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'rgba(148, 163, 184, 0.25)',
    borderRightColor: 'rgba(148, 163, 184, 0.25)',
    borderBottomColor: 'rgba(148, 163, 184, 0.25)',
    borderLeftColor: 'rgba(148, 163, 184, 0.25)',
    borderRadius: '10px',
    background: 'rgba(255, 255, 255, 0.82)',
    color: '#0f172a',
    textAlign: 'left',
    cursor: 'pointer',
  },
  rankingRowActive: {
    borderTopColor: '#111827',
    borderRightColor: '#111827',
    borderBottomColor: '#111827',
    borderLeftColor: '#111827',
    background: '#eef2ff',
    boxShadow: 'inset 0 0 0 1px #111827',
  },
  rankNumber: {
    width: '26px',
    height: '26px',
    borderRadius: '999px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#111827',
    color: '#fff',
    fontSize: '12px',
    fontWeight: '900',
    fontVariantNumeric: 'tabular-nums',
  },
  rankingCopy: {
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  rankingName: {
    color: '#0f172a',
    fontSize: '12px',
    lineHeight: 1.35,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  rankingMeta: {
    color: '#64748b',
    fontSize: '11px',
    fontWeight: '700',
  },
  rankingEmpty: {
    margin: 0,
    color: '#64748b',
    fontSize: '13px',
    fontWeight: '600',
  },
  clearButton: {
    height: '40px',
    padding: '0 14px',
    borderRadius: '10px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    fontSize: '14px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  loading: {
    color: '#6b7280',
  },
  error: {
    margin: 0,
    color: '#dc2626',
  },
  success: {
    margin: 0,
    color: '#16a34a',
  },
  emptyState: {
    border: '1px dashed #d1d5db',
    borderRadius: '12px',
    padding: '24px',
    color: '#6b7280',
  },
  tableWrap: {
    overflowX: 'auto',
    overflowY: 'auto',
    maxHeight: '560px',
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    background: '#fff',
  },
  brandLookupTableWrap: {
    overflowX: 'auto',
    overflowY: 'auto',
    maxHeight: 'min(420px, 44vh)',
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    background: '#fff',
  },
  lookupModalCard: {
    maxWidth: '760px',
    maxHeight: 'calc(100vh - 48px)',
    overflowY: 'auto',
  },
  lookupModeToggle: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '8px',
    padding: '4px',
    borderRadius: '12px',
    border: '1px solid #dbe4ef',
    background: '#f8fafc',
  },
  lookupModeButton: {
    height: '36px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    background: 'transparent',
    color: '#64748b',
    fontSize: '13px',
    fontWeight: '800',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  lookupModeButtonActive: {
    borderColor: '#111827',
    background: '#111827',
    color: '#fff',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
  },
  stockQuantityTable: {
    width: 'max-content',
    minWidth: '100%',
  },
  stockQuantityItemHeader: {
    minWidth: '320px',
    background: '#e6edf0',
    color: '#243746',
  },
  stockQuantityItemCell: {
    minWidth: '320px',
    maxWidth: '440px',
    verticalAlign: 'middle',
    overflowWrap: 'anywhere',
  },
  stockQuantitySizeCell: {
    minWidth: '68px',
    textAlign: 'center',
    verticalAlign: 'middle',
    fontVariantNumeric: 'tabular-nums',
  },
  stockQuantityTotalCell: {
    minWidth: '88px',
    textAlign: 'center',
    verticalAlign: 'middle',
    background: '#111827',
    color: '#fff',
    fontWeight: 800,
    fontVariantNumeric: 'tabular-nums',
  },
  stockQuantityFooterCell: {
    position: 'static',
    background: '#e2e8f0',
    color: '#111827',
    fontWeight: 800,
  },
  stockQuantityFooterPosition: {
    position: 'static',
  },
  stockQuantitySortButton: {
    padding: 0,
    border: 0,
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    fontWeight: 800,
    cursor: 'pointer',
  },
  th: {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    textAlign: 'left',
    padding: '12px 14px',
    background: '#f9fafb',
    borderBottom: '1px solid #e5e7eb',
    fontSize: '13px',
  },
  actionTh: {
    textAlign: 'center',
    width: '148px',
  },
  td: {
    padding: '12px 14px',
    borderBottom: '1px solid #f3f4f6',
    fontSize: '14px',
    verticalAlign: 'top',
  },
  centerCell: {
    textAlign: 'center',
    verticalAlign: 'middle',
  },
  actionTd: {
    textAlign: 'center',
    width: '148px',
  },
  selectTh: {
    width: '42px',
    textAlign: 'center',
  },
  selectTd: {
    width: '42px',
    textAlign: 'center',
  },
  rowCheckbox: {
    width: '16px',
    height: '16px',
    accentColor: '#111827',
    cursor: 'pointer',
  },
  cellStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  cellMeta: {
    color: '#64748b',
    fontSize: '12px',
    lineHeight: 1.4,
  },
  actionGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'nowrap',
    minWidth: '128px',
  },
  temporarySalesActionGroup: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '8px',
    minWidth: 0,
    paddingRight: '8px',
  },
  temporaryMoveOutButton: {
    borderColor: '#bbf7d0',
    background: '#f0fdf4',
    color: '#15803d',
    fontSize: '20px',
    fontWeight: '900',
    lineHeight: 1,
  },
  tableIconButton: {
    width: '34px',
    height: '34px',
    borderRadius: '9px',
    border: '1px solid #dbe4ef',
    background: '#fff',
    color: '#0f172a',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
  },
  tableIconButtonDark: {
    border: '1px solid #111827',
    background: '#111827',
    color: '#fff',
  },
  tableIconButtonDisabled: {
    border: '1px solid #e5e7eb',
    background: '#f8fafc',
    color: '#94a3b8',
    cursor: 'not-allowed',
    opacity: 0.75,
  },
  tableIconButtonDanger: {
    border: '1px solid #fecaca',
    background: '#fff1f2',
    color: '#b91c1c',
  },
  rejectStatusDraft: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '72px',
    height: '26px',
    padding: '0 10px',
    borderRadius: '999px',
    background: '#fff7ed',
    color: '#9a3412',
    fontSize: '12px',
    fontWeight: '800',
    lineHeight: 1,
  },
  rejectStatusPosted: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '72px',
    height: '26px',
    padding: '0 10px',
    borderRadius: '999px',
    background: '#ecfdf5',
    color: '#047857',
    fontSize: '12px',
    fontWeight: '800',
    lineHeight: 1,
  },
  rejectStatusMixed: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '72px',
    height: '26px',
    padding: '0 10px',
    borderRadius: '999px',
    background: '#f1f5f9',
    color: '#475569',
    fontSize: '12px',
    fontWeight: '800',
    lineHeight: 1,
  },
  rejectKoliGroupRow: {
    background: '#f8fafc',
  },
  rejectKoliExpandButton: {
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    borderTopStyle: 'solid',
    borderRightStyle: 'solid',
    borderBottomStyle: 'solid',
    borderLeftStyle: 'solid',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    background: 'transparent',
    color: '#111827',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: 0,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  rejectKoliChevron: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    borderRadius: '999px',
    background: '#e2e8f0',
    color: '#334155',
    fontSize: '12px',
    fontWeight: '900',
    lineHeight: 1,
  },
  rejectKoliNumberText: {
    fontSize: '15px',
    fontWeight: '900',
    whiteSpace: 'nowrap',
  },
  rejectKoliDetailCell: {
    padding: '0 12px 14px',
    background: '#f8fafc',
  },
  rejectDetailTable: {
    width: '100%',
    borderCollapse: 'separate',
    borderSpacing: 0,
    border: '1px solid #e5e7eb',
    borderRadius: '12px',
    overflow: 'hidden',
    background: '#fff',
  },
  rejectDetailTh: {
    padding: '10px 12px',
    background: '#f1f5f9',
    color: '#334155',
    fontSize: '11px',
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 0,
    textAlign: 'left',
    borderBottom: '1px solid #e5e7eb',
    whiteSpace: 'nowrap',
  },
  rejectDetailProductTh: {
    width: '42%',
  },
  rejectDetailTd: {
    padding: '10px 12px',
    borderBottom: '1px solid #eef2f7',
    color: '#111827',
    fontSize: '13px',
    verticalAlign: 'top',
  },
  rejectDetailProductTd: {
    minWidth: '280px',
  },
  tableActionIcon: {
    width: '17px',
    height: '17px',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  editButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '36px',
    padding: '0 14px',
    border: 'none',
    borderRadius: '8px',
    background: '#2563eb',
    color: '#fff',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  takeButton: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '36px',
    padding: '0 14px',
    border: 'none',
    borderRadius: '8px',
    background: '#111827',
    color: '#fff',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(17, 24, 39, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    zIndex: 50,
  },
  modalCard: {
    width: '100%',
    maxWidth: '520px',
    background: '#fff',
    borderRadius: '16px',
    padding: '24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    boxShadow: '0 20px 50px rgba(0,0,0,0.15)',
  },
  modalCardWide: {
    width: '100%',
    maxWidth: '1080px',
    maxHeight: 'calc(100vh - 48px)',
    overflowY: 'auto',
    background: '#fff',
    borderRadius: '16px',
    padding: '24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    boxShadow: '0 20px 50px rgba(0,0,0,0.15)',
  },
  shelvingUploadModalCard: {
    maxWidth: '1180px',
    padding: '20px',
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  modalTitleGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  modalEyebrow: {
    margin: 0,
    color: '#64748b',
    fontSize: '12px',
    fontWeight: '800',
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    lineHeight: 1.1,
  },
  modalTitle: {
    margin: 0,
    fontSize: '22px',
    fontWeight: '800',
    lineHeight: 1.15,
  },
  modalHeaderActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '10px',
    flexWrap: 'wrap',
  },
  modalIconCloseButton: {
    width: '36px',
    height: '36px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid #fecaca',
    borderRadius: '9px',
    background: '#fff1f2',
    color: '#be123c',
    fontSize: '22px',
    fontWeight: '800',
    lineHeight: 1,
    cursor: 'pointer',
  },
  modalIconSaveButton: {
    width: '36px',
    height: '36px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid #111827',
    borderRadius: '9px',
    background: '#111827',
    color: '#fff',
    cursor: 'pointer',
    padding: 0,
  },
  modalCloseButton: {
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    borderRadius: '8px',
    padding: '8px 12px',
    cursor: 'pointer',
    fontWeight: '600',
  },
  modalDeleteButton: {
    height: '36px',
    padding: '0 14px',
    borderRadius: '8px',
    border: '1px solid #b91c1c',
    background: '#b91c1c',
    color: '#fff',
    fontSize: '13px',
    fontWeight: '800',
    cursor: 'pointer',
  },
  modalCancelButton: {
    height: '36px',
    padding: '0 14px',
    borderRadius: '8px',
    border: '1px solid #fecaca',
    background: '#fef2f2',
    color: '#b91c1c',
    fontSize: '13px',
    fontWeight: '800',
    cursor: 'pointer',
  },
  modalText: {
    margin: 0,
    color: '#374151',
    lineHeight: 1.5,
  },
  modalForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  selectedLocationBox: {
    border: '1px solid #dbeafe',
    background: '#eff6ff',
    borderRadius: '12px',
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  selectedLocationLabel: {
    color: '#1d4ed8',
    fontSize: '12px',
    fontWeight: '800',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
  },
  selectedLocationValue: {
    color: '#111827',
    fontSize: '15px',
  },
  queueConfirmBox: {
    border: '1px solid #dbeafe',
    background: '#eff6ff',
    borderRadius: '14px',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  queueConfirmList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    maxHeight: '220px',
    overflowY: 'auto',
  },
  queueConfirmGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    paddingBottom: '8px',
    borderBottom: '1px solid #dbeafe',
  },
  queueConfirmRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(100px, 0.7fr) minmax(0, 1fr) auto',
    alignItems: 'center',
    gap: '10px',
    border: '1px solid rgba(147, 197, 253, 0.7)',
    background: '#fff',
    borderRadius: '12px',
    padding: '10px',
  },
  queueSkuText: {
    color: '#1d4ed8',
    fontSize: '12px',
    fontWeight: '900',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  queueItemText: {
    minWidth: 0,
    color: '#0f172a',
    fontSize: '13px',
    lineHeight: 1.35,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  queueMetaText: {
    color: '#475569',
    fontSize: '12px',
    fontWeight: '800',
    whiteSpace: 'nowrap',
  },
  takeModalSummaryGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.3fr) minmax(110px, 0.7fr)',
    gap: '10px',
  },
  moveSummaryGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.2fr) minmax(180px, 0.8fr)',
    gap: '10px',
  },
  takeModalItemCard: {
    gridRow: 'span 2',
    minWidth: 0,
    border: '1px solid #dbeafe',
    background: '#eff6ff',
    borderRadius: '14px',
    padding: '14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  takeModalInfoCard: {
    minWidth: 0,
    border: '1px solid #e2e8f0',
    background: '#f8fafc',
    borderRadius: '14px',
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  takeModalItemName: {
    color: '#0f172a',
    fontSize: '15px',
    lineHeight: 1.35,
  },
  takeModalSizeBlock: {
    alignSelf: 'flex-start',
    minWidth: '88px',
    border: '1px solid #bfdbfe',
    background: '#fff',
    borderRadius: '12px',
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  takeModalSizeLabel: {
    color: '#64748b',
    fontSize: '11px',
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
  },
  takeModalSizeValue: {
    color: '#0f172a',
    fontSize: '22px',
    lineHeight: 1,
    fontWeight: '900',
  },
  moveMetaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  moveMetaPill: {
    minHeight: '28px',
    padding: '0 10px',
    borderRadius: '999px',
    border: '1px solid #bfdbfe',
    background: '#fff',
    color: '#0f172a',
    display: 'inline-flex',
    alignItems: 'center',
    fontSize: '12px',
    fontWeight: '850',
  },
  moveQtyField: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginTop: '8px',
  },
  moveQtyLabel: {
    color: '#475569',
    fontSize: '12px',
    fontWeight: '800',
  },
  moveQtyInput: {
    width: '96px',
    height: '34px',
    padding: '0 10px',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    background: '#fff',
    color: '#0f172a',
    fontSize: '13px',
    fontWeight: '800',
    textAlign: 'center',
  },
  takeModalQty: {
    color: '#0f172a',
    fontSize: '28px',
    lineHeight: 1,
    fontVariantNumeric: 'tabular-nums',
  },
  takeModalLocation: {
    color: '#0f172a',
    fontSize: '13px',
    lineHeight: 1.35,
  },
  takeControlPanel: {
    border: '1px solid #e2e8f0',
    background: '#fff',
    borderRadius: '14px',
    padding: '12px',
    display: 'flex',
    alignItems: 'flex-end',
    gap: '10px',
    flexWrap: 'wrap',
  },
  takeQtyField: {
    flex: '1 1 190px',
    minWidth: '160px',
  },
  takeAllToggle: {
    minHeight: '44px',
    padding: '0 12px',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    background: '#f8fafc',
    color: '#0f172a',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '13px',
    fontWeight: '800',
    whiteSpace: 'nowrap',
  },
  modalInlineError: {
    width: '100%',
    margin: 0,
    padding: '10px 12px',
    borderRadius: '10px',
    border: '1px solid #fecaca',
    background: '#fef2f2',
    color: '#b91c1c',
    fontSize: '13px',
    fontWeight: '700',
    lineHeight: 1.45,
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '14px',
    fontWeight: '600',
    color: '#111827',
  },
  modalActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '12px',
  },
  secondaryButton: {
    height: '36px',
    padding: '0 14px',
    borderRadius: '8px',
    border: '1px solid #d1d5db',
    background: '#fff',
    color: '#111827',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
  },
}
