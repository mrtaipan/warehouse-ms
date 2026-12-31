'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { readData } from './sales-snapshot'
import { buildInventoryDifference, sortInventorySizes } from '../../../../lib/shopee/inventory-difference.mjs'
import styles from './inventory-difference.module.css'
import inventoryStyles from './progress-overview.module.css'

const stockCache = { version: null, loadedAt: 0, rows: null }
const STOCK_CACHE_MS = 5 * 60 * 1000

const signed = value => value == null || value === 0 ? '' : value > 0 ? '+' + value.toLocaleString('en-US') : value.toLocaleString('en-US')

export default function InventoryDifference({ rows, search, category, procurement, size, refreshVersion }) {
  const [state, setState] = useState({ status: 'loading', pages: 0 })
  const [attempt, setAttempt] = useState(0)
  const [sort, setSort] = useState({ key: 'priority', direction: 'asc' })

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      if (stockCache.version === refreshVersion && stockCache.rows && Date.now() - stockCache.loadedAt < STOCK_CACHE_MS) {
        setState({ status: 'ready', stock: stockCache.rows })
        return
      }
      setState({ status: 'loading', pages: 0 })
      try {
        const response = await fetch('/api/shopee/read', { cache: 'no-store', signal: controller.signal })
        const data = await response.json()
        if (!response.ok || data.status !== 'ok') throw new Error('Unable to load Shopee connection.')
        if (!data.shops?.length) throw new Error('No Shopee shop connected.')
        const stock = []
        let offset = 0
        let pages = 0
        do {
          const page = await readData({ kind: 'stock', shopId: data.shops[0].id, offset }, controller.signal)
          if (page.incomplete) throw new Error('Shopee stock is incomplete. Please retry before comparing.')
          stock.push(...page.rows)
          pages += 1
          if (page.next !== null && (!Number.isSafeInteger(page.next) || page.next <= offset)) {
            throw new Error('Invalid Shopee pagination.')
          }
          offset = page.next
          if (!controller.signal.aborted) setState({ status: 'loading', pages })
        } while (offset !== null && !controller.signal.aborted)
        if (!controller.signal.aborted) {
          stockCache.version = refreshVersion
          stockCache.loadedAt = Date.now()
          stockCache.rows = stock
          setState({ status: 'ready', stock })
        }
      } catch (error) {
        if (!controller.signal.aborted) setState({ status: 'error', error: error.message })
      }
    }
    void load()
    return () => controller.abort()
  }, [attempt, refreshVersion])

  const products = useMemo(() => buildInventoryDifference(rows, state.stock || [], { wmsOnly: true }), [rows, state.stock])

  const comparison = useMemo(() => {
    const query = String(search || '').trim().toUpperCase()
    const filtered = products.filter(product =>
      (!query || (product.sku + ' ' + product.name).toUpperCase().includes(query)) &&
      (!category || product.categories.has(category)) &&
      (!procurement || product.procurement.has(procurement)) &&
      [...product.sizes].some(([key, cell]) => (!size || key === size) && cell.difference !== null && cell.difference !== 0)
    )
    filtered.sort((a, b) => {
      if (sort.key === 'priority') {
        const lowest = product => {
          const values = [...product.sizes.values()].map(cell => cell.difference).filter(value => value !== null)
          return values.length ? Math.min(...values) : null
        }
        return compareValues(lowest(a), lowest(b), 'asc') || a.name.localeCompare(b.name)
      }
      if (sort.key === 'name') return (sort.direction === 'desc' ? -1 : 1) * a.name.localeCompare(b.name)
      const value = product => sort.key === 'total'
        ? differenceTotal(product, size)
        : product.sizes.get(sort.key.slice(5))?.difference ?? null
      return compareValues(value(a), value(b), sort.direction) || a.name.localeCompare(b.name)
    })
    const sizes = size ? [size] : sortInventorySizes(new Set(filtered.flatMap(product =>
      [...product.sizes].filter(([, cell]) => cell.difference !== null && cell.difference !== 0).map(([key]) => key)
    )))
    return { products: filtered, sizes }
  }, [products, search, category, procurement, size, sort])

  if (state.status === 'loading') return <div className={inventoryStyles.inventoryEmptyState} role="status">
    Loading inventory data{state.pages ? ' · ' + state.pages + ' page(s)' : ''}...
  </div>
  if (state.status === 'error') return <div className={inventoryStyles.inventoryEmptyState} role="alert">
    {state.error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button>
  </div>
  if (!comparison.products.length) return <div className={inventoryStyles.inventoryEmptyState}>No inventory differences found.</div>

  function sortBy(key) {
    setSort(current => ({
      key, direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc'
    }))
  }

  function sortHeader(key, label) {
    const active = sort.key === key
    const Icon = sort.direction === 'asc' ? ArrowUp : ArrowDown
    return <button type="button" className={inventoryStyles.inventorySortButton} onClick={() => sortBy(key)}>
      {label}{active && <Icon size={12} aria-hidden="true" />}
    </button>
  }

  function sortAria(key) {
    return sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'
  }

  const totals = comparison.sizes.map(s => sumKnown(comparison.products.map(p => p.sizes.get(s)?.difference ?? null)))
  const grandTotal = sumKnown(comparison.products.map(p => differenceTotal(p, size)))

  return <div className={styles.wrap}>
    <div className={inventoryStyles.inventoryTableWrap}>
      <table className={`${inventoryStyles.inventoryTable} ${inventoryStyles.inventoryMatrixTable}`}
        aria-label="Inventory difference, WMS minus marketplace stock">
        <thead><tr>
          <th aria-sort={sortAria('name')}>{sortHeader('name', 'Product Name')}</th>
          {comparison.sizes.map(s => <th key={s} className={inventoryStyles.inventoryQtyCell} aria-sort={sortAria('size:' + s)}>
            {sortHeader('size:' + s, s)}
          </th>)}
          <th className={inventoryStyles.inventoryQtyCell} aria-sort={sortAria('total')}>{sortHeader('total', 'Total')}</th>
        </tr></thead>
        <tbody>{comparison.products.map(product => {
          const cells = comparison.sizes.map(s => product.sizes.get(s)?.difference ?? null)
          const total = differenceTotal(product, size)
          return <tr key={product.sku}>
            <td title={product.sku}><strong>{product.name}</strong></td>
            {cells.map((value, i) => {
              const cell = product.sizes.get(comparison.sizes[i])
              const exceptionClass = cell?.wms > 0 && cell?.shopee === 0
                ? inventoryStyles.inventoryDifferenceWmsOnly
                : cell?.wms === 0 && cell?.shopee > 0
                  ? inventoryStyles.inventoryDifferenceShopeeOnly
                  : ''
              return <td key={comparison.sizes[i]} className={`${inventoryStyles.inventoryQtyCell} ${exceptionClass}`.trim()}>
              <span className={tone(value)}>{signed(value)}</span>
            </td>
            })}
            <td className={inventoryStyles.inventoryQtyCell}>{total === 0 ? '0' : signed(total)}</td>
          </tr>
        })}</tbody>
        <tfoot><tr><th>Total</th>{totals.map((value, i) =>
          <th key={comparison.sizes[i]} className={inventoryStyles.inventoryQtyCell}>{signed(value)}</th>)}
          <th className={inventoryStyles.inventoryQtyCell}>{grandTotal === 0 ? '0' : signed(grandTotal)}</th>
        </tr></tfoot>
      </table>
    </div>
    <div className={styles.legend}>
      <span><i className={styles.wmsOnlySwatch} aria-hidden="true" /> WMS-only stock</span>
      <span className={styles.separator} aria-hidden="true">|</span>
      <span><i className={styles.shopeeOnlySwatch} aria-hidden="true" /> Marketplace-only stock</span>
      <span className={styles.separator} aria-hidden="true">|</span>
      <span className={styles.note}>+ WMS surplus · − WMS shortage · Blank: matched or unavailable</span>
    </div>
  </div>
}

function sumKnown(values) {
  const known = values.filter(value => value !== null)
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null
}

function differenceTotal(product, size) {
  const values = size ? [product.sizes.get(size)?.difference ?? null] :
    [...product.sizes.values()].map(cell => cell.difference)
  return values.some(value => value === null) ? null : sumKnown(values)
}

function compareValues(a, b, direction) {
  if (a === null) return b === null ? 0 : 1
  if (b === null) return -1
  return direction === 'desc' ? b - a : a - b
}

function tone(value) {
  return value > 0 ? styles.positive : value < 0 ? styles.negative : undefined
}
