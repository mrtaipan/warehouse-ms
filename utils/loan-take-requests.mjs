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
