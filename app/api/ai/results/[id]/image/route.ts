import { handle, type Context } from '@/lib/ai/http'
import { readCandidate } from '@/lib/ai/assets'
export function GET(request: Request, { params }: Context) {
  return handle(request, async () => {
    const bytes = await readCandidate((await params).id)
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' },
    })
  })
}
