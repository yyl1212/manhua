import { readRun, startRun, stopRun } from '@/lib/ai/auto-run'
import { handle } from '@/lib/ai/http'
import { workerStatus } from '@/lib/ai/status'

export function GET(request: Request) {
  const query = new URL(request.url).searchParams
  return handle(request, () => readRun(query.get('chapterId') ?? '', Number(query.get('since') ?? 0)))
}
export function POST(request: Request) {
  return handle(request, (body) => startRun(body, workerStatus), 'create')
}
export function DELETE(request: Request) {
  return handle(request, stopRun)
}
