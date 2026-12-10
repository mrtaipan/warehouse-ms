import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import TakeRequestsMobile from '@/components/take-requests-mobile'
import { loadAccessContext } from '@/utils/access-control'

export default async function TakeRequestsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login?next=/take-requests')
  }

  const { isAdmin } = await loadAccessContext(supabase, user, 'role')
  return <TakeRequestsMobile currentUserId={user.id} isAdmin={isAdmin} />
}
