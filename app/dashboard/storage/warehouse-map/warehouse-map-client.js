'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'

import { createClient } from '@/utils/supabase/browser'
import embeddedMapLayouts from './embedded-layout.json'
import { buildMovementScope, combineWarehouseMovements, getJakartaDateOffset, getJakartaDateRange, getMovementTotals } from './warehouse-map-movements.mjs'
import styles from './warehouse-map.module.css'

const supabase = createClient()
const BATCH_SIZE = 1000
const STORAGE_DATA_CACHE_TTL_MS = 15 * 1000
const WAREHOUSE_MAP_STATIC_CACHE_TTL_MS = 5 * 60 * 1000
const WAREHOUSE_STORAGE_SELECT_COLUMNS = 'id, rack_location_id, sku_id, item_name, size, qty, notes, created_at, updated_at'
const ARKLINE_REGISTRY_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL']
const warehouseStorageCache = { rows: null, expiresAt: 0 }
const staticWarehouseMapCache = new Map()

const RACK_SLOTS = [
  { key: 'A', suffix: 'A', level: 'Level 3' },
  { key: 'B', suffix: 'B', level: 'Level 3' },
  { key: 'C', suffix: 'C', level: 'Level 2' },
  { key: 'D', suffix: 'D', level: 'Level 2' },
  { key: 'E', suffix: 'E', level: 'Level 1' },
  { key: 'F', suffix: 'F', level: 'Level 1' },
]
const ARKLINE_WIDE_RACK_SLOTS = [
  { key: 'A', suffix: 'A', level: 'Level 3' },
  { key: 'B', suffix: 'B', level: 'Level 3' },
  { key: 'C', suffix: 'C', level: 'Level 3' },
  { key: 'D', suffix: 'D', level: 'Level 2' },
  { key: 'E', suffix: 'E', level: 'Level 2' },
  { key: 'F', suffix: 'F', level: 'Level 2' },
  { key: 'G', suffix: 'G', level: 'Level 1' },
  { key: 'H', suffix: 'H', level: 'Level 1' },
  { key: 'I', suffix: 'I', level: 'Level 1' },
]
const RACK_SLOT_SUFFIXES = new Set([...RACK_SLOTS, ...ARKLINE_WIDE_RACK_SLOTS].map((slot) => slot.suffix))
const SUBLOCATION_ALL_KEY = 'ALL'
const UNASSIGNED_SUBLOCATION_KEY = 'UNASSIGNED'
const DEFAULT_SUBLOCATION_COUNT = 12
const SUBLOCATION_KEYS = buildSubLocationKeys(DEFAULT_SUBLOCATION_COUNT)

const WAREHOUSES = {
  LV87: {
    key: 'LV87',
    title: 'Warehouse LV87',
    mapRatio: '420 / 680',
    zones: [
      { code: '6', x: 1.5, y: 17, w: 8, h: 12, variant: 'standard' },
      { code: '5', x: 1.5, y: 29, w: 8, h: 12, variant: 'standard' },
      { code: '4', x: 1.5, y: 41, w: 8, h: 12, variant: 'standard' },
      { code: '3', x: 1.5, y: 53, w: 8, h: 12, variant: 'standard' },
      { code: '2', x: 1.5, y: 65, w: 8, h: 12, variant: 'standard' },
      { code: '1', x: 1.5, y: 77, w: 8, h: 12, variant: 'standard' },
      { code: '37', x: 31.7, y: 65, w: 8, h: 12, variant: 'standard' },
      { code: '38', x: 31.7, y: 77, w: 8, h: 12, variant: 'standard' },
    ],
    walls: [
      { x: 0, y: 0, w: 1.3, h: 8 },
      { x: 0, y: 15, w: 1.3, h: 81 },
      { x: 40, y: 70, w: 2, h: 26 },
      { x: 40, y: 70, w: 55, h: 1.3 },
      { x: 40, y: 95, w: 55, h: 1.3 },
      { x: 95, y: 70, w: 1.4, h: 25 },
    ],
    areas: [
      { label: 'Office Area', x: 54, y: 77.5, w: 24, h: 10, tone: 'room' },
    ],
    arrows: [
      { label: 'To Warehouse LV85', targetWarehouseKey: 'LV85', x: 1.8, y: 9, w: 27, h: 3.5, direction: 'left' },
    ],
  },
  LV85: {
    key: 'LV85',
    title: 'Warehouse LV85',
    mapRatio: '420 / 680',
    zones: [
      { code: '21', x: 11, y: 6, w: 8, h: 13, variant: 'standard' },
      { code: '20', x: 11, y: 19, w: 8, h: 13, variant: 'standard' },
      { code: '19', x: 11, y: 32, w: 8, h: 13, variant: 'standard' },
      { code: '18', x: 11, y: 45, w: 8, h: 13, variant: 'standard' },
      { code: '17', x: 11, y: 58, w: 8, h: 13, variant: 'standard' },
      { code: '12', x: 39, y: 6, w: 8, h: 13, variant: 'standard' },
      { code: '13', x: 39, y: 19, w: 8, h: 13, variant: 'standard' },
      { code: '14', x: 39, y: 32, w: 8, h: 13, variant: 'standard' },
      { code: '15', x: 39, y: 45, w: 8, h: 13, variant: 'standard' },
      { code: '16', x: 39, y: 58, w: 8, h: 13, variant: 'standard' },
      { code: '7', x: 47, y: 6, w: 8, h: 13, variant: 'standard' },
      { code: '8', x: 47, y: 19, w: 8, h: 13, variant: 'standard' },
      { code: '9', x: 47, y: 32, w: 8, h: 13, variant: 'standard' },
      { code: '10', x: 47, y: 45, w: 8, h: 13, variant: 'standard' },
      { code: '11', x: 47, y: 58, w: 8, h: 13, variant: 'standard' },
    ],
    walls: [
      { x: 8, y: 5, w: 1.5, h: 66 },
      { x: 8, y: 71, w: 50, h: 1.3 },
      { x: 8, y: 71, w: 1.5, h: 25 },
      { x: 58, y: 71, w: 1.5, h: 25 },
      { x: 8, y: 95, w: 50, h: 1.3 },
      { x: 96, y: 6, w: 1.5, h: 89 },
      { x: 8, y: 0, w: 82, h: 1.2 },
    ],
    areas: [
      { label: 'Inbound Area', x: 21, y: 78, w: 24, h: 10, tone: 'room' },
      { label: 'QC Area', x: 78, y: 6, w: 12, h: 65, tone: 'room' },
    ],
    arrows: [
      { label: 'To Warehouse LV83', targetWarehouseKey: 'LV83', x: 4, y: 1.4, w: 24, h: 3.5, direction: 'left' },
      { label: 'To Warehouse LV87', targetWarehouseKey: 'LV87', x: 77, y: 1.4, w: 20, h: 3.5, direction: 'right' },
    ],
  },
  LV83: {
    key: 'LV83',
    title: 'Warehouse LV83',
    mapRatio: '420 / 680',
    zones: [
      { code: '8', x: 30.8, y: 71, w: 8, h: 18, variant: 'arkline' },
      { code: '7', x: 1.5, y: 5, w: 8, h: 12, variant: 'arkline' },
      { code: '6', x: 1.5, y: 17, w: 8, h: 12, variant: 'arkline' },
      { code: '5', x: 1.5, y: 29, w: 8, h: 12, variant: 'arkline' },
      { code: '4', x: 1.5, y: 41, w: 8, h: 12, variant: 'arkline' },
      { code: '3', x: 1.5, y: 53, w: 8, h: 12, variant: 'arkline' },
      { code: '2', x: 1.5, y: 65, w: 8, h: 12, variant: 'arkline' },
      { code: '1', x: 1.5, y: 77, w: 8, h: 12, variant: 'arkline' },
      { code: '36', x: 47, y: 5, w: 8, h: 12, variant: 'standard' },
      { code: '35', x: 47, y: 17, w: 8, h: 12, variant: 'standard' },
      { code: '34', x: 47, y: 29, w: 8, h: 12, variant: 'standard' },
      { code: '33', x: 47, y: 41, w: 8, h: 12, variant: 'standard' },
      { code: '32', x: 47, y: 53, w: 8, h: 12, variant: 'standard' },
      { code: '31', x: 55, y: 5, w: 8, h: 12, variant: 'standard' },
      { code: '30', x: 55, y: 17, w: 8, h: 12, variant: 'standard' },
      { code: '29', x: 55, y: 29, w: 8, h: 12, variant: 'standard' },
      { code: '28', x: 55, y: 41, w: 8, h: 12, variant: 'standard' },
      { code: '27', x: 55, y: 53, w: 8, h: 12, variant: 'standard' },
      { code: '26', x: 83.5, y: 5, w: 8, h: 12, variant: 'standard' },
      { code: '25', x: 83.5, y: 17, w: 8, h: 12, variant: 'standard' },
      { code: '24', x: 83.5, y: 29, w: 8, h: 12, variant: 'standard' },
      { code: '23', x: 83.5, y: 41, w: 8, h: 12, variant: 'standard' },
      { code: '22', x: 83.5, y: 53, w: 8, h: 12, variant: 'standard' },
    ],
    walls: [
      { x: 0, y: 0, w: 1.3, h: 96 },
      { x: 91.8, y: 5, w: 1.5, h: 61 },
      { x: 39, y: 66, w: 53, h: 1.3 },
      { x: 39, y: 66, w: 1.5, h: 30 },
      { x: 92, y: 66, w: 1.5, h: 30 },
      { x: 39, y: 95, w: 53, h: 1.3 },
    ],
    areas: [
      { label: 'Arkline Picker Area', x: 54, y: 77.5, w: 24, h: 10, tone: 'room' },
    ],
    arrows: [
      { label: 'To Warehouse LV85', targetWarehouseKey: 'LV85', x: 68, y: 1.4, w: 25, h: 3.5, direction: 'right' },
    ],
  },
}

const WAREHOUSE_ORDER = ['LV83', 'LV85', 'LV87']
const LV83_ARKLINE_ZONE_CODES = new Set(['1', '2', '3', '4', '5', '6', '7', '8'])
const MAP_BUILDER_STORAGE_KEY = 'warehouse-map-builder-layout-v2'
const MAP_BUILDER_WAREHOUSE_KEY = 'warehouse-map-selected-warehouse-v1'
const WAREHOUSE_MAP_LAYOUT_TABLE = 'warehouse_map_layouts'
const EMBEDDED_MAP_LAYOUTS = embeddedMapLayouts
const SNAP_STEP = 1
const MIN_ELEMENT_SIZE = 2
const EDITOR_TOOLS = [
  { type: 'pallet', label: 'Pallet Rack' },
  { type: 'shelving', label: 'Shelving' },
  { type: 'box', label: 'Decorative Box' },
  { type: 'line', label: 'Line' },
  { type: 'arrow', label: 'Arrow' },
  { type: 'text', label: 'Text Box' },
]
const TOOL_DEFAULTS = {
  pallet: { w: 8, h: 12 },
  shelving: { w: 3.2, h: 5 },
  box: { w: 18, h: 8 },
  line: { w: 24, h: 1.2 },
  arrow: { w: 22, h: 4 },
  text: { w: 18, h: 5 },
}

