import { handle, type Context } from '@/lib/ai/http'
import { getSettings, saveSettings } from '@/lib/ai/settings'
export function GET(request: Request, { params }: Context) {
  return handle(request, async () => getSettings((await params).id))
}
export function PUT(request: Request, { params }: Context) {
  return handle(request, async (body) => saveSettings((await params).id, body))
}
