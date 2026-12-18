'use client'

import { useState } from 'react'

export default function ConnectionCheck({ shopId }) {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  async function check() {
    setBusy(true)
    setStatus('')
    try {
      const response = await fetch('/api/shopee/check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopId })
      })
      const data = await response.json()
      setStatus(({ connected: 'Koneksi aktif.', reauthorize: 'Silakan Connect Shopee ulang.' })[data.status]
        || 'Pemeriksaan gagal. Coba kembali atau periksa konfigurasi.')
    } catch {
      setStatus('Pemeriksaan gagal. Coba kembali.')
    } finally {
      setBusy(false)
    }
  }

  return <span>
    <button type="button" onClick={check} disabled={busy}>{busy ? 'Memeriksa…' : 'Cek Koneksi'}</button>
    {status && <span role="status"> · {status}</span>}
  </span>
}
