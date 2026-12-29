'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  BookUp,
  Brush,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  History,
  ImagePlus,
  Images,
  MessageCircle,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react'
import type { Chapter, Panel } from '@/lib/types'
import {
  comicPages,
  layouts,
  layoutNames,
  makeFrames,
  isManga,
  mangaLayouts,
  pageSize,
  type Layout,
} from '@/lib/layout'
import type { MangaOptions } from '@/lib/manga'
import MangaBoard, { MangaPage } from './manga/MangaBoard'
import { RatioSelect } from './ai/FramePlanner'
import { applyStoryboard, splitStory } from '@/lib/split'
import AiStudio, { type AiTab } from './ai/AiStudio'
import { isActive, useAiActivity } from './ai/activity'
import { AutoRunBar, runsUrl, useAutoRun } from './ai/AutoRun'
import VisibilityControl from './VisibilityControl'
import { AiFailure } from '@/lib/ai/types'
import type { AutoState } from '@/lib/ai/auto-types'
import css from './ChapterEditor.module.css'

type Modal = 'split' | 'delete' | 'publish' | 'unpublish' | 'preview' | 'saveAi'
const number = (n: number) => String(n).padStart(2, '0')
const label = { explain: '知识科普', daily: '生活四格', drama: '剧情连载', free: '自由创作' }

function PanelPreview({ panel, position }: { panel: Panel; position: number }) {
  return (
    <figure className={css.figure} data-framed={!!panel.frame}>
      <div className={css.art} style={{ aspectRatio: panel.frame?.ratio.replace(':', '/') }}>
        {panel.image ? (
          <img alt={panel.description || `第 ${position} 格`} src={panel.image} />
        ) : (
          <div className={css.sketch}>{panel.description || '尚未配图'}</div>
        )}
      </div>
      {panel.dialogue && <figcaption>{panel.dialogue}</figcaption>}
    </figure>
  )
}

