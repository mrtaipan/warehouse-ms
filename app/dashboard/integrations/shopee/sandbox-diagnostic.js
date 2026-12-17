'use client'

import { useState } from 'react'

export default function SandboxDiagnostic() {
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function run() {
    setBusy(true)
    setFailed(false)
    setResults(null)
    try {
      const response = await fetch('/api/shopee/diagnose', { method: 'POST' })
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.results)) throw new Error()
      setResults(data.results)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return <div>
    <p>Periksa signature pada kedua host sandbox tanpa mengubah toko.</p>
    <button type="button" onClick={run} disabled={busy}>{busy ? 'Memeriksa…' : 'Cek Signature Sandbox'}</button>
    {failed && <p role="status">Pemeriksaan gagal. Periksa sesi admin dan konfigurasi.</p>}
    {results && <ul role="status">{results.map(row =>
      <li key={row.host}>{row.host} · {row.result}{row.httpStatus ? ' · HTTP ' + row.httpStatus : ''}</li>
    )}</ul>}
  </div>
}
