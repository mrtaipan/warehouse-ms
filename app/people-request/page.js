import Link from 'next/link'
import styles from './page.module.css'

export default function PublicPeopleRequestPage() {
  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.emptyState}>
          Request links are no longer used. Sign in to MyARKLIFE to submit a leave or birthday gift request.
          <div style={{ marginTop: 16 }}><Link href="/login">Sign in</Link></div>
        </div>
      </div>
    </main>
  )
}
