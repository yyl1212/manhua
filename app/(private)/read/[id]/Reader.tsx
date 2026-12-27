'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, BookMarked, Bookmark, ChevronLeft, ChevronRight, PencilLine } from 'lucide-react'
import css from './Reader.module.css'

type ReaderProps = {
  chapterId: string
  publicationId: string
  count: number
  unit: '格' | '页'
  title: string
  workTitle: string
  number?: number
  previousId?: string
  nextId?: string
}

const widths = { 窄幅: 480, 标准: 660, 宽幅: 900 } as const

export default function Reader({
  chapterId,
  publicationId,
  title,
  workTitle,
  count,
  unit,
  number,
  previousId,
  nextId,
}: ReaderProps) {
  const [width, setWidth] = useState<number>(widths.标准)
  const [current, setCurrent] = useState(1)
  const [resume, setResume] = useState(0)
  const strip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const key = 'huajian:reading:' + publicationId
    try {
      const page = Number(localStorage.getItem(key))
      if (Number.isInteger(page) && page > 1 && page <= count) setResume(page)
    } catch {
      /* 禁用本地存储仍允许阅读。 */
    }

    let frame = 0
    let last = 1
    function measure() {
      frame = 0
      if (!strip.current) return
      const panels = strip.current.children
      const marker = Math.max(136, window.innerHeight * 0.45)
      let page = 1
      if (window.scrollY > 0) {
        while (page < count && panels[page].getBoundingClientRect().top <= marker) page++
        if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) page = count
      }
      if (last === page) return
      last = page
      setCurrent(page)
      // 回到页首查找章节信息时保留刚才的位置，继续阅读可跳回。
      if (window.scrollY === 0) return
      setResume(page)
      try {
        localStorage.setItem(key, String(page))
      } catch {
        /* 仅本次会话记住阅读位置。 */
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      cancelAnimationFrame(frame)
    }
  }, [publicationId, count])

  return (
    <main className={css.reader}>
      <div className={css.intro}>
        <div className={css.links}>
          <a href="/">
            <ArrowLeft />
            回到书架
          </a>
          <a href={'/studio/episodes/' + chapterId}>
            <PencilLine />
            编辑本话
          </a>
        </div>
        {number !== undefined && (
          <p>
            {workTitle}
            <span>第 {number} 话</span>
          </p>
        )}
        <h1>{title}</h1>
        {resume > 1 && (
          <button
            className={css.resume}
            onClick={() =>
              strip.current?.children[resume - 1]?.scrollIntoView({ block: 'start', behavior: 'instant' })
            }
          >
            <Bookmark />
            继续阅读 · 第 {resume} {unit}
          </button>
        )}
      </div>

      <nav className={css.toolbar} aria-label="阅读工具">
        <span className={css.position}>
          <BookMarked /> 第 {current} {unit} <span>/ {count}</span>
        </span>
        <div className={css.widths} role="group" aria-label="阅读宽度">
          {Object.entries(widths).map(([name, value]) => (
            <button key={name} aria-pressed={width === value} onClick={() => setWidth(value)}>
              {name}
            </button>
          ))}
        </div>
        <button className={css.top} onClick={() => window.scrollTo({ top: 0, behavior: 'instant' })}>
          <ArrowUp />
          回到顶部
        </button>
        <i style={{ width: (current / count) * 100 + '%' }} />
      </nav>

      <div ref={strip} className={css.strip} style={{ maxWidth: width }}>
        {Array.from({ length: count }, (_, i) => (
          <img
            key={i}
            src={'/media/' + publicationId + '/' + (i + 1)}
            alt={`第 ${i + 1} ${unit}`}
            width={1080}
            height={810}
            loading={i < 2 ? 'eager' : 'lazy'}
          />
        ))}
      </div>

      <footer className={css.footer}>
        <p>{number !== undefined && !nextId ? '已读至最新一话' : '本话完'}</p>
        <div>
          {previousId && (
            <a href={'/read/' + previousId}>
              <ChevronLeft />
              上一话
            </a>
          )}
          <a href="/">回到书架</a>
          {nextId && (
            <a className={css.next} href={'/read/' + nextId}>
              下一话
              <ChevronRight />
            </a>
          )}
        </div>
      </footer>
    </main>
  )
}
