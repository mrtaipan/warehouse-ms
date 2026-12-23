'use server'

'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { createHrgaRequestLinkPayload, verifyHrgaRequestLinkPayload } from '@/utils/hrga-request-link'
import { ADMIN_EMAIL, canAccessPeopleManagement } from '@/utils/permissions'
import { loadAccessContext } from '@/utils/access-control'
import { getBirthdayClaimWindow } from '@/utils/birthday-reminders.mjs'

async function getActorContext() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    throw new Error('You need to sign in again.')
  }

  const { profile, permissions, isAdmin } = await loadAccessContext(supabase, user, '*')

  return {
    supabase,
    user,
    profile,
    isAdmin,
    isApprover: canAccessPeopleManagement(permissions, isAdmin),
  }
}

function getBirthdayDateValue(profile = {}) {
  return profile?.birthdate || null
}

function toDateOnlyValue(value) {
  if (!value) return null
  const [year, month, day] = String(value).split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

async function calculateLeaveWorkingDays(supabase, startDateValue, endDateValue) {
  const startDate = toDateOnlyValue(startDateValue)
  const endDate = toDateOnlyValue(endDateValue)

  if (!startDate || !endDate || endDate < startDate) {
    return null
  }

  const { data: publicHolidayRows, error: publicHolidayError } = await supabase.from('hrga_public_holidays').select('holiday_date')

  if (publicHolidayError && publicHolidayError.code !== '42P01') {
    throw new Error(publicHolidayError.message)
  }

  const holidaySet = new Set((publicHolidayRows || []).map((item) => String(item?.holiday_date || '').trim()).filter(Boolean))

  let totalDays = 0
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate())
  const last = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate())

  while (cursor <= last) {
    const dayOfWeek = cursor.getDay()
    const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6
    const isPublicHoliday = holidaySet.has(iso)

    if (!isWeekend && !isPublicHoliday) {
      totalDays += 1
    }

    cursor.setDate(cursor.getDate() + 1)
  }

  return totalDays
}

function isAdminProfile(profile = {}) {
  return String(profile?.role || '').trim().toLowerCase() === 'admin'
}

function refreshHrgaPages() {
  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/myarklife')
}

export async function createPublicHoliday(formData) {
  const { supabase, isApprover } = await getActorContext()

  if (!isApprover) {
    throw new Error('Only HRGA can add public holidays.')
  }

  const holidayDate = String(formData.get('holiday_date') || '').trim()
  const holidayName = String(formData.get('holiday_name') || '').trim()
  const notes = String(formData.get('notes') || '').trim()

  if (!holidayDate || !holidayName) {
    throw new Error('Holiday date and holiday name are required.')
  }

  const { error } = await supabase.from('hrga_public_holidays').insert({
    holiday_date: holidayDate,
    holiday_name: holidayName,
    notes: notes || null,
  })

  if (error) {
    throw new Error(error.message)
  }

  refreshHrgaPages()
  return { ok: true, message: 'Public holiday saved.' }
}

export async function createPublicRequestLink(formData) {
  const { supabase, user, isApprover } = await getActorContext()

  if (!isApprover) {
    throw new Error('Only HRGA can create public request links.')
  }

  const requestType = String(formData.get('request_type') || '').trim().toUpperCase()
  const employeeProfileId = String(formData.get('employee_profile_id') || '').trim()

  if (!['LEAVE', 'BIRTHDAY'].includes(requestType)) {
    throw new Error('Request type is required.')
  }

  if (!employeeProfileId) {
    throw new Error('Target person is required.')
  }

  const { data: targetProfile, error: profileError } = await supabase
    .from('dir_user_profiles')
    .select('id, authenticated_id, display_name, email')
    .eq('id', employeeProfileId)
    .maybeSingle()

  if (profileError) {
    throw new Error(profileError.message)
  }

  if (!targetProfile?.id) {
    throw new Error('Selected person was not found.')
  }

  const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 30
  const payload = {
    type: requestType,
    profile_id: targetProfile.id,
    authenticated_id: targetProfile.authenticated_id || null,
    display_name: targetProfile.display_name || targetProfile.email || 'Team',
    email: targetProfile.email || null,
    exp: expiresAt,
  }
  const { encoded, signature } = createHrgaRequestLinkPayload(payload)
  const searchParams = new URLSearchParams({
    payload: encoded,
    sig: signature,
  })

  return {
    linkPath: `/people-request?${searchParams.toString()}`,
  }
}

