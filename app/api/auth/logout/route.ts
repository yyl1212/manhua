import { NextRequest } from 'next/server'
import { revokeSession } from '../../../../lib/auth'
import { isSameOrigin, sessionCookieName, sessionResponse } from '../../../../lib/auth-http'

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return Response.json({ error: '请求来源无效' }, { status: 403 })
  const { cookies } = new NextRequest(req.url, { headers: req.headers })
  await revokeSession(cookies.get(sessionCookieName())?.value)
  return sessionResponse('')
}
