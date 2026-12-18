import { NextResponse } from 'next/server'
import { reviewerPasswordValid, reviewerSession, REVIEWER_COOKIE } from '@/lib/shopee/reviewer'

export const runtime = 'nodejs'

export async function POST(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
  }
  const form = await request.formData().catch(() => null)
  const username = form?.get('username')
  const password = form?.get('password')
  if (!reviewerPasswordValid(username, password)) {
    return NextResponse.redirect(new URL('/shopee-review?error=invalid', request.url), 303)
  }
  const session = reviewerSession()
  if (!session) return NextResponse.redirect(new URL('/shopee-review?error=unavailable', request.url), 303)
  const response = NextResponse.redirect(new URL('/shopee-review', request.url), 303)
  response.cookies.set(REVIEWER_COOKIE, session.value, { httpOnly: true,
    secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: session.maxAge })
  response.headers.set('Cache-Control', 'no-store')
  return response
}
