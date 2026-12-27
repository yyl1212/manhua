import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth-http'
import { getPublished, listPublished } from '@/lib/comics'
import { comicPages } from '@/lib/layout'
import Reader from './Reader'

export default async function ReadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  const chapter = await getPublished(id)
  if (!chapter?.publicationId) notFound()

  const serial = chapter.mode === 'serial'
  const others = serial
    ? (await listPublished())
        .filter((item) => item.workId === chapter.workId && item.id !== chapter.id)
        .sort((a, b) => a.number - b.number)
    : []
  const previous = others.filter((item) => item.number < chapter.number).at(-1)
  const next = others.find((item) => item.number > chapter.number)

  const count = comicPages(chapter.panels).length
  return (
    <Reader
      key={chapter.publicationId}
      chapterId={chapter.id}
      publicationId={chapter.publicationId}
      title={chapter.title}
      workTitle={chapter.workTitle}
      count={count}
      unit={count === chapter.panels.length ? '格' : '页'}
      number={serial ? chapter.number : undefined}
      previousId={previous?.id}
      nextId={next?.id}
    />
  )
}
