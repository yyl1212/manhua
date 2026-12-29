'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, BookMarked, Bookmark, ChevronLeft, ChevronRight, PencilLine } from 'lucide-react'
import { groupPages } from './page-groups'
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
  standalone?: number[]
  publicMode?: boolean
}

const widths = { 窄幅: 480, 标准: 660, 宽幅: 900 } as const
const modes = ['单页', '双页', '滚动'] as const
type Mode = (typeof modes)[number]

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
  standalone,
  publicMode = false,
}: ReaderProps) {
  const backHref = publicMode ? '/showcase' : '/studio'
  const backLabel = publicMode ? '返回展厅' : '返回工作台'
  const pageSrc = (page: number) =>
    publicMode ? `/api/showcase/media/${chapterId}?page=${page}` : `/media/${publicationId}/${page}`
  const chapterHref = (id: string) => (publicMode ? `/showcase/${id}` : `/read/${id}`)
  const manga = standalone !== undefined
  const [mode, setMode] = useState<Mode>(manga ? '单页' : '滚动')
  const [narrow, setNarrow] = useState(false)
  const [width, setWidth] = useState<number>(widths.标准)
  const [current, setCurrent] = useState(1)
  const [resume, setResume] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const effectiveMode = mode === '双页' && narrow ? '单页' : mode
  const scrolling = effectiveMode === '滚动'
  const groups =
    effectiveMode === '双页'
      ? groupPages(count, standalone ?? [])
      : Array.from({ length: count }, (_, i) => [i + 1])
  const group = groups.findIndex((pages) => pages.includes(current))
  const visible = groups[group]
  const end = visible[visible.length - 1]
  const next = groups[group + 1]?.[0]
  const previous = groups[group - 1]?.[0]
  const key = 'inkgrid:reading:' + publicationId
  const legacyKey = 'huajian:reading:' + publicationId

  useEffect(() => {
    if (!manga) return
    const small = window.matchMedia('(max-width:735px)')
    function sync() {
      setNarrow(small.matches)
    }
    sync()
    small.addEventListener('change', sync)
    return () => small.removeEventListener('change', sync)
  }, [manga])

  useEffect(() => {
    try {
      const page = Number(localStorage.getItem(key) ?? localStorage.getItem(legacyKey))
      if (Number.isInteger(page) && page > 1 && page <= count) setResume(page)
    } catch {
      /* 禁用本地存储仍允许阅读。 */
    }
  }, [key, legacyKey, count])

  const remember = useCallback(
    (page: number) => {
      setResume(page)
      try {
        localStorage.setItem(key, String(page))
      } catch {
        /* 仅本次会话记住阅读位置。 */
      }
    },
    [key],
  )

  const jump = useCallback(
    (page?: number) => {
      if (!page) return
      setCurrent(page)
      remember(page)
      if (scrolling)
        strip.current?.children[page - 1]?.scrollIntoView({ block: 'start', behavior: 'instant' })
    },
    [remember, scrolling],
  )

  function switchMode(value: Mode) {
    if (value === effectiveMode) return
    setMode(value)
    // 翻页和滚动模式沿用同一页码。
    if (value === '滚动')
      requestAnimationFrame(() =>
        strip.current?.children[current - 1]?.scrollIntoView({ block: 'start', behavior: 'instant' }),
      )
    else if (scrolling) window.scrollTo({ top: 0, behavior: 'instant' })
  }

  useEffect(() => {
    if (scrolling) return
    function turn(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.matches('input, textarea, select')))
      )
        return
      e.preventDefault()
      jump(e.key === 'ArrowLeft' ? next : previous)
    }
    window.addEventListener('keydown', turn)
    return () => window.removeEventListener('keydown', turn)
  }, [scrolling, jump, next, previous])

  useEffect(() => {
    if (!scrolling) return
    let frame = 0
    let last = 0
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
      if (window.scrollY > 0) remember(page)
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
  }, [scrolling, count, remember])

  return (
    <main className={css.reader} data-manga={manga}>
      <div className={css.intro}>
        <div className={css.links}>
          <a href={backHref}>
            <ArrowLeft />
            {backLabel}
          </a>
          {!publicMode && (
            <a href={'/studio/episodes/' + chapterId}>
              <PencilLine />
              编辑本话
            </a>
          )}
        </div>
        {number !== undefined && (
          <p>
            {workTitle}
            <span>第 {number} 话</span>
          </p>
        )}
        <h1>{title}</h1>
        {resume > 1 && (scrolling || !visible.includes(resume)) && (
          <button className={css.resume} onClick={() => jump(resume)}>
            <Bookmark />
            继续阅读 · 第 {resume} {unit}
          </button>
        )}
      </div>

      <nav className={css.toolbar} aria-label="阅读工具">
        <span className={css.position} aria-live="polite">
          <BookMarked /> 第 {visible.join('–')} {unit} <span>/ {count}</span>
        </span>
        {manga ? (
          <div className={css.modes} role="group" aria-label="阅读方式">
            {modes.map((value) => (
              <button key={value} aria-pressed={effectiveMode === value} onClick={() => switchMode(value)}>
                {value}
              </button>
            ))}
          </div>
        ) : (
          <div className={css.widths} role="group" aria-label="阅读宽度">
            {Object.entries(widths).map(([name, value]) => (
              <button key={name} aria-pressed={width === value} onClick={() => setWidth(value)}>
                {name}
              </button>
            ))}
          </div>
        )}
        {scrolling ? (
          <button className={css.top} onClick={() => window.scrollTo({ top: 0, behavior: 'instant' })}>
            <ArrowUp />
            回到顶部
          </button>
        ) : (
          <span className={css.direction}>
            <ArrowLeft />
            从右向左
          </span>
        )}
        <i style={{ width: (end / count) * 100 + '%' }} />
      </nav>

      {scrolling ? (
        <div ref={strip} className={css.strip} style={{ maxWidth: width }}>
          {Array.from({ length: count }, (_, i) => (
            <img
              key={i}
              src={pageSrc(i + 1)}
              alt={`第 ${i + 1} ${unit}`}
              width={1080}
              height={810}
              loading={i < 2 ? 'eager' : 'lazy'}
            />
          ))}
        </div>
      ) : (
        <>
          <div
            className={css.book}
            data-pair={visible.length === 2}
            onTouchStart={(e) => {
              const point = e.touches[0]
              touch.current = e.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null
            }}
            onTouchCancel={() => {
              touch.current = null
            }}
            onTouchEnd={(e) => {
              const start = touch.current
              touch.current = null
              if (
                !start ||
                e.touches.length ||
                e.changedTouches.length !== 1 ||
                (window.visualViewport?.scale ?? 1) > 1
              )
                return
              const dx = e.changedTouches[0].clientX - start.x
              const dy = e.changedTouches[0].clientY - start.y
              if (Math.abs(dx) > Math.max(40, 1.5 * Math.abs(dy))) jump(dx > 0 ? next : previous)
            }}
          >
            {visible.map((page) => (
              <img
                key={page}
                src={pageSrc(page)}
                alt={`第 ${page} 页`}
                draggable={false}
              />
            ))}
          </div>
          <nav aria-label="翻页" className={css.turns}>
            <button disabled={!next} onClick={() => jump(next)}>
              <ChevronLeft />
              下一页
            </button>
            <small>
              <span>按左方向键翻到下一页</span>
              <span>向右滑动翻到下一页</span>
            </small>
            <button disabled={!previous} onClick={() => jump(previous)}>
              上一页
              <ChevronRight />
            </button>
          </nav>
        </>
      )}

      {(scrolling || end === count) && (
        <footer className={css.footer}>
          <p>{number !== undefined && !nextId ? '已读至最新一话' : '本话完'}</p>
          <div>
            {previousId && (
              <a href={chapterHref(previousId)}>
                {manga ? <ChevronRight /> : <ChevronLeft />}
                上一话
              </a>
            )}
            <a href={backHref}>{backLabel}</a>
            {nextId && (
              <a className={css.next} href={chapterHref(nextId)}>
                下一话
                {manga ? <ChevronLeft /> : <ChevronRight />}
              </a>
            )}
          </div>
        </footer>
      )}
    </main>
  )
}
