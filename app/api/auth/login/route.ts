import { isIP } from 'node:net'
import { authenticate } from '../../../../lib/auth'
import { isSameOrigin, sessionResponse } from '../../../../lib/auth-http'

function loginSource(request: Request) {
  if (process.env.TRUST_PROXY !== '1') return 'direct'
  const address = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  return address && isIP(address) ? address : 'direct'
}

async function readCredentials(req: Request) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null
  const reader = req.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 8192) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return Response.json({ error: '请求来源无效' }, { status: 403 })
  const body = await readCredentials(req).catch(() => null)
  if (
    typeof body?.username !== 'string' ||
    typeof body?.password !== 'string' ||
    body.username.length > 128 ||
    Buffer.byteLength(body.password) > 1024
  ) {
    return Response.json({ error: '请检查登录信息' }, { status: 400 })
  }
  const result = await authenticate(body.username, body.password, loginSource(req))
  if (result.status === 429) return Response.json({ error: '登录过于频繁，请稍后再试' }, { status: 429 })
  if (result.status === 401) return Response.json({ error: '账号或密码错误' }, { status: 401 })
  return sessionResponse(result.token)
}
