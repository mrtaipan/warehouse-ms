import { redirect } from 'next/navigation'
import Link from 'next/link'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { shopeeConfig, shopeeConfigIssues, shopeeEnvironment } from '@/lib/shopee/client'
import { createAdminClient } from '@/utils/supabase/admin'
import styles from './page.module.css'
import SandboxDiagnostic from './sandbox-diagnostic'
import ConnectionCheck from './connection-check'

export const dynamic = 'force-dynamic'

export default async function ShopeePage({ searchParams }) {
  if (!await shopeeAdmin()) redirect('/login')
  let configured = false
  let environment = 'sandbox'
  try { environment = shopeeEnvironment(shopeeConfig()); configured = true } catch {}
  const { data, error } = await createAdminClient().from('shopee_connections')
    .select('shop_id, shop_name, expires_at').eq('environment', environment).order('updated_at', { ascending: false })
  const status = (await searchParams)?.status
  const messages = { connected: 'Toko berhasil terhubung.', unauthorized: 'Sesi admin berakhir.',
    invalid_callback: 'Otorisasi tidak valid. Silakan ulangi.', connection_failed: 'Koneksi Shopee gagal. Periksa konfigurasi dan izin API.',
    storage_failed: 'Token belum tersimpan. Periksa migrasi database.',
    token_response_invalid: 'Respons token Shopee tidak lengkap. Ulangi otorisasi.' }
  const safeCodes = ['error_sign', 'error_auth', 'error_param', 'invalid_partner_id',
    'error_partner_key_expired', 'error_access_token_expired', 'invalid_code',
    'error_ip_whitelist', 'error_rate_limit', 'api_error', 'request_failed']
  const stageMessage = ['token', 'shop', 'storage'].flatMap(stage =>
    safeCodes.map(code => [stage + '_' + code,
      ({ token: 'Penukaran token', shop: 'Pembacaan informasi toko', storage: 'Penyimpanan token' })[stage] + ' gagal · ' + code])
  ).find(([key]) => key === status)?.[1]
  return <main className={styles.page}>
    <Link href="/dashboard">← Dashboard</Link>
    <h1>Integrasi Shopee</h1>
    <p>Kelola koneksi toko Shopee untuk Warehouse MS.</p>
    <p><Link href="/dashboard/integrations/tiktok">Lihat integrasi stok TikTok Shop / Tokopedia →</Link></p>
    <section className={styles.panel}>
      <h2>Koneksi toko</h2>
      {status && <p role="status">{messages[status] || stageMessage || 'Status tidak dikenal.'}</p>}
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
      {data?.length ? <ul>{data.map(row => <li key={row.shop_id}>
        {row.shop_name || 'Shopee'} · Shop ID {row.shop_id} <ConnectionCheck shopId={row.shop_id} />
      </li>)}</ul> : !error && <p>Belum ada toko terhubung.</p>}
    </section>
    {configured && environment === 'sandbox' &&
      <section className={styles.panel}>
        <h2>Diagnostik Sandbox</h2>
        <SandboxDiagnostic />
      </section>}
  </main>
}
