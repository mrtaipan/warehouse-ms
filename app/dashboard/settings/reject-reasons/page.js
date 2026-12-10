import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { ADMIN_EMAIL } from '@/utils/permissions'
import RejectReasonsClient from './reject-reasons-client'

export default async function RejectReasonsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  if (user.email?.toLowerCase() !== ADMIN_EMAIL) redirect('/dashboard')

  const { data, error } = await supabase
    .from('arkline_qc_reject_reasons')
    .select('id, reason_name, category, is_active, is_repairable')
    .order('reason_name', { ascending: true })

  return <RejectReasonsClient reasons={data || []} loadError={error?.message || ''} />
}