export default function ChapterEditor({ initial }: { initial: Chapter }) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState(initial)
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [modal, setModal] = useState<Modal | null>(null)
  const [ai, setAi] = useState<AiTab | null>(null)
  const [pendingTab, setPendingTab] = useState<AiTab>('story')
  const [resplit, setResplit] = useState(false)
  const activity = useAiActivity(initial.id, Boolean(ai))
  const enabled = activity.status?.enabled
  const auto = useAutoRun(initial.id, saved.revision, !!enabled)
  const activeCount = activity.jobs.filter(isActive).length
  const dialog = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const { panels } = draft
  const current = panels[index]
  const pages = comicPages(panels)
  const uniform = panels.every((p) => p.frame?.layout === current.frame?.layout)
  const layout = uniform ? current.frame?.layout : undefined
  const pageNumber = pages.findIndex((rows) => rows.some((row) => row.includes(current))) + 1
  const manga = isManga(current.frame?.layout)
  const rows = pages[pageNumber - 1]
  const first = panels.indexOf(rows[0][0])
  const missing = panels.filter((p) => !p.image).length
  const dirty =
    resplit ||
    draft.title !== saved.title ||
    draft.story !== saved.story ||
    JSON.stringify(panels) !== JSON.stringify(saved.panels)
  const base = '/api/chapters/' + initial.id
  const live = Boolean(saved.publicationId)
  const locked = Boolean(busy) || auto.running
  const publishLabel = live ? '更新书架' : '上架书架'

  // 只接收本轮写入的较新草稿。其他标签页触发生成时保留本页未保存的输入。
  const generated = auto.state?.update?.chapter
  useEffect(() => {
    if (!generated || generated.revision <= saved.revision || conflict || ai || busy) return
    if (dirty || (modal && modal !== 'preview')) {
      setConflict(true)
      return
    }
    setSaved(generated)
    setDraft(generated)
    setIndex((i) => Math.min(i, generated.panels.length - 1))
    setError('')
  }, [generated, saved.revision, dirty, busy, ai, modal, conflict])

  useEffect(() => {
    if (!dirty && !busy) return
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    function leave(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (
        !link ||
        link.hasAttribute('download') ||
        link.getAttribute('target') === '_blank' ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      if (!window.confirm('本话还有未保存的内容，确定要离开吗？')) {
        event.preventDefault()
        event.stopPropagation()
      } else {
        window.removeEventListener('beforeunload', beforeUnload)
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('click', leave, true)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('click', leave, true)
    }
  }, [dirty, busy])

  useEffect(() => {
    if (modal) dialog.current?.showModal()
    else dialog.current?.close()
  }, [modal])

  useEffect(() => {
    const rail = list.current
    const item = rail?.children[index] as HTMLElement | undefined
    if (!rail || !item) return
    const top = item.offsetTop
    const bottom = top + item.offsetHeight
    if (top < rail.scrollTop) rail.scrollTop = top
    if (bottom > rail.scrollTop + rail.clientHeight) rail.scrollTop = bottom - rail.clientHeight
  }, [index])

  function update(patch: Partial<Chapter>) {
    setDraft((prev) => ({ ...prev, ...patch }))
    setError('')
  }

  function editPanel(patch: Partial<Panel>) {
    update({ panels: panels.map((p, i) => (i === index ? { ...p, ...patch } : p)) })
  }

  function editManga(id: string, patch: MangaOptions) {
    setDraft((prev) => ({
      ...prev,
      panels: prev.panels.map((p) => {
        if (p.id !== id || !p.frame || !isManga(p.frame.layout)) return p
        return { ...p, frame: { ...p.frame, manga: { ...p.frame.manga, ...patch } } }
      }),
    }))
    setError('')
  }

  function reflow(next: Layout, thisPage = false) {
    const from = thisPage ? first : 0
    const length = thisPage ? rows.flat().length : panels.length
    if (
      !window.confirm(
        '按「' +
          layoutNames[next] +
          '」重新安排' +
          (thisPage ? '本页 ' : '全话 ') +
          length +
          ' 格和画幅？保留所有图片、描述和对白，超出页容量会自动分页。' +
          (!isManga(next) && panels.some((p) => p.frame?.manga) ? '切换后将清除日漫气泡和特效设置。' : ''),
      )
    )
      return
    const frames = makeFrames(next, length)
    update({
      panels: panels.map((panel, i) => {
        // 换模板只影响所选页，保留下页的起始位置。
        if (thisPage && i === from + length && panel.frame)
          return { ...panel, frame: { ...panel.frame, start: true } }
        if (i < from || i >= from + length) return panel
        const frame = frames[i - from]
        if (isManga(next) && panel.frame?.manga) frame.manga = panel.frame.manga
        return { ...panel, frame }
      }),
    })
  }

  function move(offset: number) {
    const result = [...panels]
    result.splice(index + offset, 0, ...result.splice(index, 1))
    // 同版式调序时，页首与行级设置留在原处，画幅、气泡和特效跟随画格。
    if (current.frame && current.frame.layout === panels[index + offset].frame?.layout) {
      for (const i of [index, index + offset]) {
        const slot = panels[i].frame!
        const frame = { ...result[i].frame!, start: slot.start }
        if (isManga(slot.layout)) {
          const options = { ...frame.manga }
          for (const key of ['split', 'slant', 'rowWeight'] as const) {
            const value = slot.manga?.[key]
            if (value === undefined) delete options[key]
            else options[key] = value
          }
          if (Object.keys(options).length) frame.manga = options
          else delete frame.manga
        }
        result[i] = { ...result[i], frame }
      }
    }
    update({ panels: result })
    setIndex(index + offset)
  }

  function insert() {
    const result = [...panels]
    result.splice(index + 1, 0, {
      id: crypto.randomUUID(),
      description: '',
      dialogue: '',
      image: null,
      ...(current.frame
        ? {
            frame: {
              layout: current.frame.layout,
              ratio: current.frame.ratio,
              start: pageSize(current.frame.layout) === 1,
              ...(manga && current.frame.manga?.color ? { manga: { color: true } } : {}),
            },
          }
        : {}),
    })
    update({ panels: result })
    setIndex(index + 1)
  }

  async function request<T>(url: string, method: string, data: object): Promise<T> {
    const response = await fetch(url, {
      method,
      ...(data instanceof FormData
        ? { body: data }
        : { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
    })
    if (response.status === 401) {
      throw new Error('登录过期，当前修改已保留。')
    }
    if (response.status === 409) setConflict(true)
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw new Error(result?.error || '操作失败，请稍后重试。')
    return result
  }

  async function run(message: string, action: () => Promise<void>) {
    if (locked) return
    setError('')
    setBusy(message)
    try {
      await action()
    } catch (cause) {
      setError(
        cause instanceof TypeError
          ? '网络连接失败，请稍后重试。'
          : cause instanceof Error
            ? cause.message
            : '操作失败，请重试。',
      )
    } finally {
      setBusy('')
    }
  }

  function upload(image: File) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || image.size > 8 * 1024 * 1024) {
      setError('请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。')
      return
    }
    void run('正在上传', async () => {
      const body = new FormData()
      body.set('file', image)
      const result = await request<{ url: string }>('/api/images', 'POST', body)
      editPanel({ image: result.url })
    })
  }

  function openAi(tab: AiTab) {
    if (dirty) {
      setPendingTab(tab)
      setModal('saveAi')
    } else setAi(tab)
  }

  async function saveDraft() {
    if (!dirty) return saved
    const { revision, title, story } = draft
    const result = await request<Chapter>(base, 'PUT', { revision, title, story, panels, resplit })
    setResplit(false)
    setSaved(result)
    setDraft(result)
    return result
  }

  function fillBlank() {
    if (
      !window.confirm(
        (dirty ? '先保存本话，再' : '将') +
          '按现有分镜生成 ' +
          missing +
          ' 格。若整话没有关联角色，会先识别出场人物并补充定稿。保留原分镜、已有图片和书架版。继续吗？',
      )
    )
      return
    void run('正在准备画格', async () => {
      const version = await saveDraft()
      try {
        auto.accept(
          await activity.send<AutoState>(runsUrl, {
            mode: 'fill',
            checkCast: auto.cast.checkCast || undefined,
            chapterId: version.id,
            revision: version.revision,
          }),
        )
      } catch (e) {
        if (e instanceof AiFailure && e.code === 'REVISION_CONFLICT') setConflict(true)
        void auto.refresh()
        throw e
      }
    })
  }

  function persist(action?: 'publish' | 'unpublish', thenOpen?: AiTab) {
    if (action !== 'unpublish' && !draft.title.trim()) {
      setError('请先填写章节名。')
      return
    }
    void run(action ? '正在更新书架' : '正在保存', async () => {
      const version = action === 'unpublish' ? saved : await saveDraft()
      if (thenOpen) setAi(thenOpen)
      if (action) {
        const updated = await request<Chapter>(base + '/publish', action === 'publish' ? 'POST' : 'DELETE', {
          revision: version.revision,
        })
        setSaved(updated)
        // 紧急下架只改变发布状态，保留还未提交的编辑。
        setDraft(
          dirty && action === 'unpublish'
            ? { ...draft, revision: updated.revision, publicationId: updated.publicationId }
            : updated,
        )
      }
    })
  }

  function confirmModal() {
    setModal(null)
    if (modal === 'split') {
      update({ panels: applyStoryboard(panels, splitStory(draft.story)) })
      setResplit(true)
      setIndex(0)
    } else if (modal === 'saveAi') {
      persist(undefined, pendingTab)
    } else if (modal === 'delete') {
      update({ panels: panels.filter((_, i) => i !== index) })
      setIndex(Math.min(index, panels.length - 2))
    } else if (modal === 'publish' || modal === 'unpublish') {
      persist(modal)
    }
  }

  const prompts = {
    split: [
      '重新拆分故事？',
      '按顺序替换已有画面描述和对白，保留原图。多出的已配图分镜移至末尾，请核对图文对应关系。' +
        (enabled ? '保存后请重新核对镜头与角色，旧候选只供查阅。' : ''),
      '确认拆分',
    ],
    saveAi: [
      '先保存本话？',
      '本地 AI 使用已保存的稿件。保存不会更新书架，也不会自动开始生成。',
      '保存并继续',
    ],
    delete: [
      `删除第 ${index + 1} 格？`,
      '本格的图片、画面描述和对白会从草稿中移除。已上架的版本不变。',
      '确认删除',
    ],
    publish: [
      live ? '更新书架中的版本？' : '上架到私人书架？',
      `将保存并上架全部 ${panels.length} 格。只有你登录后可以阅读。请确认图片、对白和内容已核对。`,
      '确认上架',
    ],
    unpublish: ['从书架下架？', '阅读页和素材包下载会关闭。工作台中的草稿仍然保留。', '确认下架'],
  }

  return (
    <main className={css.editor}>
      <div className={css.crumbs}>
        <a href="/studio">
          <ArrowLeft />
          工作台
        </a>
        <i>/</i>
        <span>{draft.workTitle}</span>
        <b>
          {draft.mode === 'serial' ? `第 ${draft.number} 话` : '单篇'} · {label[draft.template]}
        </b>
      </div>

      <div className={css.heading}>
        <input
          className={css.title}
          aria-label="章节名"
          maxLength={80}
          placeholder="填写章节名"
          disabled={locked}
          value={draft.title}
          onChange={(e) => update({ title: e.target.value })}
        />
        <div className={css.actions}>
          <span className={css.status} role="status">
            {busy ||
              (dirty ? (
                '尚未保存'
              ) : (
                <>
                  <Check /> 已保存
                </>
              ))}
          </span>
          <a className={css.button} href={`/studio/episodes/${draft.id}/desk`}>
            纸桌工作室
          </a>
          <a className={css.button} href={`/studio/works/${draft.workId}/bible`}>
            设定集
          </a>
          <a className={css.button} href={`/studio/works/${draft.workId}/outline`}>
            大纲
          </a>
          <button className={css.button} disabled={!!busy} onClick={() => setModal('preview')}>
            <Eye />
            预览
          </button>
          <button className={css.button} disabled={locked || !dirty || conflict} onClick={() => persist()}>
            <Save />
            保存草稿
          </button>
          <button
            className={css.primary}
            disabled={locked || conflict}
            onClick={() => {
              if (missing) {
                setIndex(panels.findIndex((p) => !p.image))
                setError(`还有 ${missing} 格未配图，请补齐后再上架。`)
              } else setModal('publish')
            }}
          >
            <BookUp />
            {publishLabel}
          </button>
        </div>
      </div>

      {live && (
        <div className={css.published}>
          <span>
            <i />
            私人书架
          </span>
          <a href={'/read/' + draft.id} target="_blank" rel="noopener">
            <BookOpen />
            阅读书架版
          </a>
          <a href={base + '/export'} download>
            <Download />
            导出书架版 ZIP
          </a>
          <a href={base + '/export?format=pdf'} download>
            <Download />
            导出 PDF
          </a>
          <a href={base + '/export?format=cbz'} download>
            <Download />
            导出 CBZ
          </a>
          <button onClick={() => setModal('unpublish')} disabled={locked || conflict}>
            下架
          </button>
          <VisibilityControl chapterId={draft.id} />
        </div>
      )}
      {(error || conflict) && (
        <div className={css.alert} role="alert">
          {conflict ? (
            <>
              其他窗口已修改本话，本页内容已保留。请复制修改到
              <a href={`/studio/episodes/${draft.id}`} target="_blank" rel="noopener">
                最新版本
              </a>
              后保存。
            </>
          ) : (
            <>
              {error}
              {error.includes('登录过期') && (
                <a href="/login" target="_blank" rel="noopener">
                  重新登录
                </a>
              )}
            </>
          )}
        </div>
      )}

      {enabled && (
        <AutoRunBar
          auto={auto}
          revision={saved.revision}
          missing={missing}
          disabled={locked || conflict}
          onFill={fillBlank}
        />
      )}

      <fieldset disabled={locked} className={css.workspace}>
        <aside className={css.sidebar}>
          <section className={css.story}>
            <div className={css.subhead}>
              <label htmlFor="story">故事原文</label>
              <small>{draft.story.length} / 10000</small>
            </div>
            <textarea
              id="story"
              value={draft.story}
              maxLength={10000}
              rows={5}
              placeholder="写下故事，用换行分隔镜头…"
              onChange={(e) => update({ story: e.target.value })}
            />
            <div className={css.storyActions}>
              <button className={css.split} disabled={!draft.story.trim()} onClick={() => setModal('split')}>
                <Scissors />
                {enabled ? '本地拆分' : '本地拆分分镜'}
              </button>
              {enabled && (
                <button className={css.aiButton} disabled={conflict} onClick={() => openAi('story')}>
                  <Sparkles /> AI 分镜
                </button>
              )}
            </div>
            <p>
              {enabled
                ? '本地拆分按标点换行。打开 AI 分镜可一键生成漫画或先审核提案。'
                : '按句末标点和换行拆分，引号内的台词会填入对白。'}
              {!activity.status && activity.issue && (
                <button onClick={() => void activity.refresh()}>重新检查本地 AI</button>
              )}
            </p>
          </section>
          <div className={css.listHeader}>
            <h2>
              分镜列表 <small>{panels.length} / 48</small>
            </h2>
            <button onClick={insert} disabled={panels.length >= 48}>
              <Plus />
              添加一格
            </button>
          </div>
          <div className={css.list} ref={list}>
            {panels.map((panel, i) => (
              <button key={panel.id} aria-pressed={index === i} onClick={() => setIndex(i)}>
                <b>{number(i + 1)}</b>
                <span className={css.thumbnail}>
                  {panel.image ? <img loading="lazy" alt="" src={panel.image} /> : <Images />}
                </span>
                <span className={css.snippet}>{panel.description || panel.dialogue || '空白分镜'}</span>
              </button>
            ))}
          </div>
        </aside>

        <section className={css.canvas} aria-label="分镜编辑">
          <div className={css.toolbar}>
            <div>
              <button
                aria-label="上一格"
                title="上一格"
                disabled={!index}
                onClick={() => setIndex(index - 1)}
              >
                <ChevronLeft />
              </button>
              <h2>第 {number(index + 1)} 格</h2>
              <button
                aria-label="下一格"
                title="下一格"
                disabled={index === panels.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            <div>
              <button aria-label="上移本格" title="上移本格" disabled={!index} onClick={() => move(-1)}>
                <ArrowUp />
              </button>
              <button
                aria-label="下移本格"
                title="下移本格"
                disabled={index === panels.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDown />
              </button>
              <button
                aria-label="删除本格"
                title="删除本格"
                disabled={panels.length === 1}
                onClick={() => setModal('delete')}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <input
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            ref={file}
            aria-label="选择画面文件"
            onChange={(e) => {
              const image = e.target.files?.[0]
              e.target.value = ''
              if (image) upload(image)
            }}
          />
          <div className={css.pageTools}>
            <label>
              本话版式
              <select
                aria-label="本话版式"
                value={layout ?? ''}
                onChange={(e) => reflow(e.target.value as Layout)}
              >
                {!layout && (
                  <option value="" disabled>
                    {uniform ? '原图单格' : '混合版式'}
                  </option>
                )}
                {layouts.map((id) => (
                  <option key={id} value={id}>
                    {layoutNames[id]}
                  </option>
                ))}
              </select>
            </label>
            {manga && (
              <label>
                本页版式
                <select
                  aria-label="本页版式"
                  value={current.frame!.layout}
                  onChange={(e) => reflow(e.target.value as Layout, true)}
                >
                  {mangaLayouts.map((id) => (
                    <option key={id} value={id}>
                      {layoutNames[id]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {current.frame && (
              <label>
                本格画幅
                <RatioSelect
                  label="本格画幅"
                  ratio={current.frame.ratio}
                  change={(ratio) => editPanel({ frame: { ...current.frame!, ratio } })}
                />
              </label>
            )}
            <small>
              第 {pageNumber} / {pages.length} 页
            </small>
          </div>
          {manga ? (
            <MangaBoard
              rows={rows}
              current={current}
              first={first}
              page={pageNumber}
              count={pages.length}
              locked={locked}
              select={setIndex}
              change={editManga}
              upload={() => file.current?.click()}
            />
          ) : (
            <div className={css.board}>
              {current.image ? (
                <>
                  <PanelPreview panel={current} position={index + 1} />
                  <button className={css.replace} onClick={() => file.current?.click()}>
                    <ImagePlus />
                    替换图片
                  </button>
                </>
              ) : (
                <button className={css.upload} onClick={() => file.current?.click()}>
                  <ImagePlus size={36} strokeWidth={1.4} />
                  <strong>上传画面</strong>
                  <small>JPG / PNG / WebP · 最大 8 MB</small>
                  {current.dialogue && <span>{current.dialogue}</span>}
                </button>
              )}
            </div>
          )}
          {enabled && (
            <div className={css.aiTools}>
              <button disabled={conflict} onClick={() => openAi('world')}>
                <UsersRound /> 角色与画风
              </button>
              <button disabled={conflict} onClick={() => openAi('history')}>
                <History /> 任务记录 {activeCount > 0 && <b>{activeCount} 进行中</b>}
              </button>
              <button className={css.aiButton} disabled={conflict} onClick={() => openAi('panel')}>
                <Brush /> AI 生图
              </button>
            </div>
          )}
          <div className={css.fields}>
            <div>
              <div className={css.subhead}>
                <label htmlFor="description">
                  <Images />
                  画面描述
                </label>
                <small>{current.description.length} / 1000</small>
              </div>
              <textarea
                id="description"
                placeholder="描写人物、场景、动作或构图…"
                rows={4}
                maxLength={1000}
                value={current.description}
                onChange={(e) => editPanel({ description: e.target.value })}
              />
            </div>
            <div>
              <div className={css.subhead}>
                <label htmlFor="dialogue">
                  <MessageCircle />
                  对白
                </label>
                <small>{current.dialogue.length} / 256</small>
              </div>
              <textarea
                id="dialogue"
                placeholder="输入气泡里的文字，可留空"
                rows={4}
                maxLength={256}
                value={current.dialogue}
                onChange={(e) => editPanel({ dialogue: e.target.value })}
              />
            </div>
          </div>
        </section>
      </fieldset>

      {ai && (
        <AiStudio
          chapter={saved}
          index={index}
          initialTab={ai}
          activity={activity}
          cast={auto.cast}
          onAuto={(state) => {
            auto.accept(state)
            setIndex(0)
            setAi(null)
          }}
          onClose={() => setAi(null)}
          onConflict={() => setConflict(true)}
          onSelect={setIndex}
          onCommit={(next, focus) => {
            setSaved(next)
            setDraft(next)
            setIndex(
              Math.max(
                0,
                next.panels.findIndex((p) => p.id === (focus ?? current.id)),
              ),
            )
            setError('')
          }}
        />
      )}

      <dialog className={css.modal} ref={dialog} onClose={() => setModal(null)} aria-labelledby="modal-title">
        {modal === 'preview' ? (
          <>
            <header>
              <h2 id="modal-title">{draft.title || '本话预览'}</h2>
              <button aria-label="关闭预览" onClick={() => setModal(null)}>
                <X />
              </button>
            </header>
            <div className={css.preview}>
              {pages.map((rows, i) => (
                <section key={i} aria-label={`第 ${i + 1} 页`} className={css.sheet}>
                  {isManga(rows[0][0].frame?.layout) ? (
                    <MangaPage rows={rows} />
                  ) : (
                    rows.map((row, j) => (
                      <div key={j} className={css.previewRow}>
                        {row.map((panel) => (
                          <PanelPreview key={panel.id} panel={panel} position={panels.indexOf(panel) + 1} />
                        ))}
                      </div>
                    ))
                  )}
                </section>
              ))}
            </div>
          </>
        ) : (
          modal && (
            <div className={css.confirm}>
              <h2 id="modal-title">{prompts[modal][0]}</h2>
              <p>{prompts[modal][1]}</p>
              <div className={css.actions}>
                <button className={css.button} onClick={() => setModal(null)}>
                  取消
                </button>
                <button className={css.primary} onClick={confirmModal}>
                  {prompts[modal][2]}
                </button>
              </div>
            </div>
          )
        )}
      </dialog>
    </main>
  )
}
