import { currentAdmin } from '@/lib/auth-http'
import { getPublication } from '@/lib/comics'
import { readPage } from '@/lib/publication'

export async function GET(_: Request, ctx: { params: Promise<{ publicationId: string; page: string }> }) {
  if (!(await currentAdmin())) return new Response(null, { status: 401 })
  const { publicationId, page } = await ctx.params
  const chapter = await getPublication(publicationId)
  const panel = chapter?.panels[Number(page) - 1]
  if (!panel || !/^[1-9]\d?$/.test(page)) return new Response(null, { status: 404 })
  const file = await readPage(publicationId, Number(page) - 1).catch(() => null)
  if (!file) return new Response(null, { status: 404 })
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
    },
  })
}