function createElementId(type) {
  return `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function snapValue(value) {
  return Math.round(value / SNAP_STEP) * SNAP_STEP
}

function normalizeSavedElement(element) {
  return {
    ...element,
    x: Number(element.x || 0),
    y: Number(element.y || 0),
    w: Number(element.w || 8),
    h: Number(element.h || 8),
    rotation: Number(element.rotation || 0),
  }
}

function normalizeMapElementForWarehouse(element, warehouseKey) {
  const normalized = normalizeSavedElement(element)

  if (normalized.type === 'pallet' && isArklineZone(normalized, warehouseKey)) {
    return {
      ...normalized,
      variant: 'arkline',
    }
  }

  return normalized
}

function getStorageType(value) {
  return String(value || '').trim().toUpperCase()
}

function normalizeGroupCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '')
}

function isArklineLocation(location) {
  return normalizeGroupCode(location?.group_code) === 'ARKLINE'
}

function getArklineRackNumber(value) {
  const compact = String(value || '').trim().toUpperCase().replace(/\s+/g, '')
  const match = compact.match(/^ARK[._-]?0*(\d+)(?:[._/-]?[A-Z])?$/) || compact.match(/^0*(\d+)(?:[._/-]?[A-Z])?$/)

  return match ? String(Number(match[1])) : ''
}

function isArklineReserveCode(value) {
  return /^ARK[._-]?L\d+$/i.test(String(value || '').trim())
}

function getArklineLocationBaseNumber(location) {
  return (
    getArklineRackNumber(getLocationBaseCode(location?.location_code)) ||
    getArklineRackNumber(location?.location_code) ||
    getArklineRackNumber(getLocationBaseCode(location?.location_name)) ||
    getArklineRackNumber(location?.location_name)
  )
}

function isArklineZone(zone, warehouseKey) {
  return (
    normalizeWarehouseValue(warehouseKey) === 'LV83' &&
    (zone?.variant === 'arkline' || LV83_ARKLINE_ZONE_CODES.has(getArklineRackNumber(zone?.code)))
  )
}

function isArklineWideRackZone(zone, warehouseKey) {
  return isArklineZone(zone, warehouseKey) && getArklineRackNumber(zone?.code) === '8'
}

function getRackSlotsForZone(zone, warehouseKey) {
  return isArklineWideRackZone(zone, warehouseKey) ? ARKLINE_WIDE_RACK_SLOTS : RACK_SLOTS
}

function getZoneDisplayCode(zone, warehouseKey) {
  if (!zone?.code) {
    return ''
  }

  if (isArklineZone(zone, warehouseKey)) {
    return `ARK.${getArklineRackNumber(zone.code) || zone.code}`
  }

  return String(zone.label || zone.code)
}

function getShelvingCode(location) {
  const locationId = String(location?.location_id || '').trim()
  const locationCode = String(location?.location_code || '').trim()

  return locationId && locationCode ? `${locationId}.${locationCode}` : ''
}

function getShelvingLabel(element, warehouseKey) {
  const code = String(element?.code || element?.plannedCode || '').trim()

  if (!code) {
    return 'Shelf'
  }

  if (
    (warehouseKey === 'LV83' && /^A\d+\./i.test(code)) ||
    (Number(element?.w || 0) >= 3 && Number(element?.h || 0) >= 4)
  ) {
    return code
  }

  return code.split('.').pop() || code
}

function buildShelvingGroups(rackLocations) {
  const groupsByCode = new Map()

  ;(rackLocations || []).forEach((location) => {
    if (getStorageType(location.location_type) !== 'SHELVING') {
      return
    }

    const code = getShelvingCode(location)

    if (!code) {
      return
    }

    const existing = groupsByCode.get(code) || {
      code,
      locationId: String(location.location_id || '').trim(),
      locationCode: String(location.location_code || '').trim(),
      locations: [],
    }

    existing.locations.push(location)
    groupsByCode.set(code, existing)
  })

  const sorter = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

  return Array.from(groupsByCode.values()).sort((left, right) => {
    const idCompare = sorter.compare(left.locationId, right.locationId)

    return idCompare || sorter.compare(left.locationCode, right.locationCode)
  })
}

function buildDefaultShelvingElements(rackLocations) {
  const groups = buildShelvingGroups(rackLocations)
  const rowsByLocationId = new Map()

  groups.forEach((group) => {
    const existing = rowsByLocationId.get(group.locationId) || []
    existing.push(group)
    rowsByLocationId.set(group.locationId, existing)
  })

  const rowIds = Array.from(rowsByLocationId.keys()).sort((left, right) =>
    new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare(left, right)
  )

  return rowIds.flatMap((locationId, rowIndex) => {
    const rowGroups = rowsByLocationId.get(locationId) || []

    return rowGroups.map((group, columnIndex) => ({
      id: `shelving-LV87-${group.code}`,
      type: 'shelving',
      code: group.code,
      x: 12 + columnIndex * 4.2,
      y: 5 + rowIndex * 6,
      w: TOOL_DEFAULTS.shelving.w,
      h: TOOL_DEFAULTS.shelving.h,
      rotation: 0,
    }))
  })
}

function createDefaultMapElements(warehouse, rackLocations = []) {
  const embeddedLayout = EMBEDDED_MAP_LAYOUTS[warehouse.key]

  if (Array.isArray(embeddedLayout?.elements)) {
    return embeddedLayout.elements
  }

  return [
    ...warehouse.walls.map((wall, index) => ({
      id: `wall-${warehouse.key}-${index}`,
      type: 'wall',
      ...wall,
      rotation: 0,
    })),
    ...warehouse.areas.map((area, index) => ({
      id: `box-${warehouse.key}-${index}`,
      type: 'box',
      label: area.label,
      tone: area.tone,
      x: area.x,
      y: area.y,
      w: area.w,
      h: area.h,
      rotation: 0,
    })),
    ...(warehouse.arrows || []).map((arrow, index) => ({
      id: `nav-arrow-${warehouse.key}-${index}`,
      type: 'nav-arrow',
      label: arrow.label,
      targetWarehouseKey: arrow.targetWarehouseKey,
      direction: arrow.direction,
      x: arrow.x,
      y: arrow.y,
      w: arrow.w,
      h: arrow.h,
      rotation: 0,
    })),
    ...warehouse.zones.map((zone) => ({
      id: `pallet-${warehouse.key}-${zone.code}`,
      type: 'pallet',
      code: zone.code,
      variant: zone.variant || 'standard',
      x: zone.x,
      y: zone.y,
      w: zone.w,
      h: zone.h,
      rotation: 0,
    })),
    ...(warehouse.key === 'LV87' ? buildDefaultShelvingElements(rackLocations) : []),
  ]
}

function createDefaultLayouts(rackLocations = []) {
  return Object.fromEntries(
    Object.values(WAREHOUSES).map((warehouse) => [
      warehouse.key,
      { elements: createDefaultMapElements(warehouse, rackLocations) },
    ])
  )
}

function normalizeSavedMapLayouts(layouts) {
  const nextLayouts = {}

  Object.entries(layouts || {}).forEach(([warehouseKey, layout]) => {
    if (!WAREHOUSES[warehouseKey] || !Array.isArray(layout?.elements)) {
      return
    }

    nextLayouts[warehouseKey] = {
      elements: layout.elements.map(normalizeSavedElement),
    }
  })

  return nextLayouts
}

async function fetchSavedMapLayouts() {
  const { data, error } = await supabase
    .from(WAREHOUSE_MAP_LAYOUT_TABLE)
    .select('warehouse_key, elements')
    .in('warehouse_key', WAREHOUSE_ORDER)

  if (error) {
    throw error
  }

  return normalizeSavedMapLayouts(
    Object.fromEntries(
      (data || []).map((row) => [
        row.warehouse_key,
        {
          elements: row.elements,
        },
      ])
    )
  )
}

function createDroppedElement(type, x, y, assignedCode = '') {
  const defaults = TOOL_DEFAULTS[type] || TOOL_DEFAULTS.box
  const baseElement = {
    id: createElementId(type),
    type,
    x: clampNumber(snapValue(x), 0, 98),
    y: clampNumber(snapValue(y), 0, 98),
    w: defaults.w,
    h: defaults.h,
    rotation: 0,
  }

  if (type === 'pallet') {
    return {
      ...baseElement,
      code: assignedCode,
      variant: 'standard',
    }
  }

  if (type === 'shelving') {
    return {
      ...baseElement,
      code: assignedCode,
    }
  }

  if (type === 'box') {
    return {
      ...baseElement,
      label: 'Label',
      tone: 'room',
    }
  }

  if (type === 'text') {
    return {
      ...baseElement,
      label: 'Text',
    }
  }

  if (type === 'arrow') {
    return {
      ...baseElement,
      label: 'Flow',
      direction: 'right',
    }
  }

  return baseElement
}

function normalizeWarehouseValue(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

function normalizeLocationCode(value) {
  const compact = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')

  const arkMatch = compact.match(/^ARK[._-]?0*(\d+)$/)
  if (arkMatch) {
    return `ARK-${Number(arkMatch[1])}`
  }

  if (/^\d+$/.test(compact)) {
    return String(Number(compact))
  }

  return compact
}

function getSubLocationNumberFromKey(value) {
  const match = String(value || '').trim().toUpperCase().match(/^K0*(\d+)$/)
  return match ? Number(match[1]) : 0
}

function buildSubLocationKeys(maxCount = DEFAULT_SUBLOCATION_COUNT) {
  const count = Math.max(DEFAULT_SUBLOCATION_COUNT, Number(maxCount || 0))
  return Array.from({ length: count }, (_, index) => `K${index + 1}`)
}

function buildSubLocationKeysFromValues(values = []) {
  const normalizedValues = Array.from(values || [])
  const maxKeyNumber = normalizedValues.reduce((maxNumber, value) => {
    const keyNumber = getSubLocationNumberFromKey(value)
    return keyNumber > maxNumber ? keyNumber : maxNumber
  }, DEFAULT_SUBLOCATION_COUNT)

  return buildSubLocationKeys(maxKeyNumber)
}

function buildSubLocationLayoutRows(keys = SUBLOCATION_KEYS) {
  const sortedKeys = [...keys].sort((left, right) => getSubLocationNumberFromKey(left) - getSubLocationNumberFromKey(right))
  const rows = []

  for (let index = 0; index < sortedKeys.length; index += 2) {
    rows.push(sortedKeys.slice(index, index + 2))
  }

  return rows.reverse()
}

function splitLocationIdentifier(value) {
  const normalized = normalizeLocationCode(value)

  if (!normalized) {
    return { base: '', suffix: '' }
  }

  const arkMatch = normalized.match(/^ARK[._-]?0*(\d+)[._/-]?([A-Z])?$/)
  if (arkMatch) {
    return {
      base: `ARK-${Number(arkMatch[1])}`,
      suffix: arkMatch[2] || '',
    }
  }

  const numericMatch = normalized.match(/^0*(\d+)[-_/]?([A-Z])?$/)
  if (numericMatch) {
    return {
      base: String(Number(numericMatch[1])),
      suffix: numericMatch[2] || '',
    }
  }

  return { base: normalized, suffix: '' }
}

function getLocationBaseCode(value) {
  return splitLocationIdentifier(value).base
}

function getSlotSuffixFromValue(value) {
  const normalized = normalizeLocationCode(value)

  if (RACK_SLOT_SUFFIXES.has(normalized)) {
    return normalized
  }

  const suffix = splitLocationIdentifier(value).suffix
  return RACK_SLOT_SUFFIXES.has(suffix) ? suffix : ''
}

function getLocationSlotSuffix(location) {
  return (
    getSlotSuffixFromValue(location?.location_code) ||
    getSlotSuffixFromValue(location?.location_name) ||
    getSlotSuffixFromValue(location?.sub_location)
  )
}

function getSubLocationKeyFromValue(value) {
  const rawValue = String(value || '').trim().toUpperCase()
  const compactValue = rawValue.replace(/\s+/g, '')
  const directMatch = compactValue.match(/^K[-_]?0*(\d+)$/)

  if (directMatch && Number(directMatch[1]) > 0) {
    return `K${Number(directMatch[1])}`
  }

  const compactTrailingMatch = compactValue.match(/K[-_]?0*(\d+)$/)

  if (compactTrailingMatch && Number(compactTrailingMatch[1]) > 0) {
    return `K${Number(compactTrailingMatch[1])}`
  }

  const embeddedMatch = rawValue.match(/(?:^|[^A-Z0-9])K[-_]?0*(\d+)(?:$|[^A-Z0-9])/)

  if (embeddedMatch && Number(embeddedMatch[1]) > 0) {
    return `K${Number(embeddedMatch[1])}`
  }

  return ''
}

function getLocationSubLocationKey(location) {
  return (
    getSubLocationKeyFromValue(location?.sub_location) ||
    getSubLocationKeyFromValue(location?.location_name) ||
    getSubLocationKeyFromValue(location?.location_code)
  )
}

function getEntrySubLocationKey(entry) {
  return getLocationSubLocationKey(entry.location) || UNASSIGNED_SUBLOCATION_KEY
}

function getSubLocationLabel(key) {
  return key === UNASSIGNED_SUBLOCATION_KEY ? 'Unassigned' : key
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function includesLocationToken(value, token) {
  const compactValue = String(value || '').toUpperCase().replace(/\s+/g, '')
  const compactToken = String(token || '').toUpperCase().replace(/\s+/g, '')

  if (!compactToken) {
    return false
  }

  const tokenPattern = compactToken.split(/[-._]+/).map(escapeRegex).join('[-._]?')

  return new RegExp(`(?:^|[^A-Z0-9])${tokenPattern}(?:$|[^A-Z0-9])`).test(compactValue)
}

function getRackSlotCode(zoneCode, slot) {
  const baseCode = getLocationBaseCode(zoneCode) || normalizeLocationCode(zoneCode)
  return `${baseCode}${slot.suffix}`
}

function getArklineRackSlotCode(zoneCode, slot) {
  return `ARK.${getArklineRackNumber(zoneCode) || zoneCode}${slot.suffix}`
}

function matchesWarehouse(location, warehouseKey) {
  const warehouseValue = normalizeWarehouseValue(location.location_id || location.location_name)
  const warehouseCode = normalizeWarehouseValue(warehouseKey)
  const warehouseNumber = warehouseCode.replace('LV', '')

  if (warehouseCode === 'LV83' && isArklineLocation(location)) {
    return true
  }

  return (
    warehouseValue.includes(warehouseCode) ||
    warehouseValue === warehouseNumber ||
    warehouseValue.endsWith(warehouseNumber)
  )
}

function matchesZone(location, zone, warehouseKey) {
  if (getStorageType(location?.location_type) === 'SHELVING') {
    return false
  }

  if (isArklineZone(zone, warehouseKey)) {
    return isArklineLocation(location) && getArklineLocationBaseNumber(location) === getArklineRackNumber(zone.code)
  }

  const targetCode = getLocationBaseCode(zone?.code || zone)
  const locationCode = getLocationBaseCode(location.location_code)
  const locationName = getLocationBaseCode(location.location_name)

  return locationCode === targetCode || locationName === targetCode
}

function matchesShelving(location, shelvingCode) {
  return getStorageType(location.location_type) === 'SHELVING' && getShelvingCode(location) === shelvingCode
}

function getPositionStyle(item) {
  return {
    '--x': `${item.x}%`,
    '--y': `${item.y}%`,
    '--w': `${item.w}%`,
    '--h': `${item.h}%`,
  }
}

function getElementPositionStyle(item) {
  return {
    ...getPositionStyle(item),
    '--rotate': `${Number(item.rotation || 0)}deg`,
  }
}

function formatNumber(value) {
  return new Intl.NumberFormat('en-US').format(Number(value || 0))
}

function normalizeSizeValue(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '')
}

function normalizeStorageDisplayToken(value) {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function aggregateStorageDisplayEntries(entries = []) {
  const groups = new Map()

  entries.forEach((entry) => {
    const key = [
      String(entry.rack_location_id || ''),
      normalizeStorageDisplayToken(entry.sku_id || ''),
      normalizeStorageDisplayToken(entry.item_name || ''),
      normalizeSizeValue(entry.size),
    ].join('|')
    const existing = groups.get(key)

    if (existing) {
      existing.qty += Number(entry.qty || 0)
      existing.sourceEntries.push(entry)
      return
    }

    groups.set(key, {
      ...entry,
      qty: Number(entry.qty || 0),
      sourceEntries: [entry],
    })
  })

  return Array.from(groups.values())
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

function formatDateTime(value, timeZone) {
  if (!value) {
    return '-'
  }

  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(value))
}

function sortStorageEntries(rows = []) {
  return [...rows].sort((left, right) => new Date(right.created_at || 0) - new Date(left.created_at || 0))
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

async function readWarehouseMapStaticCache(key, loader) {
  const cached = staticWarehouseMapCache.get(key)

  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const value = await loader()
  staticWarehouseMapCache.set(key, {
    value,
    expiresAt: Date.now() + WAREHOUSE_MAP_STATIC_CACHE_TTL_MS,
  })
  return value
}

async function fetchAllRackLocations() {
  return readWarehouseMapStaticCache('rack-locations', async () => {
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

  const allRows = []
  let from = 0

  while (true) {
    const to = from + BATCH_SIZE - 1
    const { data, error } = await supabase
      .from('warehouse_storage')
      .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)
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

  return setWarehouseStorageCache(allRows)
}

async function fetchAllRestockHistory() {
  const allRows = []
  let from = 0

  while (true) {
    const to = from + BATCH_SIZE - 1
    const { data, error } = await supabase
      .from('restock_request')
      .select('id, requester_name, item_name, size, qty, take_from, storage_id, search_term, request_status, created_at, completed_at, completed_by')
      .eq('request_status', 'completed')
      .order('completed_at', { ascending: false })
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
}

async function fetchPagedMovementRows(createQuery, dateColumn) {
  const rows = []
  let from = 0

  while (true) {
    const { data, error } = await createQuery()
      .order(dateColumn, { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + BATCH_SIZE - 1)

    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < BATCH_SIZE) break
    from += BATCH_SIZE
  }

  return rows
}

async function fetchLocationUploadMovements(locationIds, range) {
  if (locationIds.length === 0) return []

  const columns = 'id, movement_type, rack_location_id, location_snapshot, sku_id, item_name_snapshot, size, qty_delta, created_by, created_at'
  return fetchPagedMovementRows(
    () => supabase.from('upload_warehouse_storage_movements').select(columns)
      .in('rack_location_id', locationIds).gte('created_at', range.start).lt('created_at', range.end),
    'created_at'
  )
}

async function fetchLocationMovements(scope, day) {
  if (scope.labels.length === 0) return []

  const range = getJakartaDateRange(day)
  const movementColumns = 'id, movement_type, qty, from_location_label, to_location_label, item_name, size, sku_id, created_by, created_at'
  const restockColumns = 'id, requester_name, item_name, size, qty, fulfilled_qty, take_from, storage_id, source_sku_id, request_status, destination_area, created_at, completed_at, completed_by'
  const [fromRows, toRows, restockRows, uploads] = await Promise.all([
    fetchPagedMovementRows(
      () => supabase.from('warehouse_storage_movements').select(movementColumns)
        .in('from_location_label', scope.labels).gte('created_at', range.start).lt('created_at', range.end),
      'created_at'
    ),
    fetchPagedMovementRows(
      () => supabase.from('warehouse_storage_movements').select(movementColumns)
        .in('to_location_label', scope.labels).gte('created_at', range.start).lt('created_at', range.end),
      'created_at'
    ),
    fetchPagedMovementRows(
      () => supabase.from('restock_request').select(restockColumns)
        .eq('request_status', 'completed').in('take_from', scope.labels)
        .gte('completed_at', range.start).lt('completed_at', range.end),
      'completed_at'
    ),
    fetchLocationUploadMovements(scope.locationIds, range),
  ])

  const movements = new Map()
  ;[...fromRows, ...toRows].forEach((row) => movements.set(row.id, row))

  return combineWarehouseMovements({
    movements: [...movements.values()],
    restocks: restockRows.filter((row) => !row.destination_area || row.destination_area === 'PICKER'),
    uploads,
    scope,
  })
}

async function fetchUserProfiles() {
  return readWarehouseMapStaticCache('user-profiles', async () => {
    const { data, error } = await supabase
      .from('dir_user_profiles')
      .select('email, display_name')

    if (error) {
      throw error
    }

    return data || []
  })
}

async function getCurrentUserEmail() {
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return user?.email || null
}

function normalizeRackLocations(rows) {
  return (rows || []).map((item) => ({
    ...item,
    location_type: typeof item.location_type === 'string' ? item.location_type.trim() : item.location_type,
    location_id: typeof item.location_id === 'string' ? item.location_id.trim() : item.location_id,
    location_code: typeof item.location_code === 'string' ? item.location_code.trim() : item.location_code,
    sub_location: typeof item.sub_location === 'string' ? item.sub_location.trim() : item.sub_location,
    location_name: typeof item.location_name === 'string' ? item.location_name.trim() : item.location_name,
    group_code: typeof item.group_code === 'string' ? item.group_code.trim() : item.group_code,
  }))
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
  return readWarehouseMapStaticCache('arkline-products', async () => {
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

function getZoneClassName(zone, zoneData, selected) {
  const classNames = [styles.mapZone]

  if (zone.variant === 'ark') {
    classNames.push(styles.mapZoneArk)
  } else if (zone.variant === 'cool') {
    classNames.push(styles.mapZoneCool)
  }

  if (zoneData.entries.length > 0) {
    classNames.push(styles.mapZoneOccupied)
  }

  if (selected) {
    classNames.push(styles.mapZoneSelected)
  }

  return classNames.join(' ')
}

function RackSlotSubLocationPreview({ slot, selectedSlotKey, selectedSubLocationKey, onSelect }) {
  const previewRows = buildOccupiedSubLocationRows(buildSubLocationSlots(slot))

  if (previewRows.length === 0) {
    return <span className={styles.emptyPalletLine} />
  }

  return (
    <span className={styles.rackSlotSubLocationPreview}>
      {previewRows.map((row, rowIndex) => (
        <span key={`rack-preview-row-${rowIndex}`} className={styles.rackSlotSubLocationRow}>
          {row.map((item) => {
            const isSelected = selectedSlotKey === slot.key && selectedSubLocationKey === item.key

            return (
              <button
                key={item.key}
                type="button"
                className={`${styles.rackSlotKButton} ${isSelected ? styles.rackSlotKButtonSelected : ''}`.trim()}
                onClick={(event) => {
                  event.stopPropagation()
                  onSelect(slot.key, item.key)
                }}
                aria-pressed={isSelected}
              >
                {item.key}
              </button>
            )
          })}
        </span>
      ))}
    </span>
  )
}

function ArklineSlotBoxPreview({ entries }) {
  if (!entries?.length) {
    return <span className={styles.emptyPalletLine} />
  }

  const boxCount = Math.min(12, Math.max(1, entries.length))

  return (
    <span className={styles.arklineBoxPreview} aria-hidden="true">
      {Array.from({ length: boxCount }, (_, index) => (
        <span key={`arkline-box-${index}`} className={styles.arklineBoxUnit} />
      ))}
    </span>
  )
}

function WarehouseCodeLabel({ value }) {
  const label = String(value || '')
  const match = label.match(/^ARK\.(.+)$/i)

  if (!match) {
    return label
  }

  return (
    <>
      <span className={styles.arklineCodePrefix}>ARK.</span>
      <span className={styles.arklineCodeNumber}>{match[1]}</span>
    </>
  )
}

function buildOccupiedSubLocationRows(subLocationSlots) {
  const slotByKey = new Map(subLocationSlots.map((slot) => [slot.key, slot]))
  const layoutRows = buildSubLocationLayoutRows(buildSubLocationKeysFromValues(subLocationSlots.map((slot) => slot.key)))

  return layoutRows.map((row) =>
    row
      .map((key) => slotByKey.get(key))
      .filter((slot) => slot && slot.qty > 0)
  ).filter((row) => row.length > 0)
}

function buildRackSlots(zoneData, zone, warehouseKey) {
  if (isArklineReserveCode(zone?.code)) {
    return [{
      key: 'reserve',
      suffix: '',
      isMapped: zoneData.locations.length > 0,
      locations: zoneData.locations,
      entries: zoneData.entries,
      qty: zoneData.entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    }]
  }

  const rackSlotDefinitions = getRackSlotsForZone(zone, warehouseKey)
  const mappedSuffixes = new Set(
    zoneData.locations
      .map((location) => getLocationSlotSuffix(location))
      .filter(Boolean)
  )
  const locationsBySuffix = new Map()
  const entriesBySuffix = new Map()

  zoneData.locations.forEach((location) => {
    const key = getLocationSlotSuffix(location)

    if (!key) {
      return
    }

    const existing = locationsBySuffix.get(key) || []
    existing.push(location)
    locationsBySuffix.set(key, existing)
  })

  zoneData.entries.forEach((entry) => {
    const key = getLocationSlotSuffix(entry.location)

    if (!key) {
      return
    }

    const existing = entriesBySuffix.get(key) || []
    existing.push(entry)
    entriesBySuffix.set(key, existing)
  })

  return rackSlotDefinitions.map((slot) => {
    const entries = entriesBySuffix.get(slot.suffix) || []
    const locations = locationsBySuffix.get(slot.suffix) || []

    return {
      ...slot,
      isMapped: mappedSuffixes.has(slot.suffix) || entries.length > 0,
      locations,
      entries,
      qty: entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    }
  })
}

function buildSubLocationSlots(slot) {
  const locations = slot?.locations || []
  const entries = slot?.entries || []
  const mappedKeys = new Set(
    locations
      .map((location) => getLocationSubLocationKey(location))
      .filter(Boolean)
  )
  const entriesByKey = new Map()

  entries.forEach((entry) => {
    const key = getEntrySubLocationKey(entry)
    const existing = entriesByKey.get(key) || []
    existing.push(entry)
    entriesByKey.set(key, existing)
  })

  const keys = buildSubLocationKeysFromValues([...mappedKeys, ...entriesByKey.keys()])

  return keys.map((key) => {
    const keyEntries = entriesByKey.get(key) || []

    return {
      key,
      entries: keyEntries,
      isMapped: mappedKeys.has(key) || keyEntries.length > 0,
      qty: keyEntries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    }
  })
}

function buildShelvingLevels(shelvingData) {
  const locations = shelvingData?.locations || []
  const entries = shelvingData?.entries || []
  const levelByKey = new Map()

  locations.forEach((location) => {
    const key = String(location.sub_location || '').trim().toUpperCase() || 'LEVEL'
    const existing = levelByKey.get(key) || {
      key,
      location,
      entries: [],
      qty: 0,
    }

    existing.location = location
    levelByKey.set(key, existing)
  })

  entries.forEach((entry) => {
    const key = String(entry.location?.sub_location || '').trim().toUpperCase() || 'LEVEL'
    const existing = levelByKey.get(key) || {
      key,
      location: entry.location,
      entries: [],
      qty: 0,
    }

    existing.entries.push(entry)
    existing.qty += Number(entry.qty || 0)
    levelByKey.set(key, existing)
  })

  return Array.from(levelByKey.values()).sort((left, right) =>
    new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare(left.key, right.key)
  )
}

function groupShelvingEntriesByLevel(entries) {
  const groupsByKey = new Map()

  entries.forEach((entry) => {
    const key = String(entry.location?.sub_location || '').trim().toUpperCase() || 'Level'
    const existing = groupsByKey.get(key) || []
    existing.push(entry)
    groupsByKey.set(key, existing)
  })

  return Array.from(groupsByKey.entries())
    .sort(([left], [right]) =>
      new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare(left, right)
    )
    .map(([key, groupEntries]) => ({
      key,
      label: `Level ${key}`,
      entries: aggregateStorageDisplayEntries(groupEntries),
      qty: groupEntries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    }))
}

function groupEntriesBySubLocation(entries) {
  const groupsByKey = new Map()

  entries.forEach((entry) => {
    const key = getEntrySubLocationKey(entry)
    const existing = groupsByKey.get(key) || []
    existing.push(entry)
    groupsByKey.set(key, existing)
  })

  const orderedGroups = buildSubLocationKeysFromValues(groupsByKey.keys()).map((key) => {
    const groupEntries = groupsByKey.get(key) || []

    return {
      key,
      label: key,
      entries: aggregateStorageDisplayEntries(groupEntries),
      qty: groupEntries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    }
  }).filter((group) => group.entries.length > 0)

  const unassignedEntries = groupsByKey.get(UNASSIGNED_SUBLOCATION_KEY) || []

  if (unassignedEntries.length > 0) {
    orderedGroups.push({
      key: UNASSIGNED_SUBLOCATION_KEY,
      label: getSubLocationLabel(UNASSIGNED_SUBLOCATION_KEY),
      entries: aggregateStorageDisplayEntries(unassignedEntries),
      qty: unassignedEntries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    })
  }

  return orderedGroups
}

function getHistorySubLocationKey(row, storageEntryById) {
  const currentStorageEntry = row.storage_id ? storageEntryById.get(String(row.storage_id)) : null

  if (currentStorageEntry) {
    return getEntrySubLocationKey(currentStorageEntry)
  }

  return getSubLocationKeyFromValue(row.take_from) || UNASSIGNED_SUBLOCATION_KEY
}

function RegistryTypeaheadField({ id, label, name, value, options, onChange, onSelect, placeholder, required, pattern, title, emptyText, wide = false }) {
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const query = String(value || '').trim().toUpperCase()
  const filteredOptions = options.filter((option) => option.toUpperCase().includes(query)).slice(0, 80)

  function selectOption(option) {
    onSelect(option)
    setIsOpen(false)
    setActiveIndex(-1)
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      setIsOpen(false)
      setActiveIndex(-1)
    } else if (event.key === 'ArrowDown' && filteredOptions.length) {
      event.preventDefault()
      setIsOpen(true)
      setActiveIndex((index) => Math.min(index + 1, filteredOptions.length - 1))
    } else if (event.key === 'ArrowUp' && filteredOptions.length) {
      event.preventDefault()
      setIsOpen(true)
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && isOpen && activeIndex >= 0 && filteredOptions[activeIndex]) {
      event.preventDefault()
      selectOption(filteredOptions[activeIndex])
    }
  }

  return (
    <div className={styles.registryField}>
      <label className={styles.registryTypeaheadLabel} htmlFor={id}>{label}</label>
      <div
        className={styles.registryTypeaheadWrap}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false)
        }}
      >
        <input
          id={id}
          name={name}
          value={value}
          onChange={(event) => {
            onChange(event)
            setIsOpen(true)
            setActiveIndex(-1)
          }}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={`${id}-options`}
          required={required}
          pattern={pattern}
          title={title}
        />
        {isOpen ? (
          <div id={`${id}-options`} className={`${styles.registryTypeaheadMenu} ${wide ? styles.registryTypeaheadMenuWide : ''}`.trim()} role="listbox">
            {filteredOptions.length ? filteredOptions.map((option, index) => (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={`${styles.registryTypeaheadOption} ${index === activeIndex ? styles.registryTypeaheadOptionActive : ''}`.trim()}
                onPointerDown={(event) => {
                  event.preventDefault()
                  selectOption(option)
                }}
                onClick={() => selectOption(option)}
              >
                {option}
              </button>
            )) : <p className={styles.registryTypeaheadEmpty}>{emptyText}</p>}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function matchesHistoryRow(row, options) {
  const {
    selectedWarehouseKey,
    selectedSlotCode,
    selectedSubLocationKey,
    selectedSlotStorageIds,
    storageEntryById,
  } = options
  const takeFrom = String(row.take_from || '').toUpperCase().replace(/\s+/g, '')
  const normalizedWarehouse = normalizeWarehouseValue(selectedWarehouseKey)
  const normalizedSlotCode = normalizeLocationCode(selectedSlotCode)
  const arklineRackNumber = getArklineRackNumber(selectedSlotCode)
  const normalizedSlotAliases = new Set([normalizedSlotCode])

  if (arklineRackNumber) {
    normalizedSlotAliases.add(normalizeLocationCode(arklineRackNumber))
    normalizedSlotAliases.add(normalizeLocationCode(`ARK-${arklineRackNumber}`))
  }

  const storageId = row.storage_id ? String(row.storage_id) : ''
  const matchesCurrentStorage = storageId ? selectedSlotStorageIds.has(storageId) : false
  const matchesSlotLabel = Array.from(normalizedSlotAliases).some((slotCode) => includesLocationToken(takeFrom, slotCode))
  const matchesWarehouseLabel = takeFrom.includes(normalizedWarehouse)

  if (!matchesCurrentStorage && !(matchesSlotLabel && matchesWarehouseLabel)) {
    return false
  }

  if (selectedSubLocationKey === SUBLOCATION_ALL_KEY) {
    return true
  }

  return getHistorySubLocationKey(row, storageEntryById) === selectedSubLocationKey
}

function getDisplayNameByEmail(email, userProfilesByEmail) {
  const normalizedEmail = String(email || '').trim().toLowerCase()

  if (!normalizedEmail) {
    return '-'
  }

  return userProfilesByEmail[normalizedEmail] || email
}

function MovementPanel({ rows, loading, error, selectedDate, onDateChange, onRefresh, userProfilesByEmail }) {
  const [search, setSearch] = useState('')
  const [direction, setDirection] = useState('')
  const term = search.trim().toUpperCase()
  const searchedRows = term
    ? rows.filter((row) => [row.sku_id, row.item_name, row.size, row.label, row.detail].some(
        (value) => String(value || '').toUpperCase().includes(term)
      ))
    : rows
  const { inbound: inboundQty, outbound: outboundQty } = getMovementTotals(loading ? [] : searchedRows)
  const visibleRows = searchedRows.filter((row) =>
    !direction || (direction === 'inbound' ? row.qty > 0 : row.qty < 0)
  )

  return (
    <div className={styles.movementPanel}>
      <div className={styles.movementToolbar}>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search SKU or product"
          aria-label="Search movements"
        />
        <button type="button" onClick={onRefresh} disabled={loading}>Refresh</button>
      </div>
      <div className={styles.movementFilters}>
        <label className={styles.movementDateField}>
          <span>Date (WIB)</span>
          <input
            type="date"
            value={selectedDate}
            onChange={(event) => { if (event.target.value) onDateChange(event.target.value) }}
          />
        </label>
        <div className={styles.movementDirection} aria-label="Movement direction">
          <button
            type="button"
            className={direction === 'inbound' ? styles.movementDirectionActive : ''}
            aria-pressed={direction === 'inbound'}
            title="Total inbound quantity"
            onClick={() => setDirection((current) => current === 'inbound' ? '' : 'inbound')}
          >
            Inbound <strong>{loading ? '...' : formatNumber(inboundQty)}</strong>
          </button>
          <button
            type="button"
            className={direction === 'outbound' ? styles.movementDirectionActive : ''}
            aria-pressed={direction === 'outbound'}
            title="Total outbound quantity"
            onClick={() => setDirection((current) => current === 'outbound' ? '' : 'outbound')}
          >
            Outbound <strong>{loading ? '...' : formatNumber(outboundQty)}</strong>
          </button>
        </div>
      </div>
      {loading ? (
        <div className={styles.emptyState}><p>Loading movements...</p></div>
      ) : error ? (
        <div className={styles.emptyState} role="alert"><p>{error}</p></div>
      ) : visibleRows.length === 0 ? (
        <div className={styles.emptyState}><p>{term || direction ? 'No movements match these filters.' : 'No recorded movements for this location and date.'}</p></div>
      ) : (
        <div className={styles.storageList}>
          {visibleRows.map((row) => (
            <article key={row.id} className={styles.historyRow}>
              <span>{row.dateLabel || formatDateTime(row.date, 'Asia/Jakarta')}</span>
              <div>
                <h4>{getStorageItemDisplayName(row)}{row.size ? ` / ${row.size}` : ''}</h4>
                <p>{row.label} / {row.detail}</p>
                <p>By {getDisplayNameByEmail(row.actor, userProfilesByEmail)}</p>
              </div>
              <strong className={row.qty > 0 ? styles.movementIn : styles.movementOut}>
                {row.qty > 0 ? '+' : ''}{formatNumber(row.qty)}
              </strong>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

export default function WarehouseMapClient({ canEditMap = false, canUseRegistry = false }) {
  const canvasRef = useRef(null)
  const interactionRef = useRef(null)
  const [selectedWarehouseKey, setSelectedWarehouseKey] = useState(WAREHOUSE_ORDER[0])
  const [selectedZoneCode, setSelectedZoneCode] = useState('')
  const [selectedLocationKind, setSelectedLocationKind] = useState('pallet')
  const [isRackOpen, setIsRackOpen] = useState(false)
  const [selectedSlotKey, setSelectedSlotKey] = useState('')
  const [selectedSubLocationKey, setSelectedSubLocationKey] = useState(SUBLOCATION_ALL_KEY)
  const [selectedShelvingLevelKey, setSelectedShelvingLevelKey] = useState(SUBLOCATION_ALL_KEY)
  const [activePanel, setActivePanel] = useState('current')
  const [editMode, setEditMode] = useState(false)
  const [mapLayouts, setMapLayouts] = useState({})
  const [selectedElementId, setSelectedElementId] = useState('')
  const [layoutStatus, setLayoutStatus] = useState('')
  const [layoutSaving, setLayoutSaving] = useState(false)
  const [layoutLoading, setLayoutLoading] = useState(true)
  const [rackLocations, setRackLocations] = useState([])
  const [storageEntries, setStorageEntries] = useState([])
  const [restockHistoryRows, setRestockHistoryRows] = useState([])
  const [movementRows, setMovementRows] = useState([])
  const [movementDate, setMovementDate] = useState(() => getJakartaDateOffset(-1))
  const [movementLoading, setMovementLoading] = useState(false)
  const [movementError, setMovementError] = useState('')
  const [movementRefreshKey, setMovementRefreshKey] = useState(0)
  const [userProfilesByEmail, setUserProfilesByEmail] = useState({})
  const [arklineProducts, setArklineProducts] = useState([])
  const [registrySaving, setRegistrySaving] = useState(false)
  const [registryError, setRegistryError] = useState('')
  const [registrySuccess, setRegistrySuccess] = useState('')
  const [registryForm, setRegistryForm] = useState({
    subLocationKey: '',
    skuId: '',
    itemName: '',
    size: '',
    qty: '1',
    notes: '',
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!canEditMap && editMode) {
      setEditMode(false)
      setSelectedElementId('')
    }
  }, [canEditMap, editMode])

  useEffect(() => {
    if (!canUseRegistry && activePanel === 'registry') {
      setActivePanel('current')
    }
  }, [activePanel, canUseRegistry])

  useEffect(() => {
    async function loadMapData() {
      setLoading(true)
      setError('')

      try {
        const [locationRows, storageRows, restockRows, profileRows, arklineProductRows] = await Promise.all([
          fetchAllRackLocations(),
          fetchAllWarehouseStorage(),
          fetchAllRestockHistory(),
          fetchUserProfiles(),
          fetchActiveArklineProducts(),
        ])
        const profileMap = {}

        ;(profileRows || []).forEach((profile) => {
          const email = String(profile.email || '').trim().toLowerCase()

          if (!email) {
            return
          }

          profileMap[email] = String(profile.display_name || '').trim() || profile.email
        })

        setRackLocations(normalizeRackLocations(locationRows))
        setStorageEntries(storageRows || [])
        setRestockHistoryRows(restockRows || [])
        setUserProfilesByEmail(profileMap)
        setArklineProducts(arklineProductRows || [])
      } catch (loadError) {
        setError(loadError.message || 'Failed to load warehouse map data.')
      } finally {
        setLoading(false)
      }
    }

    loadMapData()
  }, [])

  useEffect(() => {
    try {
      const savedWarehouseKey = window.localStorage.getItem(MAP_BUILDER_WAREHOUSE_KEY)
      if (WAREHOUSES[savedWarehouseKey]) {
        setSelectedWarehouseKey(savedWarehouseKey)
      }
    } catch {
      // Browser storage may be unavailable; the default warehouse remains selected.
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let localLayouts = {}

    try {
      const savedLayout = window.localStorage.getItem(MAP_BUILDER_STORAGE_KEY)
      if (savedLayout) {
        localLayouts = normalizeSavedMapLayouts(JSON.parse(savedLayout))
      }
    } catch {
      if (!cancelled) {
        setLayoutStatus('Saved map layout could not be loaded.')
      }
    }

    async function loadSharedMapLayouts() {
      try {
        const sharedLayouts = await fetchSavedMapLayouts()

        if (cancelled) {
          return
        }

        if (Object.keys(sharedLayouts).length > 0) {
          setMapLayouts(sharedLayouts)
          try {
            window.localStorage.setItem(MAP_BUILDER_STORAGE_KEY, JSON.stringify(sharedLayouts))
          } catch {
            // The shared layout is still available without a browser cache.
          }
          setLayoutLoading(false)
          return
        }
      } catch (loadError) {
        if (!cancelled) {
          const missingTable = loadError?.code === '42P01' || loadError?.code === 'PGRST205'
          setLayoutStatus(
            missingTable
              ? 'Shared map storage is not set up yet. Run supabase/warehouse_map_layouts.sql.'
              : 'Shared map could not be loaded. Using the saved layout on this device.'
          )
        }
      }

      if (!cancelled && Object.keys(localLayouts).length > 0) {
        setMapLayouts(localLayouts)
      }
      if (!cancelled) {
        setLayoutLoading(false)
      }
    }

    loadSharedMapLayouts()

    return () => {
      cancelled = true
    }
  }, [])
  const locationById = useMemo(
    () => new Map(rackLocations.map((location) => [String(location.id), location])),
    [rackLocations]
  )

  const storageRows = useMemo(
    () =>
      storageEntries
        .map((entry) => ({
          ...entry,
          location: locationById.get(String(entry.rack_location_id)) || null,
        }))
        .filter((entry) => entry.location),
    [locationById, storageEntries]
  )
  const storageEntryById = useMemo(
    () => new Map(storageRows.map((entry) => [String(entry.id), entry])),
    [storageRows]
  )

  const warehouse = WAREHOUSES[selectedWarehouseKey]
  const defaultMapLayouts = useMemo(() => createDefaultLayouts(rackLocations), [rackLocations])
  const activeMapElements = useMemo(
    () =>
      (mapLayouts[warehouse.key]?.elements || defaultMapLayouts[warehouse.key]?.elements || []).map((element) =>
        normalizeMapElementForWarehouse(element, warehouse.key)
      ),
    [defaultMapLayouts, mapLayouts, warehouse.key]
  )
  const wallElements = activeMapElements.filter((element) => element.type === 'wall')
  const boxElements = activeMapElements.filter((element) => element.type === 'box')
  const navArrowElements = activeMapElements.filter((element) => element.type === 'nav-arrow')
  const lineElements = activeMapElements.filter((element) => element.type === 'line')
  const flowArrowElements = activeMapElements.filter((element) => element.type === 'arrow')
  const textElements = activeMapElements.filter((element) => element.type === 'text')
  const palletElements = activeMapElements.filter((element) => element.type === 'pallet')
  const assignedPalletElements = useMemo(
    () => activeMapElements.filter((element) => element.type === 'pallet' && element.code),
    [activeMapElements]
  )
  const shelvingElements = activeMapElements.filter((element) => element.type === 'shelving')
  const assignedShelvingElements = useMemo(
    () => activeMapElements.filter((element) => element.type === 'shelving' && element.code),
    [activeMapElements]
  )
  const selectedElement = activeMapElements.find((element) => element.id === selectedElementId) || null
  const selectedWarehouseIndex = WAREHOUSE_ORDER.indexOf(selectedWarehouseKey)
  const canGoPreviousWarehouse = selectedWarehouseIndex > 0
  const canGoNextWarehouse = selectedWarehouseIndex < WAREHOUSE_ORDER.length - 1
  const selectedWarehouseTotalQty = useMemo(
    () =>
      storageRows
        .filter((entry) => matchesWarehouse(entry.location || {}, warehouse.key))
        .reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
    [storageRows, warehouse.key]
  )

  const zoneDataByCode = useMemo(() => {
    const dataMap = new Map()

    assignedPalletElements.forEach((zone) => {
      const locations = rackLocations.filter(
        (location) => matchesWarehouse(location, warehouse.key) && matchesZone(location, zone, warehouse.key)
      )
      const locationIds = new Set(locations.map((location) => String(location.id)))
      const entries = storageRows.filter((entry) => locationIds.has(String(entry.rack_location_id)))
      const totalQty = entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

      dataMap.set(zone.code, {
        locations,
        entries,
        totalQty,
        itemCount: entries.length,
      })
    })

    return dataMap
  }, [assignedPalletElements, rackLocations, storageRows, warehouse.key])
  const shelvingDataByCode = useMemo(() => {
    const dataMap = new Map()

    assignedShelvingElements.forEach((shelving) => {
      const locations = rackLocations.filter((location) => matchesShelving(location, shelving.code))
      const locationIds = new Set(locations.map((location) => String(location.id)))
      const entries = storageRows.filter((entry) => locationIds.has(String(entry.rack_location_id)))
      const totalQty = entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0)

      dataMap.set(shelving.code, {
        locations,
        entries,
        totalQty,
        itemCount: entries.length,
      })
    })

    return dataMap
  }, [assignedShelvingElements, rackLocations, storageRows])

  const selectedZone = useMemo(
    () => assignedPalletElements.find((zone) => zone.code === selectedZoneCode) || null,
    [assignedPalletElements, selectedZoneCode]
  )
  const selectedZoneIsArkline = selectedZone ? isArklineZone(selectedZone, warehouse.key) : false
  const selectedZoneUsesWideRack = selectedZone ? isArklineWideRackZone(selectedZone, warehouse.key) : false
  const selectedZoneDisplayCode = selectedZone ? getZoneDisplayCode(selectedZone, warehouse.key) : ''
  const selectedShelving = useMemo(
    () => assignedShelvingElements.find((shelving) => shelving.code === selectedZoneCode) || null,
    [assignedShelvingElements, selectedZoneCode]
  )
  const selectedZoneData = useMemo(() => {
    if (!selectedZone) {
      return null
    }

    return zoneDataByCode.get(selectedZone.code) || { locations: [], entries: [], totalQty: 0, itemCount: 0 }
  }, [selectedZone, zoneDataByCode])
  const selectedZoneIsReserve = Boolean(selectedZone && isArklineReserveCode(selectedZone.code))
  const selectedZoneUsesDirectLocation = selectedZoneIsArkline || selectedZoneIsReserve
  const selectedShelvingData = useMemo(() => {
    if (!selectedShelving) {
      return null
    }

    return shelvingDataByCode.get(selectedShelving.code) || { locations: [], entries: [], totalQty: 0, itemCount: 0 }
  }, [selectedShelving, shelvingDataByCode])
  const selectedShelvingLevels = useMemo(
    () => buildShelvingLevels(selectedShelvingData),
    [selectedShelvingData]
  )
  const selectedShelvingLevel = selectedShelvingLevels.find((level) => level.key === selectedShelvingLevelKey) || null
  const selectedRegistryIsArkline = selectedLocationKind === 'shelving'
    ? Boolean(selectedShelvingData?.locations?.some(isArklineLocation))
    : selectedZoneUsesDirectLocation
  const shelvingGoodsGroups = useMemo(() => {
    if (!selectedShelvingData) {
      return []
    }

    if (selectedShelvingLevelKey === SUBLOCATION_ALL_KEY) {
      return groupShelvingEntriesByLevel(selectedShelvingData.entries)
    }

    const entries = selectedShelvingLevel?.entries || []

    return entries.length > 0
      ? [{
          key: selectedShelvingLevelKey,
          label: `Level ${selectedShelvingLevelKey}`,
          entries: aggregateStorageDisplayEntries(entries),
          qty: entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
        }]
      : []
  }, [selectedShelvingData, selectedShelvingLevel, selectedShelvingLevelKey])
  const rackSlots = useMemo(
    () => buildRackSlots(selectedZoneData || { locations: [], entries: [] }, selectedZone, warehouse.key),
    [selectedZoneData, selectedZone, warehouse.key]
  )
  const selectedSlot = rackSlots.find((slot) => slot.key === selectedSlotKey) || rackSlots[0]
  const selectedSlotCode =
    selectedZone && selectedSlot
      ? selectedZoneIsReserve
        ? selectedZone.code
        : selectedZoneIsArkline
        ? getArklineRackSlotCode(selectedZone.code, selectedSlot)
        : getRackSlotCode(selectedZone.code, selectedSlot)
      : ''
  const subLocationSlots = useMemo(
    () => buildSubLocationSlots(selectedSlot),
    [selectedSlot]
  )
  const registrySubLocationOptions = useMemo(() => {
    const locationsByKey = new Map()

    ;(selectedSlot?.locations || []).forEach((location) => {
      const key = getLocationSubLocationKey(location)

      if (!key || locationsByKey.has(key)) {
        return
      }

      locationsByKey.set(key, location)
    })

    return buildSubLocationKeysFromValues(locationsByKey.keys())
      .map((key) => {
        const location = locationsByKey.get(key)

        return location ? { key, location } : null
      })
      .filter(Boolean)
  }, [selectedSlot])
  const selectedRegistryLocation = registrySubLocationOptions.find(
    (option) => option.key === registryForm.subLocationKey
  )?.location || null
  const selectedArklineRegistryLocation =
    selectedZoneUsesDirectLocation && selectedSlot?.locations?.length
      ? selectedSlot.locations.find((location) => isArklineLocation(location)) || selectedSlot.locations[0]
      : null
  const activeRegistryLocation = selectedLocationKind === 'shelving'
    ? selectedShelvingLevel?.location || null
    : selectedZoneUsesDirectLocation
      ? selectedArklineRegistryLocation
      : selectedRegistryLocation
  const selectedArklineProduct = useMemo(() => {
    if (!selectedRegistryIsArkline) {
      return null
    }

    const selectedLabel = String(registryForm.itemName || '').trim().toUpperCase()
    const selectedSku = String(registryForm.skuId || '').trim().toUpperCase()

    return arklineProducts.find((product) => product.label === selectedLabel || product.sku === selectedLabel || product.sku === selectedSku) || null
  }, [arklineProducts, registryForm.itemName, registryForm.skuId, selectedRegistryIsArkline])
  const selectedSubLocation = subLocationSlots.find((slot) => slot.key === selectedSubLocationKey) || null
  const currentGoodsGroups = useMemo(() => {
    if (selectedZoneUsesDirectLocation) {
      const entries = selectedSlot?.entries || []

      return entries.length > 0
        ? [{
            key: selectedSlotCode || 'ARKLINE_SLOT',
            label: selectedSlotCode,
            entries: aggregateStorageDisplayEntries(entries),
            qty: entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
          }]
        : []
    }

    if (!selectedSlot) {
      return []
    }

    if (selectedSubLocationKey === SUBLOCATION_ALL_KEY) {
      return groupEntriesBySubLocation(selectedSlot.entries)
    }

    const entries = selectedSubLocation?.entries || []

    return entries.length > 0
      ? [{
          key: selectedSubLocationKey,
          label: getSubLocationLabel(selectedSubLocationKey),
          entries: aggregateStorageDisplayEntries(entries),
          qty: entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0),
        }]
      : []
  }, [selectedSlot, selectedSlotCode, selectedSubLocation, selectedSubLocationKey, selectedZoneUsesDirectLocation])
  const selectedSlotStorageIds = useMemo(
    () =>
      new Set(
        (selectedSlot?.entries || []).map((entry) =>
          String(entry.id)
        )
      ),
    [selectedSlot]
  )
  const historyRows = useMemo(() => {
    if (!selectedZone || !selectedSlotCode) {
      return []
    }

    return restockHistoryRows.filter((row) =>
      matchesHistoryRow(row, {
        selectedWarehouseKey: warehouse.key,
        selectedSlotCode,
        selectedSubLocationKey,
        selectedSlotStorageIds,
        storageEntryById,
      })
    )
  }, [
    restockHistoryRows,
    selectedSlotCode,
    selectedSlotStorageIds,
    selectedSubLocationKey,
    selectedZone,
    storageEntryById,
    warehouse.key,
  ])
  const movementScope = useMemo(() => {
    if (selectedLocationKind === 'shelving') {
      const locations = (selectedShelvingData?.locations || []).filter((location) =>
        selectedShelvingLevelKey === SUBLOCATION_ALL_KEY ||
        String(location.sub_location || '').trim().toUpperCase() === selectedShelvingLevelKey
      )
      const entries = (selectedShelvingData?.entries || []).filter((entry) =>
        selectedShelvingLevelKey === SUBLOCATION_ALL_KEY ||
        String(entry.location?.sub_location || '').trim().toUpperCase() === selectedShelvingLevelKey
      )
      return buildMovementScope(locations, entries)
    }

    const locations = (selectedSlot?.locations || []).filter((location) =>
      selectedZoneUsesDirectLocation || selectedSubLocationKey === SUBLOCATION_ALL_KEY ||
      getLocationSubLocationKey(location) === selectedSubLocationKey
    )
    const entries = (selectedSlot?.entries || []).filter((entry) =>
      selectedZoneUsesDirectLocation || selectedSubLocationKey === SUBLOCATION_ALL_KEY ||
      getEntrySubLocationKey(entry) === selectedSubLocationKey
    )
    return buildMovementScope(locations, entries)
  }, [selectedLocationKind, selectedShelvingData, selectedShelvingLevelKey, selectedSlot, selectedSubLocationKey, selectedZoneUsesDirectLocation])

  useEffect(() => {
    if (!isRackOpen || activePanel !== 'movement') return

    let cancelled = false
    setMovementLoading(true)
    setMovementError('')
    setMovementRows([])

    fetchLocationMovements(movementScope, movementDate)
      .then((rows) => {
        if (!cancelled) setMovementRows(rows)
      })
      .catch((loadError) => {
        if (!cancelled) setMovementError(loadError.message || 'Failed to load movements.')
      })
      .finally(() => {
        if (!cancelled) setMovementLoading(false)
      })

    return () => { cancelled = true }
  }, [activePanel, isRackOpen, movementDate, movementRefreshKey, movementScope])

  const warehouseRackCodes = useMemo(() => {
    const codes = new Set()

    rackLocations.forEach((location) => {
      if (getStorageType(location.location_type) !== 'PALLET' || !matchesWarehouse(location, warehouse.key)) {
        return
      }

      const code =
        warehouse.key === 'LV83' && isArklineLocation(location)
          ? getArklineRackNumber(location.location_code || location.location_name) || getLocationBaseCode(location.location_code || location.location_name)
          : getLocationBaseCode(location.location_code || location.location_name)

      if (code) {
        codes.add(code)
      }
    })

    if (codes.size === 0) {
      palletElements.forEach((element) => {
        if (element.code) {
          codes.add(normalizeLocationCode(element.code))
        }
      })
    }

    return Array.from(codes).sort((left, right) =>
      new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare(left, right)
    )
  }, [palletElements, rackLocations, warehouse.key])
  const assignedPalletCodes = useMemo(
    () =>
      new Set(
        palletElements
          .filter((element) => element.id !== selectedElementId)
          .map((element) => normalizeLocationCode(element.code))
          .filter(Boolean)
      ),
    [palletElements, selectedElementId]
  )
  const availablePalletCodes = useMemo(
    () => warehouseRackCodes.filter((code) => !assignedPalletCodes.has(normalizeLocationCode(code))),
    [assignedPalletCodes, warehouseRackCodes]
  )
  const warehouseShelvingCodes = useMemo(
    () => buildShelvingGroups(rackLocations).map((group) => group.code),
    [rackLocations]
  )
  const assignedShelvingCodes = useMemo(
    () =>
      new Set(
        shelvingElements
          .filter((element) => element.id !== selectedElementId)
          .map((element) => String(element.code || '').trim())
          .filter(Boolean)
      ),
    [selectedElementId, shelvingElements]
  )
  const availableShelvingCodes = useMemo(
    () => warehouseShelvingCodes.filter((code) => !assignedShelvingCodes.has(code)),
    [assignedShelvingCodes, warehouseShelvingCodes]
  )

  function getCanvasPoint(event) {
    const rect = canvasRef.current?.getBoundingClientRect()

    if (!rect) {
      return { x: 0, y: 0 }
    }

    return {
      x: clampNumber(((event.clientX - rect.left) / rect.width) * 100, 0, 100),
      y: clampNumber(((event.clientY - rect.top) / rect.height) * 100, 0, 100),
    }
  }

  function updateWarehouseElements(updater) {
    setLayoutStatus('')
    setMapLayouts((prev) => {
      const currentElements = prev[warehouse.key]?.elements || defaultMapLayouts[warehouse.key]?.elements || []
      const nextElements = typeof updater === 'function' ? updater(currentElements.map(normalizeSavedElement)) : updater

      return {
        ...prev,
        [warehouse.key]: {
          elements: nextElements.map(normalizeSavedElement),
        },
      }
    })
  }

  function updateSelectedElement(patch) {
    if (!selectedElement) {
      return
    }

    updateWarehouseElements((elements) =>
      elements.map((element) =>
        element.id === selectedElement.id
          ? {
              ...element,
              ...patch,
            }
          : element
      )
    )
  }

  function deleteSelectedElement() {
    if (!selectedElementId) {
      return
    }

    updateWarehouseElements((elements) => elements.filter((element) => element.id !== selectedElementId))
    setSelectedElementId('')
  }

  function reorderSelectedElement(action) {
    if (!selectedElementId) {
      return
    }

    updateWarehouseElements((elements) => {
      const currentIndex = elements.findIndex((element) => element.id === selectedElementId)

      if (currentIndex < 0) {
        return elements
      }

      const nextElements = [...elements]
      const [selected] = nextElements.splice(currentIndex, 1)
      let nextIndex = currentIndex

      if (action === 'back') {
        nextIndex = 0
      } else if (action === 'backward') {
        nextIndex = Math.max(0, currentIndex - 1)
      } else if (action === 'forward') {
        nextIndex = Math.min(nextElements.length, currentIndex + 1)
      } else if (action === 'front') {
        nextIndex = nextElements.length
      }

      nextElements.splice(nextIndex, 0, selected)
      return nextElements
    })
  }

  async function handleSaveLayout() {
    if (layoutSaving || layoutLoading) {
      return
    }

    const nextLayouts = {
      ...defaultMapLayouts,
      ...mapLayouts,
      [warehouse.key]: {
        elements: (mapLayouts[warehouse.key]?.elements || defaultMapLayouts[warehouse.key]?.elements || [])
          .map(normalizeSavedElement),
      },
    }

    setLayoutSaving(true)
    setLayoutStatus('Saving layout...')

    try {
      const updatedBy = await getCurrentUserEmail()
      const { data, error: saveError } = await supabase
        .from(WAREHOUSE_MAP_LAYOUT_TABLE)
        .upsert(
          {
            warehouse_key: warehouse.key,
            elements: nextLayouts[warehouse.key].elements,
            updated_by: updatedBy,
          },
          { onConflict: 'warehouse_key' }
        )
        .select('warehouse_key')
        .single()

      if (saveError) {
        throw saveError
      }
      if (data?.warehouse_key !== warehouse.key) {
        throw new Error('The saved warehouse could not be verified.')
      }

      setMapLayouts(nextLayouts)
      try {
        window.localStorage.setItem(MAP_BUILDER_STORAGE_KEY, JSON.stringify(nextLayouts))
      } catch {
        // Shared layout is already saved; the browser cache is optional.
      }
      setLayoutStatus('Layout saved for all users.')
    } catch (saveError) {
      const missingTable = saveError?.code === '42P01' || saveError?.code === 'PGRST205'
      setLayoutStatus(
        missingTable
          ? 'Shared map storage is not set up yet. Run supabase/warehouse_map_layouts.sql.'
          : 'Layout could not be saved to the shared map: ' + (saveError?.message || 'Unknown error') + '.'
      )
    } finally {
      setLayoutSaving(false)
    }
  }
  function handleResetLayout() {
    updateWarehouseElements(defaultMapLayouts[warehouse.key]?.elements || [])
    setSelectedElementId('')
    setLayoutStatus('Layout reset for this warehouse. Save to keep the reset.')
  }

  function handleToolDragStart(event, type) {
    event.dataTransfer.setData('application/warehouse-map-tool', type)
    event.dataTransfer.effectAllowed = 'copy'
  }

  function handleCanvasDrop(event) {
    if (!editMode) {
      return
    }

    event.preventDefault()

    const type = event.dataTransfer.getData('application/warehouse-map-tool')

    if (!type || !TOOL_DEFAULTS[type]) {
      return
    }

    const point = getCanvasPoint(event)
    const assignedCode =
      type === 'pallet'
        ? availablePalletCodes[0] || ''
        : type === 'shelving'
          ? availableShelvingCodes[0] || ''
          : ''
    const nextElement = createDroppedElement(type, point.x, point.y, assignedCode)

    updateWarehouseElements((elements) => [...elements, nextElement])
    setSelectedElementId(nextElement.id)
  }

  function startElementMove(event, element) {
    if (!editMode) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    setSelectedElementId(element.id)
    interactionRef.current = {
      mode: 'move',
      id: element.id,
      startX: event.clientX,
      startY: event.clientY,
      original: { ...element },
    }
  }

  function startElementResize(event, element, handle = 'se') {
    if (!editMode) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    setSelectedElementId(element.id)
    interactionRef.current = {
      mode: 'resize',
      id: element.id,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      original: { ...element },
    }
  }

  function renderResizeHandles(element) {
    if (!editMode || selectedElementId !== element.id) {
      return null
    }

    return ['nw', 'ne', 'sw', 'se'].map((handle) => (
      <span
        key={handle}
        className={`${styles.resizeHandle} ${styles[`resizeHandle${handle.toUpperCase()}`] || ''}`.trim()}
        onPointerDown={(event) => startElementResize(event, element, handle)}
      />
    ))
  }

  useEffect(() => {
    function handlePointerMove(event) {
      const interaction = interactionRef.current
      const rect = canvasRef.current?.getBoundingClientRect()

      if (!interaction || !rect) {
        return
      }

      const deltaX = ((event.clientX - interaction.startX) / rect.width) * 100
      const deltaY = ((event.clientY - interaction.startY) / rect.height) * 100

      updateWarehouseElements((elements) =>
        elements.map((element) => {
          if (element.id !== interaction.id) {
            return element
          }

          if (interaction.mode === 'move') {
            return {
              ...element,
              x: clampNumber(snapValue(interaction.original.x + deltaX), 0, 100 - element.w),
              y: clampNumber(snapValue(interaction.original.y + deltaY), 0, 100 - element.h),
            }
          }

          const nextElement = { ...element }
          const handle = interaction.handle || 'se'

          if (handle.includes('e')) {
            nextElement.w = clampNumber(
              snapValue(interaction.original.w + deltaX),
              MIN_ELEMENT_SIZE,
              100 - interaction.original.x
            )
          }

          if (handle.includes('s')) {
            nextElement.h = clampNumber(
              snapValue(interaction.original.h + deltaY),
              MIN_ELEMENT_SIZE,
              100 - interaction.original.y
            )
          }

          if (handle.includes('w')) {
            const nextX = clampNumber(
              snapValue(interaction.original.x + deltaX),
              0,
              interaction.original.x + interaction.original.w - MIN_ELEMENT_SIZE
            )

            nextElement.x = nextX
            nextElement.w = clampNumber(
              snapValue(interaction.original.w + (interaction.original.x - nextX)),
              MIN_ELEMENT_SIZE,
              100 - nextX
            )
          }

          if (handle.includes('n')) {
            const nextY = clampNumber(
              snapValue(interaction.original.y + deltaY),
              0,
              interaction.original.y + interaction.original.h - MIN_ELEMENT_SIZE
            )

            nextElement.y = nextY
            nextElement.h = clampNumber(
              snapValue(interaction.original.h + (interaction.original.y - nextY)),
              MIN_ELEMENT_SIZE,
              100 - nextY
            )
          }

          return nextElement
        })
      )
    }

    function handlePointerUp() {
      interactionRef.current = null
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
    }
  })

  useEffect(() => {
    function handleKeyDown(event) {
      if (!editMode || event.key !== 'Delete') {
        return
      }

      const activeElement = document.activeElement
      const activeTag = activeElement?.tagName?.toLowerCase()

      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
        return
      }

      deleteSelectedElement()
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  })

  useEffect(() => {
    const selectedExists =
      selectedLocationKind === 'shelving'
        ? assignedShelvingElements.some((element) => element.code === selectedZoneCode)
        : assignedPalletElements.some((element) => element.code === selectedZoneCode)

    if (selectedZoneCode && !selectedExists) {
      setSelectedZoneCode('')
      setIsRackOpen(false)
      setSelectedSlotKey('')
      setSelectedSubLocationKey(SUBLOCATION_ALL_KEY)
      setSelectedShelvingLevelKey(SUBLOCATION_ALL_KEY)
    }
  }, [assignedPalletElements, assignedShelvingElements, selectedLocationKind, selectedZoneCode])

  useEffect(() => {
    if (!isRackOpen || !selectedZone) {
      return
    }

    if (selectedSlotKey && rackSlots.some((slot) => slot.key === selectedSlotKey)) {
      return
    }

    const firstOccupiedSlot = rackSlots.find((slot) => slot.entries.length > 0)
    setSelectedSlotKey(firstOccupiedSlot?.key || rackSlots[0]?.key || '')
  }, [isRackOpen, rackSlots, selectedSlotKey, selectedZone])

  useEffect(() => {
    setRegistryError('')
    setRegistrySuccess('')
    setRegistryForm({
      subLocationKey: '',
      skuId: '',
      itemName: '',
      size: '',
      qty: '1',
      notes: '',
    })
  }, [selectedSlotCode, selectedZoneCode, selectedLocationKind])

  function handleWarehouseSelect(warehouseKey) {
    if (!WAREHOUSES[warehouseKey]) {
      return
    }
    setSelectedWarehouseKey(warehouseKey)
    try {
      window.localStorage.setItem(MAP_BUILDER_WAREHOUSE_KEY, warehouseKey)
    } catch {
      // Navigation still works if browser storage is unavailable.
    }
    setSelectedZoneCode('')
    setSelectedLocationKind('pallet')
    setIsRackOpen(false)
    setSelectedSlotKey('')
    setSelectedSubLocationKey(SUBLOCATION_ALL_KEY)
    setSelectedShelvingLevelKey(SUBLOCATION_ALL_KEY)
    setActivePanel('current')
  }

  function handleWarehouseStep(direction) {
    const nextIndex = selectedWarehouseIndex + direction

    if (nextIndex < 0 || nextIndex >= WAREHOUSE_ORDER.length) {
      return
    }

    handleWarehouseSelect(WAREHOUSE_ORDER[nextIndex])
  }

  function handleZoneSelect(zoneCode) {
    const zone = assignedPalletElements.find((element) => element.code === zoneCode) || null
    const zoneData = zoneDataByCode.get(zoneCode) || { locations: [], entries: [] }
    const nextRackSlots = buildRackSlots(zoneData, zone, warehouse.key)
    const firstOccupiedSlot = nextRackSlots.find((slot) => slot.entries.length > 0)

    setSelectedZoneCode(zoneCode)
    setSelectedLocationKind('pallet')
    setIsRackOpen(true)
    setSelectedSlotKey(firstOccupiedSlot?.key || nextRackSlots[0]?.key || '')
    setSelectedSubLocationKey(SUBLOCATION_ALL_KEY)
    setSelectedShelvingLevelKey(SUBLOCATION_ALL_KEY)
    setActivePanel('current')
  }

  function handleShelvingSelect(shelvingCode) {
    setSelectedZoneCode(shelvingCode)
    setSelectedLocationKind('shelving')
    setIsRackOpen(true)
    setSelectedSlotKey('')
    setSelectedSubLocationKey(SUBLOCATION_ALL_KEY)
    setSelectedShelvingLevelKey(SUBLOCATION_ALL_KEY)
    setActivePanel('current')
  }

  function handleSlotSelect(slotKey, subLocationKey = SUBLOCATION_ALL_KEY) {
    setSelectedSlotKey(slotKey)
    setSelectedSubLocationKey(subLocationKey)
    setActivePanel('current')
  }

  function handleRegistryInputChange(event) {
    const { name, value } = event.target

    if (name === 'qty') {
      const numericValue = value.replace(/\D/g, '')
      setRegistryForm((prev) => ({
        ...prev,
        qty: numericValue || '',
      }))
      return
    }

    if (name === 'skuId') {
      setRegistryForm((prev) => ({
        ...prev,
        skuId: value.toUpperCase(),
      }))
      return
    }

    if (name === 'itemName' && selectedRegistryIsArkline) {
      const nextItemName = value.toUpperCase()
      const matchedProduct = arklineProducts.find((product) => product.label === nextItemName || product.sku === nextItemName)

      setRegistryForm((prev) => ({
        ...prev,
        itemName: nextItemName,
        skuId: matchedProduct?.sku || '',
      }))
      return
    }

    setRegistryForm((prev) => ({
      ...prev,
      [name]:
        name === 'itemName'
          ? value.toUpperCase()
          : name === 'size'
            ? normalizeSizeValue(value)
            : value,
    }))
  }

  function handleRegistryArklineProductSelect(label) {
    const product = arklineProducts.find((item) => item.label === label)
    if (!product) return
    setRegistryForm((prev) => ({ ...prev, itemName: product.label, skuId: product.sku }))
  }

  async function handleRegistrySubmit(event) {
    event.preventDefault()

    if (!canUseRegistry) return

    setRegistrySaving(true)
    setRegistryError('')
    setRegistrySuccess('')

    if (!activeRegistryLocation) {
      setRegistryError(
        selectedLocationKind === 'shelving'
          ? 'Please choose a shelving level first.'
          : selectedZoneUsesDirectLocation
            ? 'No mapped ARKLINE rack position found for this slot.'
            : 'Please choose a K position first.'
      )
      setRegistrySaving(false)
      return
    }

    if (!registryForm.itemName.trim()) {
      setRegistryError('Item name is required.')
      setRegistrySaving(false)
      return
    }

    if (selectedRegistryIsArkline && !selectedArklineProduct) {
      setRegistryError('Please choose an active ARKLINE product from the list.')
      setRegistrySaving(false)
      return
    }

    if (selectedRegistryIsArkline && !ARKLINE_REGISTRY_SIZES.includes(normalizeSizeValue(registryForm.size))) {
      setRegistryError('Please choose an ARKLINE size from XS, S, M, L, XL, or XXL.')
      setRegistrySaving(false)
      return
    }

    const rawItemName = selectedRegistryIsArkline
      ? selectedArklineProduct?.productName || selectedArklineProduct?.label || ''
      : registryForm.itemName.trim()
    const parsedItem = splitSkuItemName(rawItemName)
    const itemSku = String(
      selectedRegistryIsArkline ? selectedArklineProduct?.sku || '' : registryForm.skuId || ''
    ).trim().toUpperCase() || parsedItem.skuId

    const payload = {
      rack_location_id: activeRegistryLocation.id,
      sku_id: itemSku || null,
      item_name: parsedItem.itemName,
      size: normalizeSizeValue(registryForm.size) || null,
      qty: Number(registryForm.qty || 0),
      notes: registryForm.notes.trim() || null,
      updated_by: await getCurrentUserEmail(),
    }

    const { data: insertedRows, error: insertError } = await supabase
      .from('warehouse_storage')
      .insert([payload])
      .select(WAREHOUSE_STORAGE_SELECT_COLUMNS)

    if (insertError) {
      setRegistryError(insertError.message)
      setRegistrySaving(false)
      return
    }

    setStorageEntries((currentRows) => mergeWarehouseStorageRows(currentRows, insertedRows || []))
    setRegistrySuccess('Item stored successfully.')
    setRegistryForm((prev) => ({
      ...prev,
      skuId: '',
      itemName: '',
      size: '',
      qty: '1',
      notes: '',
    }))
    setRegistrySaving(false)
  }

  return (
    <div className={styles.page}>
      {error ? <p className={styles.errorBanner}>{error}</p> : null}

      <section className={styles.workspace}>
        <div className={styles.mapPanel}>
            <div className={styles.panelHeader}>
              <div>
                <div className={styles.warehouseNavigator} aria-label="Choose warehouse">
                <button
                  type="button"
                  className={styles.warehouseArrow}
                  onClick={() => handleWarehouseStep(-1)}
                  disabled={!canGoPreviousWarehouse}
                  aria-label="Previous warehouse"
                >
                  &lt;
                </button>
                <div className={styles.warehouseTitleBlock}>
                  <h2 className={styles.sectionTitle}>{warehouse.title}</h2>
                  <p className={styles.warehouseTotalQty}>Total Qty: {formatNumber(selectedWarehouseTotalQty)}</p>
                </div>
                <button
                  type="button"
                  className={styles.warehouseArrow}
                  onClick={() => handleWarehouseStep(1)}
                  disabled={!canGoNextWarehouse}
                  aria-label="Next warehouse"
                >
                  &gt;
                </button>
                </div>
                <p className={styles.sectionSubtitle}>Click the numbered pallet or rack area to inspect it.</p>
              </div>
              <div className={styles.mapPanelActions}>
                <Link href="/dashboard/storage/overview" className={styles.secondaryButton}>
                  Back to Storage Location
                </Link>
                {canEditMap ? (
                  <div className={styles.builderActions}>
                    <button
                      type="button"
                      className={editMode ? styles.primaryBuilderButton : styles.secondaryButton}
                      onClick={() => {
                        setEditMode((current) => !current)
                        setSelectedElementId('')
                      }}
                      disabled={layoutLoading}
                    >
                      {layoutLoading ? 'Loading map...' : editMode ? 'View Map' : 'Edit Map'}
                    </button>
                    {editMode ? (
                      <>
                        <button
                          type="button"
                          className={styles.primaryBuilderButton}
                          onClick={handleSaveLayout}
                          disabled={layoutSaving || layoutLoading}
                        >
                          {layoutSaving ? 'Saving...' : 'Save Layout'}
                        </button>
                        <button type="button" className={styles.secondaryButton} onClick={handleResetLayout}>
                          Reset
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
                <div className={styles.legend} aria-label="Map legend">
                  <span><i className={styles.legendEmpty} /> Empty</span>
                  <span><i className={styles.legendOccupied} /> Occupied</span>
                  <span><i className={styles.legendSelected} /> Selected</span>
                </div>
              </div>
          </div>

          <div className={styles.mapScroll}>
            <div
              ref={canvasRef}
              className={`${styles.mapCanvas} ${warehouse.image ? styles.mapCanvasImage : ''} ${editMode ? styles.mapCanvasEditing : ''}`.trim()}
              style={{
                ...(warehouse.image ? { '--map-image': `url(${warehouse.image})` } : {}),
                aspectRatio: warehouse.mapRatio,
              }}
              onDragOver={(event) => {
                if (editMode) {
                  event.preventDefault()
                }
              }}
              onDrop={handleCanvasDrop}
              onPointerDown={() => {
                if (editMode) {
                  setSelectedElementId('')
                }
              }}
            >
              {!warehouse.image
                ? wallElements.map((wall) => (
                    <span
                      key={wall.id}
                      className={`${styles.mapWall} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === wall.id ? styles.mapEditableElementSelected : ''}`.trim()}
                      style={getElementPositionStyle(wall)}
                      onPointerDown={(event) => startElementMove(event, wall)}
                    >
                      {renderResizeHandles(wall)}
                    </span>
                  ))
                : null}
              {!warehouse.image
                ? boxElements.map((area) => (
                    <span
                      key={area.id}
                      className={`${styles.mapArea} ${styles[`area${area.tone?.[0]?.toUpperCase()}${area.tone?.slice(1)}`] || ''} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === area.id ? styles.mapEditableElementSelected : ''}`.trim()}
                      style={getElementPositionStyle(area)}
                      onPointerDown={(event) => startElementMove(event, area)}
                    >
                      {area.label}
                      {renderResizeHandles(area)}
                    </span>
                  ))
                : null}
              {!warehouse.image
                ? navArrowElements.map((arrow) => (
                    <button
                      key={arrow.id}
                      type="button"
                      className={`${styles.mapDirection} ${styles[`mapDirection${arrow.direction[0].toUpperCase()}${arrow.direction.slice(1)}`] || ''} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === arrow.id ? styles.mapEditableElementSelected : ''}`.trim()}
                      style={getElementPositionStyle(arrow)}
                      onPointerDown={(event) => editMode && startElementMove(event, arrow)}
                      onClick={(event) => {
                        if (editMode) {
                          event.preventDefault()
                          setSelectedElementId(arrow.id)
                          return
                        }

                        handleWarehouseSelect(arrow.targetWarehouseKey)
                      }}
                      aria-label={arrow.label}
                    >
                      {arrow.direction === 'left' ? <span aria-hidden="true">&lt;</span> : null}
                      {arrow.label}
                      {arrow.direction === 'right' ? <span aria-hidden="true">&gt;</span> : null}
                      {renderResizeHandles(arrow)}
                    </button>
                  ))
                : null}
              {lineElements.map((line) => (
                <span
                  key={line.id}
                  className={`${styles.mapEditorLine} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === line.id ? styles.mapEditableElementSelected : ''}`.trim()}
                  style={getElementPositionStyle(line)}
                  onPointerDown={(event) => startElementMove(event, line)}
                >
                  {renderResizeHandles(line)}
                </span>
              ))}
              {flowArrowElements.map((arrow) => (
                <span
                  key={arrow.id}
                  className={`${styles.mapEditorFlowArrow} ${styles[`mapEditorFlowArrow${arrow.direction?.[0]?.toUpperCase()}${arrow.direction?.slice(1)}`] || ''} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === arrow.id ? styles.mapEditableElementSelected : ''}`.trim()}
                  style={getElementPositionStyle(arrow)}
                  onPointerDown={(event) => startElementMove(event, arrow)}
                >
                  <span>{arrow.label}</span>
                  {renderResizeHandles(arrow)}
                </span>
              ))}
              {textElements.map((text) => (
                <span
                  key={text.id}
                  className={`${styles.mapEditorText} ${editMode ? styles.mapEditableElement : ''} ${selectedElementId === text.id ? styles.mapEditableElementSelected : ''}`.trim()}
                  style={getElementPositionStyle(text)}
                  onPointerDown={(event) => startElementMove(event, text)}
                >
                  {text.label}
                  {renderResizeHandles(text)}
                </span>
              ))}
              {(editMode ? shelvingElements : shelvingElements.filter((element) => element.code || element.plannedCode)).map((shelving) => {
                const shelvingData = shelvingDataByCode.get(shelving.code) || {
                  locations: [],
                  entries: [],
                  totalQty: 0,
                  itemCount: 0,
                }
                const isSelected = selectedLocationKind === 'shelving' && selectedZoneCode === shelving.code
                const isElementSelected = editMode && selectedElementId === shelving.id
                const shelvingLabel = getShelvingLabel(shelving, warehouse.key)
                const shelvingPrefix =
                  (warehouse.key === 'LV87' && /^O\d/i.test(shelvingLabel)) ||
                  (warehouse.key === 'LV83' && /^A\d/i.test(shelvingLabel))
                    ? shelvingLabel[0]
                    : ''

                return (
                  <button
                    key={shelving.id}
                    type="button"
                    className={`${styles.mapShelving} ${!shelving.code && shelving.plannedCode ? styles.mapShelvingPlanned : ''} ${shelvingData.entries.length > 0 ? styles.mapShelvingOccupied : ''} ${isSelected ? styles.mapShelvingSelected : ''} ${editMode ? styles.mapEditableElement : ''} ${isElementSelected ? styles.mapEditableElementSelected : ''}`.trim()}
                    style={getElementPositionStyle(shelving)}
                    disabled={!editMode && !shelving.code}
                    onPointerDown={(event) => editMode && startElementMove(event, shelving)}
                    onClick={(event) => {
                      if (editMode) {
                        event.preventDefault()
                        setSelectedElementId(shelving.id)
                        return
                      }

                      handleShelvingSelect(shelving.code)
                    }}
                    aria-pressed={editMode ? isElementSelected : isSelected}
                    aria-label={`${warehouse.title} shelving ${shelving.code || shelving.plannedCode || 'unassigned'}${!shelving.code ? ', unassigned' : ''}, ${shelvingData.entries.length > 0 ? 'occupied' : 'empty'}`}
                  >
                    <span className={`${styles.shelvingNumber} ${warehouse.key === 'LV83' && shelvingPrefix ? styles.shelvingNumberWide : ''}`.trim()}>
                      {shelvingPrefix ? (
                        <>
                          <span className={styles.shelvingNumberPrefix}>{shelvingPrefix}</span>
                          {shelvingLabel.slice(1)}
                        </>
                      ) : shelvingLabel}
                    </span>
                    {renderResizeHandles(shelving)}
                  </button>
                )
              })}
              {(editMode ? palletElements : assignedPalletElements).map((zone) => {
                const zoneData = zoneDataByCode.get(zone.code) || {
                  locations: [],
                  entries: [],
                  totalQty: 0,
                  itemCount: 0,
                }
                const isSelected = selectedZoneCode === zone.code
                const isElementSelected = editMode && selectedElementId === zone.id
                const zoneLabel = zone.label || getZoneDisplayCode(zone, warehouse.key) || 'Unassigned'

                return (
                  <button
                    key={zone.id}
                    type="button"
                    className={`${getZoneClassName(zone, zoneData, isSelected)} ${editMode ? styles.mapEditableElement : ''} ${isElementSelected ? styles.mapEditableElementSelected : ''}`.trim()}
                    style={getElementPositionStyle(zone)}
                    onPointerDown={(event) => editMode && startElementMove(event, zone)}
                    onClick={(event) => {
                      if (editMode) {
                        event.preventDefault()
                        setSelectedElementId(zone.id)
                        return
                      }

                      handleZoneSelect(zone.code)
                    }}
                    aria-pressed={editMode ? isElementSelected : isSelected}
                    aria-label={`${warehouse.title} rack ${zoneLabel}, ${zoneData.entries.length > 0 ? 'occupied' : 'empty'}`}
                  >
                    <span className={styles.zoneNumber}>
                      <WarehouseCodeLabel value={zoneLabel} />
                    </span>
                    {zoneData.entries.length > 0 ? (
                      <span className={styles.zoneQty}>{formatNumber(zoneData.totalQty)}</span>
                    ) : null}
                    {renderResizeHandles(zone)}
                  </button>
                )
              })}
            </div>
          </div>

          {loading ? <p className={styles.loadingText}>Loading live storage occupancy...</p> : null}
          {layoutStatus ? <p className={styles.layoutStatus}>{layoutStatus}</p> : null}
        </div>

        <aside className={styles.detailPanel}>
          {editMode ? (
            <div className={styles.editorPanel}>
              <div>
                <p className={styles.eyebrow}>Map Builder</p>
                <h3>Drag symbols onto {warehouse.key}</h3>
              </div>

              <div className={styles.toolGrid} aria-label="Map builder tools">
                {EDITOR_TOOLS.map((tool) => (
                  <button
                    key={tool.type}
                    type="button"
                    draggable
                    className={styles.toolButton}
                    onDragStart={(event) => handleToolDragStart(event, tool.type)}
                  >
                    <span className={`${styles.toolIcon} ${styles[`toolIcon${tool.type[0].toUpperCase()}${tool.type.slice(1)}`] || ''}`} />
                    {tool.label}
                  </button>
                ))}
              </div>

              <div className={styles.editorHint}>
                Drag to place. Select an element to move, resize, assign, or delete it.
              </div>

              <div className={styles.inspectorPanel}>
                <div className={styles.inspectorHeader}>
                  <h3>Selected Element</h3>
                  {selectedElement ? (
                    <button type="button" className={styles.deleteButton} onClick={deleteSelectedElement}>
                      Delete
                    </button>
                  ) : null}
                </div>

                {!selectedElement ? (
                  <p className={styles.inspectorEmpty}>No element selected.</p>
                ) : (
                  <div className={styles.inspectorFields}>
                    <div className={styles.layerControls} aria-label="Layer order controls">
                      <button type="button" onClick={() => reorderSelectedElement('back')}>
                        Send to Back
                      </button>
                      <button type="button" onClick={() => reorderSelectedElement('backward')}>
                        Move Backward
                      </button>
                      <button type="button" onClick={() => reorderSelectedElement('forward')}>
                        Move Forward
                      </button>
                      <button type="button" onClick={() => reorderSelectedElement('front')}>
                        Bring to Front
                      </button>
                    </div>

                    <label>
                      <span>Type</span>
                      <input value={selectedElement.type} readOnly />
                    </label>

                    {selectedElement.type === 'pallet' ? (
                      <label>
                        <span>Rack / Pallet Number</span>
                        <select
                          value={selectedElement.code || ''}
                          onChange={(event) => updateSelectedElement({ code: event.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {selectedElement.code ? (
                            <option value={selectedElement.code}>{selectedElement.code}</option>
                          ) : null}
                          {availablePalletCodes
                            .filter((code) => code !== selectedElement.code)
                            .map((code) => (
                              <option key={code} value={code}>
                                {code}
                              </option>
                            ))}
                        </select>
                      </label>
                    ) : null}

                    {selectedElement.type === 'shelving' ? (
                      <label>
                        <span>Shelving Location</span>
                        <select
                          value={selectedElement.code || ''}
                          onChange={(event) => updateSelectedElement({ code: event.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {selectedElement.code ? (
                            <option value={selectedElement.code}>{selectedElement.code}</option>
                          ) : null}
                          {availableShelvingCodes
                            .filter((code) => code !== selectedElement.code)
                            .map((code) => (
                              <option key={code} value={code}>
                                {code}
                              </option>
                            ))}
                        </select>
                      </label>
                    ) : null}

                    {['box', 'text', 'arrow', 'nav-arrow'].includes(selectedElement.type) ? (
                      <label>
                        <span>Label</span>
                        <input
                          value={selectedElement.label || ''}
                          onChange={(event) => updateSelectedElement({ label: event.target.value })}
                        />
                      </label>
                    ) : null}

                    {selectedElement.type === 'arrow' ? (
                      <label>
                        <span>Direction</span>
                        <select
                          value={selectedElement.direction || 'right'}
                          onChange={(event) => updateSelectedElement({ direction: event.target.value })}
                        >
                          <option value="right">Right</option>
                          <option value="left">Left</option>
                        </select>
                      </label>
                    ) : null}

                    <div className={styles.inspectorGrid}>
                      <label>
                        <span>X</span>
                        <input
                          type="number"
                          value={selectedElement.x}
                          onChange={(event) => updateSelectedElement({ x: clampNumber(Number(event.target.value || 0), 0, 100) })}
                        />
                      </label>
                      <label>
                        <span>Y</span>
                        <input
                          type="number"
                          value={selectedElement.y}
                          onChange={(event) => updateSelectedElement({ y: clampNumber(Number(event.target.value || 0), 0, 100) })}
                        />
                      </label>
                      <label>
                        <span>W</span>
                        <input
                          type="number"
                          value={selectedElement.w}
                          onChange={(event) => updateSelectedElement({ w: clampNumber(Number(event.target.value || MIN_ELEMENT_SIZE), MIN_ELEMENT_SIZE, 100) })}
                        />
                      </label>
                      <label>
                        <span>H</span>
                        <input
                          type="number"
                          value={selectedElement.h}
                          onChange={(event) => updateSelectedElement({ h: clampNumber(Number(event.target.value || MIN_ELEMENT_SIZE), MIN_ELEMENT_SIZE, 100) })}
                        />
                      </label>
                    </div>

                    <label>
                      <span>Rotation</span>
                      <input
                        type="number"
                        value={selectedElement.rotation || 0}
                        onChange={(event) => updateSelectedElement({ rotation: Number(event.target.value || 0) })}
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          ) : selectedLocationKind === 'shelving' && selectedShelving && selectedShelvingData ? (
            <div className={styles.rackSection}>
              <div className={styles.rackHeader}>
                <div>
                  <p className={styles.eyebrow}>Shelving View</p>
                  <h3>{warehouse.key} / {selectedShelving.code}</h3>
                  <p>
                    {selectedShelvingData.locations.length} level(s), {formatNumber(selectedShelvingData.totalQty)} item qty.
                  </p>
                </div>
                <button
                  type="button"
                  className={`${styles.subLocationAllButton} ${selectedShelvingLevelKey === SUBLOCATION_ALL_KEY ? styles.subLocationAllButtonActive : ''}`.trim()}
                  onClick={() => setSelectedShelvingLevelKey(SUBLOCATION_ALL_KEY)}
                  aria-pressed={selectedShelvingLevelKey === SUBLOCATION_ALL_KEY}
                >
                  All Levels
                </button>
              </div>

              <div className={styles.shelvingFrame} aria-label={`Shelving layout for ${selectedShelving.code}`}>
                <span className={styles.shelvingPostLeft} />
                <span className={styles.shelvingPostRight} />
                <div className={styles.shelvingLevelGrid}>
                  {selectedShelvingLevels.length > 0 ? (
                    selectedShelvingLevels.map((level) => {
                        const isSelected = selectedShelvingLevelKey === level.key
                        const isOccupied = level.entries.length > 0

                        return (
                          <button
                            key={level.key}
                            type="button"
                            className={`${styles.shelvingLevel} ${isOccupied ? styles.shelvingLevelOccupied : ''} ${isSelected ? styles.shelvingLevelSelected : ''}`.trim()}
                            onClick={() => setSelectedShelvingLevelKey(level.key)}
                            aria-pressed={isSelected}
                          >
                            <span>Level {level.key}</span>
                            <strong>{isOccupied ? `${formatNumber(level.qty)} qty` : 'Empty'}</strong>
                          </button>
                        )
                      })
                  ) : (
                    <p className={styles.subLocationEmptyText}>No shelving levels mapped.</p>
                  )}
                </div>
              </div>

              <div className={styles.segmentedControl} aria-label="Shelving detail mode">
                <button
                  type="button"
                  className={activePanel === 'current' ? styles.segmentActive : ''}
                  onClick={() => setActivePanel('current')}
                >
                  Current Goods
                </button>
                <button
                  type="button"
                  className={activePanel === 'movement' ? styles.segmentActive : ''}
                  onClick={() => setActivePanel('movement')}
                >
                  Movement
                </button>
                {canUseRegistry ? (
                  <button
                    type="button"
                    className={activePanel === 'registry' ? styles.segmentActive : ''}
                    onClick={() => setActivePanel('registry')}
                  >
                    Registry Storage
                  </button>
                ) : null}
              </div>

              {activePanel === 'current' ? <div className={styles.storageList}>
                {shelvingGoodsGroups.length === 0 ? (
                  <div className={styles.emptyState}>
                    <p>
                      No current goods recorded for {selectedShelvingLevelKey === SUBLOCATION_ALL_KEY ? selectedShelving.code : `Level ${selectedShelvingLevelKey}`}.
                    </p>
                  </div>
                ) : (
                  shelvingGoodsGroups.map((group) => (
                    <section key={group.key} className={styles.storageGroup}>
                      <div className={styles.storageGroupHeader}>
                        <span>{group.label}</span>
                        <strong>{formatNumber(group.qty)} qty</strong>
                      </div>
                      <div className={styles.storageGroupRows}>
                        {group.entries.map((entry) => (
                          <article key={entry.id} className={styles.storageRow}>
                            <div>
                              <h4>{getStorageItemDisplayName(entry)}</h4>
                              <p>{entry.size || 'No size'} / {entry.notes || 'No notes'}</p>
                            </div>
                            <strong>{formatNumber(entry.qty)}</strong>
                          </article>
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </div> : null}

              {activePanel === 'movement' ? (
                <MovementPanel
                  rows={movementRows}
                  loading={movementLoading}
                  error={movementError}
                  selectedDate={movementDate}
                  onDateChange={(date) => { setMovementLoading(true); setMovementDate(date) }}
                  onRefresh={() => setMovementRefreshKey((key) => key + 1)}
                  userProfilesByEmail={userProfilesByEmail}
                />
              ) : null}

              {activePanel === 'registry' && canUseRegistry ? (
                <form className={styles.registryForm} onSubmit={handleRegistrySubmit}>
                  <div className={styles.registryHeader}>
                    <div>
                      <h3>Registry Storage</h3>
                      <p>{warehouse.key} / {selectedShelving.code}</p>
                    </div>
                    <span>{selectedShelvingLevels.length} level(s)</span>
                  </div>

                  <div className={styles.registryGrid}>
                    <label className={styles.registryField}>
                      <span>Level</span>
                      <select
                        value={selectedShelvingLevelKey === SUBLOCATION_ALL_KEY ? '' : selectedShelvingLevelKey}
                        onChange={(event) => setSelectedShelvingLevelKey(event.target.value || SUBLOCATION_ALL_KEY)}
                        required
                      >
                        <option value="">Select level</option>
                        {selectedShelvingLevels.map((level) => (
                          <option key={level.key} value={level.key}>{level.key}</option>
                        ))}
                      </select>
                    </label>
                    <label className={styles.registryField}>
                      <span>Qty</span>
                      <input
                        name="qty"
                        value={registryForm.qty}
                        onChange={handleRegistryInputChange}
                        inputMode="numeric"
                        placeholder="1"
                        required
                      />
                    </label>
                  </div>

                  {selectedRegistryIsArkline ? (
                    <RegistryTypeaheadField
                      id="warehouse-map-shelving-arkline-products"
                      label="Item Name"
                      name="itemName"
                      value={registryForm.itemName}
                      options={arklineProducts.map((product) => product.label)}
                      onChange={handleRegistryInputChange}
                      onSelect={handleRegistryArklineProductSelect}
                      placeholder="Type or select ARKLINE product"
                      emptyText="No active ARKLINE product found."
                      required
                      wide
                    />
                  ) : (
                    <label className={styles.registryField}>
                      <span>Item Name</span>
                      <input name="itemName" value={registryForm.itemName} onChange={handleRegistryInputChange} placeholder="ITEM NAME" required />
                    </label>
                  )}

                  <label className={styles.registryField}>
                    <span>SKU</span>
                    <input
                      name="skuId"
                      value={registryForm.skuId || ''}
                      onChange={handleRegistryInputChange}
                      placeholder="SKU ID"
                      readOnly={selectedRegistryIsArkline}
                    />
                  </label>

                  <div className={styles.registryGrid}>
                    {selectedRegistryIsArkline ? (
                      <RegistryTypeaheadField
                        id="warehouse-map-shelving-arkline-sizes"
                        label="Size"
                        name="size"
                        value={registryForm.size}
                        options={ARKLINE_REGISTRY_SIZES}
                        onChange={handleRegistryInputChange}
                        onSelect={(size) => setRegistryForm((prev) => ({ ...prev, size }))}
                        placeholder="Type or select size"
                        emptyText="No matching size."
                        pattern="(XS|S|M|L|XL|XXL)"
                        title="Choose XS, S, M, L, XL, or XXL"
                        required
                      />
                    ) : (
                      <label className={styles.registryField}>
                        <span>Size</span>
                        <input name="size" value={registryForm.size} onChange={handleRegistryInputChange} placeholder="SIZE" />
                      </label>
                    )}
                    <label className={styles.registryField}>
                      <span>Selected Location</span>
                      <input
                        value={activeRegistryLocation ? `${selectedShelving.code} / ${selectedShelvingLevelKey}` : ''}
                        readOnly
                      />
                    </label>
                  </div>

                  <label className={styles.registryField}>
                    <span>Notes</span>
                    <textarea
                      name="notes"
                      value={registryForm.notes}
                      onChange={handleRegistryInputChange}
                      placeholder="Optional notes"
                    />
                  </label>

                  {selectedShelvingLevels.length === 0 ? (
                    <p className={styles.registryWarning}>No mapped shelving level found.</p>
                  ) : null}
                  {registryError ? <p className={styles.registryError}>{registryError}</p> : null}
                  {registrySuccess ? <p className={styles.registrySuccess}>{registrySuccess}</p> : null}
                  <button
                    type="submit"
                    className={styles.registrySubmit}
                    disabled={registrySaving || !activeRegistryLocation}
                  >
                    {registrySaving ? 'Saving...' : 'Save to Storage'}
                  </button>
                </form>
              ) : null}
            </div>
          ) : !selectedZone || !selectedZoneData ? (
            <div className={styles.emptyInspector}>
              <span className={styles.emptyKicker}>No area selected</span>
              <h2>Select a numbered area</h2>
              <p>
                Pick a pallet or shelving from the map to see its rack layout, goods state, and recent storage
                activity.
              </p>
            </div>
          ) : (
            <>
                  <div className={styles.rackSection}>
                  <div className={styles.rackHeader}>
                    <div>
                      <p className={styles.eyebrow}>{selectedZoneIsReserve ? 'Reserve Area' : 'Rack View'}</p>
                      <h3>{warehouse.key} / {selectedZoneDisplayCode}</h3>
                      <p>
                        {selectedZoneData.locations.length} registered {selectedZoneIsReserve ? 'location(s)' : 'slot(s)'}, {formatNumber(selectedZoneData.totalQty)} item qty.
                      </p>
                    </div>
                    {!selectedZoneUsesDirectLocation ? (
                      <button
                        type="button"
                        className={`${styles.subLocationAllButton} ${selectedSubLocationKey === SUBLOCATION_ALL_KEY ? styles.subLocationAllButtonActive : ''}`.trim()}
                        onClick={() => selectedSlot && handleSlotSelect(selectedSlot.key)}
                        aria-pressed={selectedSubLocationKey === SUBLOCATION_ALL_KEY}
                      >
                        All K
                      </button>
                    ) : null}
                  </div>

                  {!selectedZoneIsReserve ? (
                  <div className={styles.rackFrame} aria-label={`Rack layout for ${selectedZoneDisplayCode}`}>
                      <span className={styles.rackPostLeft} />
                      <span className={styles.rackPostRight} />
                      {[0, 1, 2].map((levelIndex) => (
                        <span key={levelIndex} className={styles.rackBeam} style={{ '--beam-index': levelIndex }} />
                      ))}

                      <div className={`${styles.rackGrid} ${selectedZoneUsesWideRack ? styles.rackGridWide : ''}`.trim()}>
                        {rackSlots.map((slot) => {
                          const isSlotSelected = selectedSlotKey === slot.key
                          const slotIsOccupied = slot.entries.length > 0
                          const slotCode = selectedZoneIsArkline
                            ? getArklineRackSlotCode(selectedZone.code, slot)
                            : getRackSlotCode(selectedZone.code, slot)

                          return (
                            <div
                              key={slot.key}
                              role="button"
                              tabIndex={0}
                              className={`${styles.rackSlot} ${slotIsOccupied ? styles.rackSlotOccupied : ''} ${isSlotSelected ? styles.rackSlotSelected : ''}`.trim()}
                              onClick={() => handleSlotSelect(slot.key)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault()
                                  handleSlotSelect(slot.key)
                                }
                              }}
                              aria-pressed={isSlotSelected}
                            >
                              <span className={styles.rackSlotLabel}>
                                <WarehouseCodeLabel value={slotCode} />
                              </span>
                              {selectedZoneIsArkline ? (
                                <ArklineSlotBoxPreview entries={slot.entries} />
                              ) : (
                                <RackSlotSubLocationPreview
                                  slot={slot}
                                  selectedSlotKey={selectedSlotKey}
                                  selectedSubLocationKey={selectedSubLocationKey}
                                  onSelect={handleSlotSelect}
                                />
                              )}
                              <strong>{slotIsOccupied ? `${formatNumber(slot.qty)} qty` : 'Empty'}</strong>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className={styles.segmentedControl} aria-label="Rack detail mode">
                    <button
                      type="button"
                      className={activePanel === 'current' ? styles.segmentActive : ''}
                      onClick={() => setActivePanel('current')}
                    >
                      Current Goods
                    </button>
                    <button
                      type="button"
                      className={activePanel === 'history' ? styles.segmentActive : ''}
                      onClick={() => setActivePanel('history')}
                    >
                      History
                    </button>
                    <button
                      type="button"
                      className={activePanel === 'movement' ? styles.segmentActive : ''}
                      onClick={() => setActivePanel('movement')}
                    >
                      Movement
                    </button>
                    {canUseRegistry ? (
                      <button
                        type="button"
                        className={activePanel === 'registry' ? styles.segmentActive : ''}
                        onClick={() => setActivePanel('registry')}
                      >
                        Registry Storage
                      </button>
                    ) : null}
                  </div>

                  <div className={styles.storageList}>
                    {activePanel === 'current' && currentGoodsGroups.length === 0 ? (
                      <div className={styles.emptyState}>
                        <p>
                          No current goods recorded for {selectedSubLocationKey === SUBLOCATION_ALL_KEY ? selectedSlotCode : selectedSubLocationKey}.
                        </p>
                      </div>
                    ) : activePanel === 'current' ? (
                      currentGoodsGroups.map((group) => (
                        <section key={group.key} className={styles.storageGroup}>
                          <div className={styles.storageGroupHeader}>
                            <span>{group.label}</span>
                            <strong>{formatNumber(group.qty)} qty</strong>
                          </div>
                          <div className={styles.storageGroupRows}>
                            {group.entries.map((entry) => (
                              <article key={entry.id} className={styles.storageRow}>
                                <div>
                                  <h4>{getStorageItemDisplayName(entry)}</h4>
                                  <p>{entry.size || 'No size'} / {entry.notes || 'No notes'}</p>
                                </div>
                                <strong>{formatNumber(entry.qty)}</strong>
                              </article>
                            ))}
                          </div>
                        </section>
                      ))
                    ) : activePanel === 'history' && historyRows.length === 0 ? (
                      <div className={styles.emptyState}>
                        <p>
                          No picker history recorded for {selectedSubLocationKey === SUBLOCATION_ALL_KEY ? selectedSlotCode : selectedSubLocationKey}.
                        </p>
                      </div>
                    ) : activePanel === 'history' ? (
                      historyRows.map((row) => (
                        <article key={row.id} className={styles.historyRow}>
                          <span>{formatDateTime(row.completed_at || row.created_at)}</span>
                          <div>
                            <h4>{getStorageItemDisplayName(row)}</h4>
                            <p>
                              {formatNumber(row.qty)} qty taken from {selectedZoneUsesDirectLocation ? selectedSlotCode : getSubLocationLabel(getHistorySubLocationKey(row, storageEntryById))}
                              {row.requester_name ? ` for ${row.requester_name}` : ''}
                            </p>
                            <p>Picked by {getDisplayNameByEmail(row.completed_by, userProfilesByEmail)}</p>
                          </div>
                          <strong>{formatNumber(row.qty)}</strong>
                        </article>
                      ))
                    ) : activePanel === 'movement' ? (
                      <MovementPanel
                        rows={movementRows}
                        loading={movementLoading}
                        error={movementError}
                        selectedDate={movementDate}
                        onDateChange={(date) => { setMovementLoading(true); setMovementDate(date) }}
                        onRefresh={() => setMovementRefreshKey((key) => key + 1)}
                        userProfilesByEmail={userProfilesByEmail}
                      />
                    ) : activePanel === 'registry' && canUseRegistry ? (
                      <form className={styles.registryForm} onSubmit={handleRegistrySubmit}>
                        <div className={styles.registryHeader}>
                          <div>
                            <h3>Registry Storage</h3>
                            <p>{warehouse.key} / {selectedSlotCode}</p>
                          </div>
                          <span>
                            {selectedZoneUsesDirectLocation
                              ? activeRegistryLocation
                                ? 'Rack position'
                                : 'No mapped slot'
                              : `${registrySubLocationOptions.length} K position(s)`}
                          </span>
                        </div>

                        <div className={styles.registryGrid}>
                          {selectedZoneUsesDirectLocation ? (
                            <label className={styles.registryField}>
                              <span>Rack Position</span>
                              <input value={activeRegistryLocation ? selectedSlotCode : 'Not mapped'} readOnly />
                            </label>
                          ) : (
                            <label className={styles.registryField}>
                              <span>K Position</span>
                              <select
                                name="subLocationKey"
                                value={registryForm.subLocationKey}
                                onChange={handleRegistryInputChange}
                                required
                              >
                                <option value="">Select K</option>
                                {registrySubLocationOptions.map((option) => (
                                  <option key={option.key} value={option.key}>
                                    {option.key}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}

                          <label className={styles.registryField}>
                            <span>Qty</span>
                            <input
                              name="qty"
                              value={registryForm.qty}
                              onChange={handleRegistryInputChange}
                              inputMode="numeric"
                              placeholder="1"
                              required
                            />
                          </label>
                        </div>

                        {selectedZoneUsesDirectLocation ? (
                          <RegistryTypeaheadField
                            id="warehouse-map-pallet-arkline-products"
                            label="Item Name"
                            name="itemName"
                            value={registryForm.itemName}
                            options={arklineProducts.map((product) => product.label)}
                            onChange={handleRegistryInputChange}
                            onSelect={handleRegistryArklineProductSelect}
                            placeholder="Type or select ARKLINE product"
                            emptyText="No active ARKLINE product found."
                            required
                            wide
                          />
                        ) : (
                          <label className={styles.registryField}>
                            <span>Item Name</span>
                            <input name="itemName" value={registryForm.itemName} onChange={handleRegistryInputChange} placeholder="ITEM NAME" required />
                          </label>
                        )}

                        <label className={styles.registryField}>
                          <span>SKU</span>
                          <input
                            name="skuId"
                            value={registryForm.skuId || ''}
                            onChange={handleRegistryInputChange}
                            placeholder="SKU ID"
                            readOnly={selectedZoneUsesDirectLocation}
                          />
                        </label>

                        <div className={styles.registryGrid}>
                          {selectedRegistryIsArkline ? (
                            <RegistryTypeaheadField
                              id="warehouse-map-pallet-arkline-sizes"
                              label="Size"
                              name="size"
                              value={registryForm.size}
                              options={ARKLINE_REGISTRY_SIZES}
                              onChange={handleRegistryInputChange}
                              onSelect={(size) => setRegistryForm((prev) => ({ ...prev, size }))}
                              placeholder="Type or select size"
                              emptyText="No matching size."
                              pattern="(XS|S|M|L|XL|XXL)"
                              title="Choose XS, S, M, L, XL, or XXL"
                              required
                            />
                          ) : (
                            <label className={styles.registryField}>
                              <span>Size</span>
                              <input name="size" value={registryForm.size} onChange={handleRegistryInputChange} placeholder="SIZE" />
                            </label>
                          )}

                          <label className={styles.registryField}>
                            <span>Selected Slot</span>
                            <input
                              value={
                                selectedZoneUsesDirectLocation
                                  ? selectedSlotCode
                                  : activeRegistryLocation
                                    ? `${selectedSlotCode} / ${registryForm.subLocationKey}`
                                    : selectedSlotCode
                              }
                              readOnly
                            />
                          </label>
                        </div>

                        <label className={styles.registryField}>
                          <span>Notes</span>
                          <textarea
                            name="notes"
                            value={registryForm.notes}
                            onChange={handleRegistryInputChange}
                            placeholder="Optional notes"
                          />
                        </label>

                        {!selectedZoneUsesDirectLocation && registrySubLocationOptions.length === 0 ? (
                          <p className={styles.registryWarning}>No mapped K position found for this rack slot.</p>
                        ) : null}
                        {selectedZoneUsesDirectLocation && !activeRegistryLocation ? (
                          <p className={styles.registryWarning}>No mapped ARKLINE rack position found for this slot.</p>
                        ) : null}
                        {registryError ? <p className={styles.registryError}>{registryError}</p> : null}
                        {registrySuccess ? <p className={styles.registrySuccess}>{registrySuccess}</p> : null}

                        <button
                          type="submit"
                          className={styles.registrySubmit}
                          disabled={registrySaving || !activeRegistryLocation}
                        >
                          {registrySaving ? 'Saving...' : 'Save to Storage'}
                        </button>
                      </form>
                    ) : null}
                  </div>
                </div>
            </>
          )}
        </aside>
      </section>
    </div>
  )
}
