export function normalizeLoanSku(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function buildOpenLoanTasks(loans) {
  return loans.flatMap((loan) => {
    if (!['REQUESTED', 'IN_LOAN', 'RETURN_PENDING'].includes(loan.status)) return []
    const items = loan.loan_items || []
    return items.filter((item) => item.event_type === 'REQUEST').flatMap((item) => {
      const related = items.filter((event) => event.request_item_id === item.id)
      const issued = related.filter((event) => event.event_type === 'ISSUE').reduce((sum, event) => sum + Number(event.qty || 0), 0)
      const cancelled = related.filter((event) => event.event_type === 'CANCEL_REQUEST').reduce((sum, event) => sum + Number(event.qty || 0), 0)
      const remaining = Number(item.qty || 0) - issued - cancelled
      if (remaining <= 0) return []
      return [{
        id: item.id,
        requestKind: 'LOAN',
        loanId: loan.id,
        loanNumber: loan.loan_number,
        purpose: loan.purpose,
        note: loan.request_note,
        requesterId: loan.requester_id,
        requester_name: loan.requester_name || loan.loan_number || 'Product Loan',
        search_term: item.sku_id,
        item_name: item.item_name,
        size: item.size,
        qty: remaining,
        source_type: loan.group_code,
        created_at: item.created_at || loan.created_at,
      }]
    })
  })
}

export function prioritizeLoanSources(options) {
  const rank = (option) => option.sourceType === 'PL_QUEUE' ? 2 : option.locationType === 'SHELVING' ? 0 : 1
  return [...options].sort((a, b) => rank(a) - rank(b) || b.qty - a.qty || a.label.localeCompare(b.label))
}

export function rejectKoliSequence(value) {
  const match = String(value || '').trim().match(/(\d+)\s*$/)
  return match ? Number(match[1]) : -1
}

export function formatRejectKoliLabel(value) {
  const koli = String(value || '').trim()
  if (!koli) return 'Reject Storage / Koli -'
  return `Reject Storage / ${/^koli\b/i.test(koli) ? koli : `Koli ${koli}`}`
}

export function buildLoanRejectOptions(rows = []) {
  return rows
    .map((row) => {
      const sourceIds = Array.isArray(row.source_ids) ? row.source_ids.map(String).filter(Boolean) : []
      const qty = Math.max(0, Number(row.available_qty || 0))
      const koliNumber = String(row.koli_number || '').trim()
      return {
        value: `REJECT_KOLI:${sourceIds[0] || koliNumber}`,
        sourceType: 'REJECT_KOLI',
        sourceId: sourceIds[0] || null,
        sourceIds,
        locationType: 'REJECT_STORAGE',
        label: formatRejectKoliLabel(koliNumber),
        koliNumber,
        qty,
      }
    })
    .filter((option) => option.sourceIds.length > 0 && option.qty > 0)
    .sort((left, right) => {
      const leftSequence = rejectKoliSequence(left.koliNumber)
      const rightSequence = rejectKoliSequence(right.koliNumber)
      const leftPreferred = leftSequence === 48
      const rightPreferred = rightSequence === 48
      if (leftPreferred !== rightPreferred) return leftPreferred ? -1 : 1
      return rightSequence - leftSequence || right.qty - left.qty || right.label.localeCompare(left.label, undefined, { numeric: true })
    })
}
