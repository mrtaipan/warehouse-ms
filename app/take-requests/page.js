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

  const { isAdmin, role } = await loadAccessContext(supabase, user, 'role')
  const canManageReorder = isAdmin || role === 'warehouse_leader'
  return <TakeRequestsMobile currentUserId={user.id} isAdmin={isAdmin} canManageReorder={canManageReorder} />
}
