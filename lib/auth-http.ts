import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { NextResponse } from 'next/server'
import { sessionAdmin, sessionSeconds } from './auth'

function appOrigin() {
  const site = new URL(process.env.APP_ORIGIN || 'http://127.0.0.1:3000')
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(site.hostname)
  if (site.protocol !== 'https:' && !(local && site.protocol === 'http:')) {
    throw new Error('APP_ORIGIN 需要使用 HTTPS 或本地回环地址。')
  }
  return site
}

export function isSameOrigin(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site')
  return (!site || site === 'same-origin') && req.headers.get('origin') === appOrigin().origin
}

export function sessionCookieName() {
  return appOrigin().protocol === 'https:' ? '__Host-manhua' : 'manhua-local'
}

export function sessionResponse(token: string) {
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
  response.cookies.set(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: appOrigin().protocol === 'https:',
    path: '/',
    maxAge: token ? sessionSeconds : 0,
  })
  return response
}

export async function currentAdmin(): Promise<string | null> {
  return sessionAdmin((await cookies()).get(sessionCookieName())?.value)
}

export async function requireAdmin(): Promise<string> {
  const admin = await currentAdmin()
  if (!admin) redirect('/login')
  return admin
}
