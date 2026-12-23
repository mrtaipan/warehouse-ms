import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { loadAccessContext } from '@/utils/access-control'
import { shopeeConfig, shopeeEnvironment } from '@/lib/shopee/client'
import { addOrderTiming, createOrderTiming } from '@/lib/shopee/order-timing.mjs'

export const runtime = 'nodejs'
export const maxDuration = 60

const reply = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'no-store' },
})

export async function GET(request) {
  const client = await createClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError || !user) return reply({ status: 'unauthorized' }, 401)
  const access = await loadAccessContext(client, user)
  if (access.profileError || access.permissionsError || (!access.isAdmin &&
    !access.permissionSet.has('arkline.financial_management.live_reporting.view'))) {
    return reply({ status: 'forbidden' }, 403)
  }

  const period = new URL(request.url).searchParams.get('period') || 'all'
  if (period !== 'all' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
    return reply({ status: 'invalid_period' }, 400)
  }

  try {
    const environment = shopeeEnvironment(shopeeConfig())
    const db = createAdminClient()
    const bins = createOrderTiming()
    let offset = 0
    let total = 0
    // Paginate past PostgREST's row limit; only aggregate counts leave the server.
    while (true) {
      let query = db.from('shopee_order_cache').select('created_at')
        .eq('environment', environment).not('created_at', 'is', null)
        .not('status', 'in', '(CANCELLED,UNPAID)')
        .order('shop_id').order('order_sn').range(offset, offset + 999)
      if (period !== 'all') {
        const [year, month] = period.split('-').map(Number)
        const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
        query = query.gte('created_at', `${period}-01T00:00:00+07:00`)
          .lt('created_at', `${next}-01T00:00:00+07:00`)
      }
      const { data, error } = await query
      if (error) return reply({ status: 'cache_unavailable' }, 502)
      for (const order of data || []) if (addOrderTiming(bins, order.created_at)) total += 1
      if (!data || data.length < 1000) break
      offset += data.length
    }
    return reply({ status: 'ok', bins, total, timezone: 'Asia/Jakarta' })
  } catch {
    return reply({ status: 'configuration_error' }, 503)
  }
}
