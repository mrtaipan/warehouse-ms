'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { ADMIN_EMAIL } from '@/utils/permissions'

async function adminClient() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || user?.email?.toLowerCase() !== ADMIN_EMAIL) {
    throw new Error('Only admin can manage reject reasons.')
  }
  return supabase
}

export async function setRejectReasonRepairability(reasonId, status) {
  try {
    if (!['repairable', 'unrepairable', 'unassigned'].includes(status)) {
      throw new Error('Choose a valid repairability status.')
    }
    const supabase = await adminClient()
    const value = status === 'unassigned' ? null : status === 'repairable'
    const { data, error } = await supabase
      .from('arkline_qc_reject_reasons')
      .update({ is_repairable: value })
      .eq('id', reasonId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error('Reject reason not found or not editable.')
    revalidatePath('/dashboard/settings/reject-reasons')
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error.message || 'Could not update reject reason.' }
  }
}

export async function updateRejectReasonDetails(reasonId, reasonName, category) {
  try {
    const name = String(reasonName || '').trim()
    const nextCategory = String(category || '').trim()
    if (!reasonId || !name || name.length > 160 || nextCategory.length > 80) {
      throw new Error('Enter a reason name (max 160 characters) and category (max 80 characters).')
    }
    const supabase = await adminClient()
    const { error } = await supabase.rpc('update_arkline_qc_reject_reason', {
      p_reason_id: reasonId,
      p_reason_name: name,
      p_category: nextCategory || null,
    })
    if (error) throw error
    revalidatePath('/dashboard/settings/reject-reasons')
    revalidatePath('/dashboard/qc')
    revalidatePath('/dashboard/qc/retur-report')
    revalidatePath('/dashboard/arkline/progress-overview')
    return { ok: true, reason_name: name, category: nextCategory || null }
  } catch (error) {
    return { ok: false, message: error.message || 'Could not update reject reason.' }
  }
}

export async function mergeRejectReasons(sourceId, targetId) {
  try {
    if (!sourceId || !targetId || sourceId === targetId) {
      throw new Error('Choose two different reject reasons.')
    }
    const supabase = await adminClient()
    const { error } = await supabase.rpc('merge_arkline_qc_reject_reasons', {
      p_source_id: sourceId,
      p_target_id: targetId,
    })
    if (error) throw error
    revalidatePath('/dashboard/settings/reject-reasons')
    revalidatePath('/dashboard/qc')
    revalidatePath('/dashboard/qc/retur-report')
    revalidatePath('/dashboard/arkline/progress-overview')
    return { ok: true }
  } catch (error) {
    return { ok: false, message: error.message || 'Could not merge reject reasons.' }
  }
}
