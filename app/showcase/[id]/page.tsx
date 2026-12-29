import { notFound } from 'next/navigation'
import { getPublicChapter } from '@/lib/showcase'
import Logo from '@/components/Logo'
import css from '../Showcase.module.css'

export const dynamic = 'force-dynamic'

export default async function PublicReaderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const chapter = await getPublicChapter(id)
  if (!chapter) notFound()
  const pages = Array.from({ length: chapter.pageCount }, (_, i) => i + 1)

  return (
    <div className={css.shell}>
      <header className={css.header}>
        <div className={css.headerInner}>
          <a href="/showcase" className={css.brand}>
            <Logo />
            <span className={css.tag}>返回展厅</span>
          </a>
          <span className={css.readerMeta}>
            {chapter.mode === 'serial' ? `${chapter.workTitle} · 第 ${chapter.number} 话` : chapter.title}
          </span>
        </div>
      </header>
      <main className={css.readerMain}>
        <div className={css.readerHead}>
          <h1>{chapter.title}</h1>
          <small>
            {chapter.topics.join(' / ') || '漫画'} · 共 {chapter.pageCount} 页
          </small>
        </div>
        <div className={css.readerStack}>
          {pages.map((page) => (
            <img
              key={page}
              loading={page === 1 ? 'eager' : 'lazy'}
              src={`/api/showcase/media/${chapter.id}?page=${page}`}
              alt={`${chapter.title} 第 ${page} 页`}
            />
          ))}
        </div>
      </main>
    </div>
  )
}
