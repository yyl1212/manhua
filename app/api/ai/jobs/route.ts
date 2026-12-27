import { handle } from '@/lib/ai/http'
import { enqueue, listJobs } from '@/lib/ai/jobs'
import { workerStatus } from '@/lib/ai/status'

export function GET(request: Request) {
  return handle(request, () => listJobs(new URL(request.url).searchParams.get('chapterId') ?? ''))
}
export function POST(request: Request) {
  return handle(request, (body) => enqueue(body, workerStatus), 'create')
}
