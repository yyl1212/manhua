'use client'

import { useMemo, useState } from 'react'
import { ArrowLeft, BookOpen, RefreshCw } from 'lucide-react'
import { chunkStory } from '@/lib/ai/story-chunks'
import type { Chapter } from '@/lib/types'
import css from './Outline.module.css'

export default function OutlineView({
  workId,
  workTitle,
  mode,
  chapters,
}: {
  workId: string
  workTitle: string
  mode: 'single' | 'serial'
  chapters: Chapter[]
}) {
  const [activeId, setActiveId] = useState(chapters[0]?.id ?? '')
  const [chunkIdx, setChunkIdx] = useState(0)
  const [recap, setRecap] = useState('')
  const [basedOn, setBasedOn] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const active = chapters.find((c) => c.id === activeId) ?? chapters[0]
  const chunks = useMemo(() => (active ? chunkStory(active.story, 1500) : []), [active])
  const currentChunk = chunks[chunkIdx] ?? chunks[0] ?? null
  const painted = active ? active.panels.filter((p) => p.image).length : 0
  const total = active ? active.panels.length : 0

  async function loadRecap() {
    if (!active) return
    setBusy(true)
    setMsg('')
    try {
      const res = await fetch(`/api/chapters/${active.id}/recap`, { cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || '汇总失败')
      setRecap(data.recap || '')
      setBasedOn(data.basedOnChapters || [])
      setMsg(data.recap ? `已汇总前 ${data.basedOnChapters.length} 话前情` : '当前为第 1 话或无前序内容')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '汇总失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.shell}>
      <header className={css.topbar}>
        <div className={css.leftHead}>
          <a href="/studio" className={css.back}>
            <ArrowLeft size={15} />
          </a>
          <span className={css.seal}>格</span>
          <strong>墨格</strong>
          <i className={css.div} />
          <span>{workTitle} · 大纲与前情</span>
        </div>
        <nav className={css.nav}>
          <a href={`/studio/works/${workId}/bible`}>设定集</a>
          <a aria-current="page" href={`/studio/works/${workId}/outline`}>
            大纲
          </a>
          {active && <a href={`/studio/episodes/${active.id}/desk`}>纸桌绘稿</a>}
        </nav>
      </header>

      <div className={css.body}>
        <aside className={css.rail}>
          <small className={css.label}>{mode === 'serial' ? '连载结构' : '单篇作品'}</small>
          <h2>{workTitle}</h2>
          <div className={css.epList}>
            {chapters.map((c) => {
              const on = c.id === active?.id
              const done = c.panels.filter((p) => p.image).length
              return (
                <button
                  key={c.id}
                  type="button"
                  className={on ? css.epOn : css.ep}
                  onClick={() => {
                    setActiveId(c.id)
                    setChunkIdx(0)
                    setRecap('')
                    setBasedOn([])
                    setMsg('')
                  }}
                >
                  <small>第 {c.number} 话</small>
                  <strong>{c.title}</strong>
                  <span>
                    {c.publicationId ? '已上架' : '草稿'} · {done}/{c.panels.length} 格已绘
                  </span>
                </button>
              )
            })}
          </div>
        </aside>

        <main className={css.center}>
          {active ? (
            <div className={css.sheet}>
              <div className={css.sheetHead}>
                <div>
                  <h1>
                    第 {active.number} 话 · {active.title}
                  </h1>
                  <p>长故事语义分段预览，按段落换行与句末安全切分。</p>
                </div>
                <div className={css.headBtns}>
                  <a href={`/studio/episodes/${active.id}`} className={css.ghostBtn}>
                    打开分镜
                  </a>
                  <a href={`/studio/episodes/${active.id}/desk`} className={css.fireBtn}>
                    进入纸桌
                  </a>
                </div>
              </div>

              {chunks.length > 0 && (
                <div className={css.chunkRow}>
                  {chunks.map((ch) => (
                    <button
                      key={ch.index}
                      type="button"
                      className={currentChunk?.index === ch.index ? css.chipOn : css.chip}
                      onClick={() => setChunkIdx(ch.index)}
                    >
                      第 {ch.index + 1} 段（{ch.start + 1}–{ch.end}）
                    </button>
                  ))}
                </div>
              )}

              {currentChunk ? (
                <article className={css.storyBlock}>
                  <small>当前选中 · 第 {currentChunk.index + 1} 段原文</small>
                  <p>{currentChunk.text}</p>
                </article>
              ) : (
                <p className={css.empty}>本话还没有填写故事原文。</p>
              )}

              <h3>本话画格进度（{painted} / {total}）</h3>
              <div className={css.progTrack}>
                <i style={{ width: total ? `${Math.round((painted / total) * 100)}%` : '0%' }} />
              </div>

              <div className={css.beats}>
                {active.panels.map((p, i) => (
                  <div key={p.id} className={css.beatRow}>
                    <span className={css.beatIdx}>格 {String(i + 1).padStart(2, '0')}</span>
                    <div className={css.beatCopy}>
                      <strong>{p.description || '未填写画面描述'}</strong>
                      {p.dialogue && <small>「{p.dialogue}」</small>}
                    </div>
                    <em className={p.image ? css.doneTag : css.todoTag}>
                      {p.image ? '已配图' : '待绘'}
                    </em>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className={css.empty}>暂无章节</p>
          )}
        </main>

        <aside className={css.right}>
          <h3>跨话前情与连续性账本</h3>
          <small className={css.meta}>离线汇总前序章节角色、场景、道具状态与尾句</small>
          <button
            type="button"
            className={css.recapBtn}
            disabled={busy || !active}
            onClick={() => void loadRecap()}
          >
            <RefreshCw size={14} className={busy ? 'spin' : undefined} />
            {busy ? '汇总中…' : '自动汇总前序前情'}
          </button>
          {msg && <p className={css.msg}>{msg}</p>}
          {recap ? (
            <pre className={css.recapBox}>{recap}</pre>
          ) : (
            <div className={css.recapEmpty}>
              <BookOpen size={24} strokeWidth={1.3} />
              <span>点击上方按钮生成本话参考前情</span>
            </div>
          )}
          <div className={css.budget}>
            预算：{Array.from(recap).length} / 2000 字
            {basedOn.length > 0 && ` · 基于第 ${basedOn.join('、')} 话`}
          </div>
        </aside>
      </div>
    </div>
  )
}
