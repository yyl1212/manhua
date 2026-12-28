import { currentAdmin } from '@/lib/auth-http'
import { getPublished, getPublication } from '@/lib/comics'
import { readPage } from '@/lib/publication'
import { buildArchive } from '@/lib/render'
import { buildBook } from '@/lib/book-export'
import { comicPages, isManga } from '@/lib/layout'

const mime = { zip: 'application/zip', pdf: 'application/pdf', cbz: 'application/vnd.comicbook+zip' }

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentAdmin())) return new Response(null, { status: 401 })
  const format = new URL(req.url).searchParams.get('format') ?? 'zip'
  if (format !== 'zip' && format !== 'pdf' && format !== 'cbz')
    return new Response('不支持的导出格式。', { status: 400 })
  const chapter = await getPublished((await ctx.params).id)
  if (!chapter?.publicationId) return new Response('请先上架至私人书架。', { status: 404 })
  const version = chapter.publicationId
  try {
    const bytes =
      format === 'zip'
        ? await buildArchive(chapter, (index) => readPage(version, index))
        : await buildBook(
            format,
            await Promise.all(comicPages(chapter.panels).map((_, i) => readPage(version, i))),
            chapter.panels.some((p) => isManga(p.frame?.layout)),
          )
    if (!(await getPublication(version))) return new Response('书架版已变更，请重新导出。', { status: 409 })
    const suffix = format === 'zip' ? '-公众号.zip' : '.' + format
    const name = encodeURIComponent(chapter.title.replace(/[\\/]/g, '-') + suffix).replace(/'/g, '%27')
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': mime[format],
        'Content-Disposition': "attachment; filename*=UTF-8''" + name,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch {
    return new Response('成品导出失败，请检查书架版是否完整。', { status: 422 })
  }
}
