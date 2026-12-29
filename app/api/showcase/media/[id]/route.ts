import { getPublicChapter } from '@/lib/showcase'
import { readPage } from '@/lib/publication'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const chapter = await getPublicChapter(id)
  if (!chapter) return new Response('Not Found', { status: 404 })
  const url = new URL(request.url)
  const page = Number(url.searchParams.get('page') || '1')
  if (!Number.isInteger(page) || page < 1 || page > chapter.pageCount) {
    return new Response('Not Found', { status: 404 })
  }
  try {
    const bytes = await readPage(chapter.publicationId, page - 1)
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return new Response('Not Found', { status: 404 })
  }
}
