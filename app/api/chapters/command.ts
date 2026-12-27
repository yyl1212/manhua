import { AiFailure } from '@/lib/ai/types'
import { currentAdmin, isSameOrigin } from '@/lib/auth-http'
import { ComicError } from '@/lib/comics'
import type { Chapter } from '@/lib/types'

export type ChapterRequest = { params: Promise<{ id: string }> }

export async function command(request: Request, run: (data: unknown) => Promise<Chapter>) {
  const fail = (status: number, error: string) => Response.json({ error }, { status })
  try {
    if (!(await currentAdmin())) return fail(401, '请先登录')
    if (!isSameOrigin(request)) return fail(403, '请求来源无效')
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      return fail(400, '请提交 JSON 数据')
    }
    let data: unknown
    try {
      data = await request.json()
    } catch {
      return fail(400, '请求数据格式有误')
    }
    return Response.json(await run(data), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    if (error instanceof ComicError || error instanceof AiFailure) return fail(error.status, error.message)
    console.error('作品操作失败', error instanceof Error ? error.name : '未知错误')
    return fail(500, '本次操作未完成，请稍后重试')
  }
}
