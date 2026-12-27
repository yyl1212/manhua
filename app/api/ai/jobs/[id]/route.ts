import { handle, type Context } from '@/lib/ai/http'
import { getJob } from '@/lib/ai/jobs'
export function GET(request: Request, { params }: Context) {
  return handle(request, async () => getJob((await params).id))
}
