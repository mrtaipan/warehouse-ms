import { notFound } from 'next/navigation'
import { shopeeAdmin } from '@/lib/shopee/admin'
import SalesSnapshot from '@/app/dashboard/arkline/progress-overview/sales-snapshot'
import styles from './review.module.css'

export const dynamic = 'force-dynamic'

export default async function ShopeeReviewPage() {
  if (!await shopeeAdmin()) notFound()
  return <main className={styles.page}>
    <div className={styles.header}><div><span>ARKLINE · PROGRESS SNAPSHOT</span><h1>Sales Snapshot</h1></div></div>
    <SalesSnapshot />
  </main>
}
