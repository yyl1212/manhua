import { rm } from 'node:fs/promises'
import { NextRequest } from 'next/server'
import { AdminInputError, changePassword, sessionAdmin } from '../../../../lib/auth'
import { isSameOrigin, sessionCookieName, sessionResponse } from '../../../../lib/auth-http'

function fail(status: number, error: string) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function readPasswords(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null
  const reader = req.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 16384) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  return JSON.parse(raw)
}

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return fail(403, '请求来源无效')
  const { cookies } = new NextRequest(req.url, { headers: req.headers })
  const token = cookies.get(sessionCookieName())?.value
  if (!token || !(await sessionAdmin(token))) return fail(401, '登录已失效，请重新登录')
  const body = await readPasswords(req).catch(() => null)
  if (
    typeof body?.currentPassword !== 'string' ||
    typeof body?.newPassword !== 'string' ||
    Object.keys(body).length !== 2
  )
    return fail(400, '请检查密码格式')
  try {
    const status = await changePassword(token, body.currentPassword, body.newPassword)
    if (status === 401) return fail(401, '登录已失效，请重新登录')
    if (status === 429) return fail(429, '尝试过于频繁，请稍后再试')
    if (status === 400) return fail(400, '当前密码不正确')
  } catch (error) {
    if (error instanceof AdminInputError) return fail(400, error.message)
    return fail(500, '密码修改失败，请稍后再试')
  }
  if (!process.env.DATABASE_URL) {
    await rm('.local/管理员登录.txt', { force: true }).catch(() => {
      console.error('密码已更新，请手动移除失效的本机管理员凭据文件。')
    })
  }
  return sessionResponse('')
}
