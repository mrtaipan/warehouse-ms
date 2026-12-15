import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { loadAccessContext } from '@/utils/access-control'
import { getRoleLockedGroup, hasPermission } from '@/utils/permissions'
import WarehouseLoansClient from '@/components/warehouse-loans-client'

export default async function ProductLoanRequestPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { role, permissions, isAdmin } = await loadAccessContext(supabase, user, 'role')
  const canRequest = hasPermission(permissions, 'storage.location.product_loans.add', isAdmin)
  if (!canRequest) redirect('/dashboard')

  const { data: productRows } = await supabase.from('arkline_dir_products')
    .select('sku_induk,nama_produk,is_active')
    .eq('is_active', true)
    .order('nama_produk')

  const arklineProducts = (productRows || []).map((row) => {
    const sku = String(row.sku_induk || '').trim().toUpperCase()
    const productName = String(row.nama_produk || '').trim().toUpperCase()
    return {
      sku,
      productName,
      label: sku && productName ? `${sku} | ${productName}` : sku || productName,
      isActive: row.is_active !== false,
    }
  }).filter((row) => row.isActive && row.sku && row.productName)

  const lockedGroup = ['arkline_staff', 'arkline_merchandiser'].includes(role)
    ? 'ARKLINE'
    : getRoleLockedGroup(role)

  return <WarehouseLoansClient
    currentUserId={user.id}
    canManage={false}
    canRequest={canRequest}
    isAdmin={isAdmin}
    defaultGroup={lockedGroup || 'MOB'}
    arklineProducts={arklineProducts}
    openNewRequestOnMount
    requestOnly
  />
}
