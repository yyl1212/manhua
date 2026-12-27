import { handle, type Context } from '@/lib/ai/http'
import { cancelJob } from '@/lib/ai/status'
import { getJob } from '@/lib/ai/jobs'
export function POST(request: Request, { params }: Context) {
  return handle(request, async () => {
    const { id } = await params
    await cancelJob(id)
    return { ok: true, status: (await getJob(id)).status }
  })
}
