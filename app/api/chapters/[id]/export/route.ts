import { currentAdmin } from '@/lib/auth-http'
import { getPublished, getPublication } from '@/lib/comics'
import { readPage } from '@/lib/publication'
import { buildArchive } from '@/lib/render'

export async function GET(_: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentAdmin())) return new Response(null, { status: 401 })
  const chapter = await getPublished((await ctx.params).id)
  if (!chapter?.publicationId) return new Response('请先上架至私人书架。', { status: 404 })
  try {
    const bytes = await buildArchive(chapter, (index) => readPage(chapter.publicationId!, index))
    if (!(await getPublication(chapter.publicationId)))
      return new Response('书架版已变更，请重新导出。', { status: 409 })
    const name = encodeURIComponent(chapter.title.replace(/[\\/]/g, '-') + '-公众号.zip')
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': "attachment; filename*=UTF-8''" + name,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch {
    return new Response('素材包制作失败，请检查图片与对白。', { status: 422 })
  }
}
