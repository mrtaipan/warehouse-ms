export async function loadPackingTargetDate(client, grnNumber) {
  const normalizedGrn = String(grnNumber || '').trim()
  if (!normalizedGrn) return null

  const { data, error } = await client.from('operations_calendar_targets')
    .select('target_date')
    .eq('division_key', 'packing')
    .eq('grn_number', normalizedGrn)
    .order('created_at', { ascending: false })
    .limit(1)

  if (error) throw new Error(error.message)
  return data?.[0]?.target_date || null
}
