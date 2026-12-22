import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

export async function POST() {
  return NextResponse.json({ status: 'unavailable' }, { status: 404,
    headers: { 'Cache-Control': 'no-store' } })
}