export async function submitPublicRequest(formData) {
  const payloadValue = String(formData.get('payload') || '').trim()
  const signature = String(formData.get('sig') || '').trim()
  const decoded = verifyHrgaRequestLinkPayload(payloadValue, signature)

  if (!decoded) {
    throw new Error('Invalid request link.')
  }
  const requestType = String(decoded.type || '').trim().toUpperCase()
  if (!['LEAVE', 'BIRTHDAY'].includes(requestType)) {
    throw new Error('Invalid request type.')
  }

  const client = await createClient()
  const { data, error } = await client.rpc('submit_signed_hrga_request', {
    p_payload: payloadValue,
    p_signature: signature,
    p_start_date: String(formData.get('start_date') || '').trim() || null,
    p_end_date: String(formData.get('end_date') || '').trim() || null,
    p_reason: String(formData.get('reason') || '').trim() || null,
    p_request_date: String(formData.get('request_date') || '').trim() || null,
    p_item_name: String(formData.get('item_name') || '').trim() || null,
    p_size: String(formData.get('size') || '').trim().toUpperCase() || null,
  })

  if (error) {
    throw new Error(error.message)
  }

  refreshHrgaPages()
  return data || { success: true }
}

function normalizeEmployeeProfileField(key, value) {
  const normalizedValue = String(value || '').trim()
  if (!normalizedValue) {
    return null
  }

  const normalizedKey = String(key || '').trim().toLowerCase()

  if (normalizedKey === 'email') {
    return normalizedValue.toLowerCase()
  }

  if (normalizedKey === 'gender' || normalizedKey === 'jenis_kelamin') {
    const upperValue = normalizedValue.toUpperCase()
    if (upperValue === 'MALE' || upperValue === 'M') return 'Male'
    if (upperValue === 'FEMALE' || upperValue === 'F') return 'Female'
    return normalizedValue
  }

  if (normalizedKey === 'birthplace' || normalizedKey === 'tempat_lahir') {
    return normalizedValue.toUpperCase()
  }

  if (normalizedKey.includes('ktp') || normalizedKey === 'nik') {
    const digitsOnly = normalizedValue.replace(/\D+/g, '')
    return digitsOnly || null
  }

  return normalizedValue
}

function resolveEmployeeIdPrefix(groupValue) {
  const normalizedGroup = String(groupValue || '').trim().toUpperCase()
  if (!normalizedGroup) {
    throw new Error('Group is required to generate Employee ID.')
  }

  return normalizedGroup === 'ARKLINE' ? '21' : '13'
}

