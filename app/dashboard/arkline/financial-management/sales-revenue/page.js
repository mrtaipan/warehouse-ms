import { wibDate } from '@/lib/shopee/read-utils.mjs'
import { shopeeAdmin } from '@/lib/shopee/admin'
import { notFound } from 'next/navigation'
import SalesRevenueClient from './sales-revenue-client'

export default async function SalesRevenuePage() {
  if (!await shopeeAdmin()) notFound()
  return <SalesRevenueClient today={wibDate()} />
}
