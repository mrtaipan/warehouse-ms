import { wibDate } from '@/lib/shopee/read-utils.mjs'
import SalesRevenueClient from './sales-revenue-client'

export default function SalesRevenuePage() {
  return <SalesRevenueClient today={wibDate()} />
}
