import { currentAdmin } from '@/lib/auth-http'
import { readImage } from '@/lib/images'

export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentAdmin())) return new Response(null, { status: 401 })
  const { id } = await ctx.params
  try {
    const bytes = await readImage('/api/images/' + id)
    return new Response(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' },
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}
