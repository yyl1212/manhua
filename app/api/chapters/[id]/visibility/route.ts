import { handle, type Context } from '@/lib/ai/http'
import { getChapterVisibilityState, setChapterVisibility } from '@/lib/showcase'

export function GET(request: Request, { params }: Context) {
  return handle(request, async () => getChapterVisibilityState((await params).id))
}

export function PUT(request: Request, { params }: Context) {
  return handle(request, async (body) => setChapterVisibility((await params).id, body))
}
