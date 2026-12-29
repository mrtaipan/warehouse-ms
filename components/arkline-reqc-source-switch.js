'use client'

export default function ArklineReQcSourceSwitch({ loanMode, onChange, showLabels = false }) {
  if (showLabels) {
    return (
      <div role="group" aria-label="Arkline Re-QC source" style={{ display: 'inline-flex', gap: 2, padding: 2, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f1f5f9' }}>
        {[['arkline', 'PO ID'], ['arkline-loan', 'Product Loan']].map(([source, label]) => {
          const active = loanMode === (source === 'arkline-loan')
          return <button key={source} type="button" aria-pressed={active} onClick={() => onChange(source)}
            style={{ border: 0, borderRadius: 6, padding: '4px 9px', fontSize: 12, fontWeight: active ? 700 : 500, cursor: 'pointer', backgroundColor: active ? '#fff' : 'transparent', color: active ? '#172033' : '#475569' }}>
            {label}
          </button>
        })}
      </div>
    )
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={loanMode}
      aria-label={`Re-QC source: ${loanMode ? 'Loan Number' : 'PO ID'}`}
      title={`Switch to ${loanMode ? 'PO ID' : 'Loan Number'}`}
      onClick={() => onChange(loanMode ? 'arkline' : 'arkline-loan')}
      style={{ display: 'inline-flex', alignItems: 'center', minHeight: 24, padding: 0, border: 0, background: 'transparent', cursor: 'pointer' }}
    >
      <span style={{ width: 34, height: 19, padding: 2, borderRadius: 999, display: 'inline-flex', alignItems: 'center', justifyContent: loanMode ? 'flex-end' : 'flex-start', background: loanMode ? '#0f766e' : '#cbd5e1', transition: 'background 140ms ease' }}>
        <span style={{ width: 15, height: 15, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px #0002' }} />
      </span>
    </button>
  )
}
