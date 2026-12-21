import { createClient } from '@/utils/supabase/server'
import { loadAccessContext } from '@/utils/access-control'

export async function shopeeAdmin() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) return null
  const access = await loadAccessContext(client, user)
  return !access.profileError && access.isAdmin ? user : null
}

export async function shopeeFinanceReader() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) return null
  const access = await loadAccessContext(client, user)
  return !access.profileError && !access.permissionsError &&
    (access.isAdmin || access.permissionSet.has('arkline.financial_management.reporting.view'))
    ? user : null
}
