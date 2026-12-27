import { currentAdmin } from '@/lib/auth-http'
import { getPublication } from '@/lib/comics'
import { comicPages } from '@/lib/layout'
import { readPage } from '@/lib/publication'

export async function GET(_: Request, ctx: { params: Promise<{ publicationId: string; page: string }> }) {
  if (!(await currentAdmin())) return new Response(null, { status: 401 })
  const { publicationId, page } = await ctx.params
  const chapter = await getPublication(publicationId)
  if (!chapter || !/^[1-9]\d?$/.test(page) || Number(page) > comicPages(chapter.panels).length)
    return new Response(null, { status: 404 })
  const file = await readPage(publicationId, Number(page) - 1).catch(() => null)
  if (!file) return new Response(null, { status: 404 })
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
    },
  })
}
