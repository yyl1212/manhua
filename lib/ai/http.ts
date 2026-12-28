import { currentAdmin, isSameOrigin } from '../auth-http'
import { ComicError } from '../comics'
import { requireLocal, migrated, runsInstalled } from './db'
import { workerStatus } from './status'
import { AiFailure, type AiStatus } from './types'

const headers = { 'Cache-Control': 'private, no-store' }
const maxSize = 128 * 1024
export type Context = { params: Promise<{ id: string }> }

export async function readCommand(req: Request): Promise<unknown> {
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new AiFailure('NOT_JSON', '请提交 JSON 数据', 415)
  const tooLarge = new AiFailure('TOO_LARGE', '设置或提案过长，请精简至 128 KiB 以内。', 413)
  if (Number(req.headers.get('content-length')) > maxSize) throw tooLarge
  const reader = req.body?.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  if (reader)
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.byteLength
      if (n > maxSize) {
        void reader.cancel().catch(() => undefined)
        throw tooLarge
      }
      parts.push(value)
    }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)))
  } catch {
    throw new AiFailure('INVALID_JSON', '请求数据格式有误')
  }
}

async function checkEnabled() {
  await requireLocal()
  if (!(await migrated()) || !(await runsInstalled()))
    throw new AiFailure('MIGRATION', '请先运行 npm run ai:migrate', 503)
}
export async function status(): Promise<AiStatus> {
  try {
    await checkEnabled()
    return await workerStatus()
  } catch (e) {
    const reason = e instanceof AiFailure ? e.message : '本机 AI 尚未就绪'
    return { enabled: false, online: false, storyboard: reason, image: reason }
  }
}
export async function handle(
  req: Request,
  run: (input: unknown) => Promise<unknown>,
  mode: 'status' | 'request' | 'create' = 'request',
) {
  try {
    if (!(await currentAdmin())) throw new AiFailure('UNAUTHORIZED', '请先登录', 401)
    if (req.method !== 'GET' && !isSameOrigin(req)) throw new AiFailure('ORIGIN', '请求来源无效', 403)
    if (mode !== 'status') await checkEnabled()
    const result = await run(req.method === 'GET' ? undefined : await readCommand(req))
    if (result instanceof Response) return result
    return Response.json(result, { status: mode === 'create' ? 202 : 200, headers })
  } catch (err) {
    const failure =
      err instanceof AiFailure
        ? err
        : err instanceof ComicError
          ? new AiFailure('DRAFT', err.message, err.status)
          : new AiFailure('INTERNAL', '操作未完成，请检查本机服务后重试。', 500)
    return Response.json({ error: failure.message, code: failure.code }, { status: failure.status, headers })
  }
}
