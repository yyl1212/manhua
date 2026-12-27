import { handle, type Context } from '@/lib/ai/http'
import { applyResult } from '@/lib/ai/apply'
export function POST(request: Request, { params }: Context) {
  return handle(request, async (body) => applyResult((await params).id, body))
}
