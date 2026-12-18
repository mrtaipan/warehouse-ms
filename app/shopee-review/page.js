import { cookies } from 'next/headers'
import SalesSnapshot from '@/app/dashboard/arkline/progress-overview/sales-snapshot'
import { reviewerConfigured, reviewerSessionValid, REVIEWER_COOKIE, REVIEWER_USERNAME } from '@/lib/shopee/reviewer'
import styles from './review.module.css'

export const dynamic = 'force-dynamic'

export default async function ShopeeReviewPage({ searchParams }) {
  const session = (await cookies()).get(REVIEWER_COOKIE)?.value
  const allowed = reviewerSessionValid(session)
  const params = await searchParams
  return <main className={styles.page}>
    {allowed ? <>
      <div className={styles.header}><div><span>ARKLINE · PROGRESS SNAPSHOT</span><h1>Sales Snapshot</h1></div>
        <form action="/api/shopee/reviewer/logout" method="post"><button type="submit">Keluar</button></form>
      </div>
      <SalesSnapshot reviewer />
    </> : <section className={styles.loginCard}>
      <span>ARKLINE · PROGRESS SNAPSHOT</span>
      <h1>Sales Snapshot</h1>
      <p>Akses peninjau untuk melihat ringkasan order dan stok Shopee.</p>
      {!reviewerConfigured() ? <p role="alert" className={styles.error}>Akses peninjau belum dikonfigurasi.</p> : <>
        {params?.error === 'invalid' && <p role="alert" className={styles.error}>Username atau password salah.</p>}
        <form action="/api/shopee/reviewer/login" method="post" className={styles.form}>
          <label>Username<input name="username" type="text" autoComplete="username" defaultValue={REVIEWER_USERNAME} required /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
          <button type="submit">Masuk</button>
        </form>
      </>}
    </section>}
  </main>
}
