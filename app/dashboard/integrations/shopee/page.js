import { redirect } from 'next/navigation'
import Link from 'next/link'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeConfigIssues } from '@/lib/shopee/client'
import { createAdminClient } from '@/utils/supabase/admin'
import styles from './page.module.css'

export const dynamic = 'force-dynamic'

export default async function ShopeePage({ searchParams }) {
  if (!await shopeeAdmin()) redirect('/login')
  let configured = false
  try { shopeeConfig(); configured = true } catch {}
  const { data, error } = await createAdminClient().from('shopee_connections')
    .select('shop_id, shop_name, expires_at').order('updated_at', { ascending: false })
  const status = (await searchParams)?.status
  const messages = { connected: 'Toko berhasil terhubung.', unauthorized: 'Sesi admin berakhir.',
    invalid_callback: 'Otorisasi tidak valid. Silakan ulangi.', connection_failed: 'Koneksi Shopee gagal. Periksa konfigurasi dan izin API.',
    storage_failed: 'Token belum tersimpan. Periksa migrasi database.' }
  return <main className={styles.page}>
    <Link href="/dashboard">← Dashboard</Link>
    <h1>Integrasi Shopee</h1>
    <p>Kelola koneksi toko Shopee untuk Warehouse MS.</p>
    <section className={styles.panel}>
      <h2>Koneksi toko</h2>
      {status && <p role="status">{messages[status] || 'Status tidak dikenal.'}</p>}
      {!configured && <p>Konfigurasi server belum lengkap. Periksa environment variables.</p>}
      {!configured && shopeeConfigIssues().length > 0 && <ul>
        {shopeeConfigIssues().map(issue => <li key={issue.name}>
          {issue.name} · {issue.reason === 'missing' ? 'Belum diisi' : 'Format tidak valid'}
        </li>)}
      </ul>}
      {error && <p>Database koneksi belum tersedia. Jalankan migrasi Supabase.</p>}
      <form action="/api/shopee/connect" method="post">
        <button disabled={!configured || !!error}>Connect Shopee</button>
      </form>
      {data?.length ? <ul>{data.map(row => <li key={row.shop_id}>{row.shop_name || 'Shopee'} · Shop ID {row.shop_id}</li>)}</ul> : !error && <p>Belum ada toko terhubung.</p>}
    </section>
  </main>
}
