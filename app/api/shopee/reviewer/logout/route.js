import { NextResponse } from 'next/server'
import { REVIEWER_COOKIE } from '@/lib/shopee/reviewer'

export async function POST(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
  }
  const response = NextResponse.redirect(new URL('/shopee-review', request.url), 303)
  response.cookies.set(REVIEWER_COOKIE, '', { httpOnly: true,
    secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 0 })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