async function generateEmployeeProfileId(supabase, groupValue) {
  const prefix = resolveEmployeeIdPrefix(groupValue)
  const now = new Date()
  const yearMonth = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}`
  const baseId = `${prefix}${yearMonth}`

  const { data, error } = await supabase
    .from('dir_user_profiles')
    .select('id')
    .ilike('id', `${baseId}%`)
    .order('id', { ascending: false })
    .limit(1)

  if (error) {
    throw new Error(error.message)
  }

  const lastId = String(data?.[0]?.id || '')
  const lastSequence = lastId.startsWith(baseId) ? Number.parseInt(lastId.slice(baseId.length), 10) || 0 : 0
  const nextSequence = lastSequence + 1

  if (nextSequence > 999) {
    throw new Error(`Employee ID sequence for ${baseId} is full.`)
  }

  return `${baseId}${String(nextSequence).padStart(3, '0')}`
}

export async function createEmployeeProfile(formData) {
  const { supabase, isApprover } = await getActorContext()

  if (!isApprover) {
    throw new Error('Only HRGA can add employee profiles.')
  }

  const displayName = String(formData.get('display_name') || '').trim()
  const groupValue = String(formData.get('group') || '').trim()

  if (!displayName || !groupValue) {
    throw new Error('Display name and group are required.')
  }

  const profileId = await generateEmployeeProfileId(supabase, groupValue)

  const blockedFields = new Set(['authenticated_id', 'role', 'is_qc_active', 'qc_active_date', 'created_at', 'updated_at'])
  const payload = { id: profileId, authenticated_id: null, role: 'guest', is_qc_active: false, qc_active_date: null }

  for (const [key, value] of formData.entries()) {
    if (blockedFields.has(key) || key === 'id') continue
    payload[key] = normalizeEmployeeProfileField(key, value)
  }

  const { error } = await supabase.from('dir_user_profiles').insert(payload)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/user-access')
  return { ok: true, message: 'Person saved successfully.' }
}

export async function updateEmployeeProfile(formData) {
  const { supabase, isApprover } = await getActorContext()

  if (!isApprover) {
    throw new Error('Only HRGA can update employee profiles.')
  }

  const profileId = String(formData.get('profile_id') || '').trim()
  if (!profileId) {
    throw new Error('Profile id is required.')
  }

  const blockedFields = new Set([
    'profile_id',
    'id',
    'email',
    'authenticated_id',
    'role',
    'is_qc_active',
    'qc_active_date',
    'created_at',
    'updated_at',
  ])
  const payload = {}

  for (const [key, value] of formData.entries()) {
    if (blockedFields.has(key)) continue
    payload[key] = normalizeEmployeeProfileField(key, value)
  }

  const { error } = await supabase.from('dir_user_profiles').update(payload).eq('id', profileId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/user-access')
  return { ok: true, message: 'Person saved successfully.' }
}

export async function createAnnouncementBroadcast(formData) {
  const { supabase, user } = await getActorContext()

  if (!user || user.email?.toLowerCase() !== ADMIN_EMAIL) {
    throw new Error('Only admin can add announcements.')
  }

  const title = String(formData.get('title') || '').trim()
  const message = String(formData.get('message') || '').trim()
  const startDate = String(formData.get('start_date') || '').trim()
  const endDate = String(formData.get('end_date') || '').trim()
  const isActive = String(formData.get('is_active') || '').trim() === 'true'

  if (!title || !message || !startDate || !endDate) {
    throw new Error('Title, message, start date, and end date are required.')
  }

  const { error } = await supabase.from('hrd_announcement').insert({
    title,
    message,
    start_date: startDate,
    end_date: endDate,
    is_active: isActive,
  })

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/human-resources/announcement-broadcast')
}

export async function updateAnnouncementBroadcast(formData) {
  const { supabase, user } = await getActorContext()

  if (!user || user.email?.toLowerCase() !== ADMIN_EMAIL) {
    throw new Error('Only admin can update announcements.')
  }

  const announcementId = String(formData.get('announcement_id') || '').trim()
  const title = String(formData.get('title') || '').trim()
  const message = String(formData.get('message') || '').trim()
  const startDate = String(formData.get('start_date') || '').trim()
  const endDate = String(formData.get('end_date') || '').trim()
  const isActive = String(formData.get('is_active') || '').trim() === 'true'

  if (!announcementId || !title || !message || !startDate || !endDate) {
    throw new Error('Announcement id, title, message, start date, and end date are required.')
  }

  const { error } = await supabase
    .from('hrd_announcement')
    .update({
      title,
      message,
      start_date: startDate,
      end_date: endDate,
      is_active: isActive,
    })
    .eq('id', announcementId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/human-resources/announcement-broadcast')
}

export async function deleteAnnouncementBroadcast(formData) {
  const { supabase, user } = await getActorContext()

  if (!user || user.email?.toLowerCase() !== ADMIN_EMAIL) {
    throw new Error('Only admin can delete announcements.')
  }

  const announcementId = String(formData.get('announcement_id') || '').trim()
  if (!announcementId) {
    throw new Error('Announcement id is required.')
  }

  const { error } = await supabase.from('hrd_announcement').delete().eq('id', announcementId)

  if (error) {
    throw new Error(error.message)
  }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/human-resources')
  revalidatePath('/dashboard/human-resources/announcement-broadcast')
}

export async function submitLeaveRequest(formData) {
  const { supabase, user, profile, isAdmin } = await getActorContext()

  const requestType = 'LEAVE'
  const startDate = String(formData.get('start_date') || '').trim()
  const endDate = String(formData.get('end_date') || '').trim()
  const reason = String(formData.get('reason') || '').trim()
  const today = new Date().toISOString().slice(0, 10)

  if (!startDate || !endDate || !reason) {
    throw new Error('Dates and reason are required.')
  }

  if (startDate < today || endDate < today) {
    throw new Error('Leave request date cannot be earlier than today.')
  }

  if (endDate < startDate) {
    throw new Error('End date cannot be earlier than start date.')
  }

  const workingDays = await calculateLeaveWorkingDays(supabase, startDate, endDate)

  if (workingDays == null) {
    throw new Error('Unable to calculate leave days.')
  }

  if (!isAdmin && !isAdminProfile(profile)) {
    const leaveBalance = Math.max(0, Number(profile?.leave_allocation || 0) - Number(profile?.leave_used || 0))

    if (workingDays > leaveBalance) {
      throw new Error(`Leave request exceeds Leave Balance. Requested ${workingDays} day${workingDays === 1 ? '' : 's'}, available ${leaveBalance}.`)
    }
  }

  const { error } = await supabase.from('hrga_leave_requests').insert({
    employee_authenticated_id: user.id,
    employee_name_snapshot:
      profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Team',
    employee_email_snapshot: String(user.email || '').toLowerCase(),
    request_type: requestType,
    start_date: startDate,
    end_date: endDate,
    reason,
    status: 'SUBMITTED',
  })

  if (error) {
    throw new Error(error.message)
  }

  refreshHrgaPages()
}

export async function submitBirthdayGiftRequest(formData) {
  const { supabase, user, profile } = await getActorContext()

  const requestDate = String(formData.get('request_date') || '').trim()
  const itemName = String(formData.get('item_name') || '').trim()
  const size = String(formData.get('size') || '').trim().toUpperCase()

  if (!requestDate) {
    throw new Error('Request date is required.')
  }

  if (!itemName) {
    throw new Error('Item name is required.')
  }

  const birthdayWindow = getBirthdayClaimWindow(getBirthdayDateValue(profile))
  if (!birthdayWindow?.isOpen) {
    throw new Error('Birthday gift claim is only available from your birthday until H+14.')
  }

  const { data: existingRows, error: existingError } = await supabase
    .from('hrga_birthday_gift')
    .select('id')
    .eq('employee_authenticated_id', user.id)
    .gte('request_date', birthdayWindow.birthday)
    .lte('request_date', birthdayWindow.windowEnd)
    .limit(1)

  if (existingError) {
    throw new Error(existingError.message)
  }

  if ((existingRows || []).length) {
    throw new Error('Birthday gift can only be claimed once for this birthday period.')
  }

  const { error } = await supabase.from('hrga_birthday_gift').insert({
    employee_authenticated_id: user.id,
    employee_name_snapshot:
      profile?.display_name || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Team',
    employee_email_snapshot: String(user.email || '').toLowerCase(),
    request_date: requestDate,
    item_name: itemName,
    size: size || null,
    status: 'SUBMITTED',
  })

  if (error) {
    throw new Error(error.message)
  }

  refreshHrgaPages()
  revalidatePath('/dashboard')
}

export async function approveLeaveRequest(formData) {
  try {
    const { supabase, isApprover } = await getActorContext()
    if (!isApprover) return { ok: false, message: 'Only HRGA approvers can update leave requests.' }
    const requestId = String(formData.get('request_id') || '').trim()
    const nextStatus = String(formData.get('next_status') || '').trim().toUpperCase()
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId) || !['APPROVED', 'REJECTED'].includes(nextStatus)) {
      return { ok: false, message: 'Valid request id and status are required.' }
    }
    const { data: updated, error } = await supabase.rpc('hrga_set_leave_request_status', {
      p_request_id: requestId,
      p_next_status: nextStatus,
    })
    if (error) {
      console.error('HRGA leave approval failed', { code: error.code, message: error.message })
      return { ok: false, message: ['PGRST202', '42883'].includes(error.code)
        ? 'Leave approval is not configured in the database. Please contact the administrator.'
        : error.code === '42501' ? 'Your account does not have permission to approve this request.'
          : error.code === 'P0001' ? error.message : 'Leave approval failed. Please try again or contact the administrator.' }
    }
    if (!updated) return { ok: false, message: 'This leave request has already been processed. Refresh the list.' }
    refreshHrgaPages()
    return { ok: true, message: nextStatus === 'APPROVED' ? 'Leave request approved and balance updated.' : 'Leave request rejected.' }
  } catch (error) {
    console.error('HRGA leave approval failed', error)
    return { ok: false, message: 'Unable to process approval. Please check your connection and sign-in status.' }
  }
}

export async function approveBirthdayGiftRequest(formData) {
  const { supabase, isApprover } = await getActorContext()

  if (!isApprover) {
    return { ok: false, message: 'Only HRGA approvers can update birthday gift requests.' }
  }

  const requestId = String(formData.get('request_id') || '').trim()
  const nextStatus = String(formData.get('next_status') || '').trim().toUpperCase()
  const sourceType = String(formData.get('source_type') || '').trim().toUpperCase()

  if (!/^\d+$/.test(requestId) || !['APPROVED', 'REJECTED'].includes(nextStatus)) {
    return { ok: false, message: 'Valid request id and status are required.' }
  }

  const { error } = await supabase.rpc('hrga_decide_birthday_gift', {
    p_request_id: Number(requestId),
    p_next_status: nextStatus,
    p_source_type: nextStatus === 'APPROVED' ? sourceType : null,
  })

  if (error) {
    return { ok: false, message: error.message }
  }

  refreshHrgaPages()
  revalidatePath('/take-requests')
  return { ok: true, message: nextStatus === 'APPROVED' ? 'Gift approved. Birthday Gift pick task created in Restock.' : 'Gift request rejected.' }
}
