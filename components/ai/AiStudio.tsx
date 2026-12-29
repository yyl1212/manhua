'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Brush,
  Check,
  ChevronRight,
  History,
  LoaderCircle,
  Monitor,
  RefreshCw,
  Save,
  Sparkles,
  StopCircle,
  UsersRound,
  X,
} from 'lucide-react'
import {
  AiFailure,
  portraitViews,
  type PortraitView,
  type AiJob,
  type AiSettings,
  type AiUpdate,
  type ApplyRequest,
  type CastIssue,
  type JobRequest,
} from '@/lib/ai/types'
import type { Chapter } from '@/lib/types'
import type { AutoState } from '@/lib/ai/auto-types'
import { makeFrames, isManga, comicPages, resizePlan } from '@/lib/layout'
import { CastReviewOption, runsUrl, type CastOption } from './AutoRun'
import { api, isActive, problem, stateText, type useAiActivity } from './activity'
import ArtStylePicker from './ArtStylePicker'
import ModelPicker from './ModelPicker'
import QuickFixBar from './QuickFixBar'
import { modelLabel } from '@/lib/ai/quick-fix'
import { chunkStory } from '@/lib/ai/story-chunks'
import WorldEditor, { type Upload } from './WorldEditor'
import FramePlanner from './FramePlanner'
import StoryboardReview from './StoryboardReview'
import ImageCandidates, { type ImageOptions, resultUrl, ShotEditor } from './ImageCandidates'
import css from './Studio.module.css'

const tabs = {
  story: { icon: Sparkles, title: 'AI 分镜' },
  world: { icon: UsersRound, title: '角色与画风' },
  panel: { icon: Brush, title: 'AI 生图' },
  history: { icon: History, title: '任务记录' },
}

export type AiTab = keyof typeof tabs

type Props = {
  chapter: Chapter
  index: number
  initialTab: AiTab
  activity: ReturnType<typeof useAiActivity>
  cast: CastOption
  onAuto: (state: AutoState) => void
  onCommit: (chapter: Chapter, focus?: string) => void
  onConflict: () => void
  onSelect: (i: number) => void
  onClose: () => void
}

type Plan = Omit<ApplyRequest, 'revision' | 'key'>
const instructions = {
  explain: '问题、举例、解释、总结。请核对结论与插图中的事实。',
  daily: '起因、意外、反应、收尾。请核对真实人物的授权和隐私。',
  drama: '目标、冲突、行动、结尾。请核对上话的结局和道具去向。',
  free: '每格聚焦一个动作。请核对人物位置和故事顺序。',
}

const castResult = {
  ok: '角色复核通过',
  replaced: '复核后已重画',
  flagged: '画面可能不一致，请人工核对',
  skipped: '复核未得出结论，请人工核对',
}

const castIssueText: Record<CastIssue, string> = {
  duplicate: '角色重复',
  missing: '角色缺失',
  mixed: '角色特征混用',
  deformed: '五官或身体变形',
  appearance: '局部特征与定稿不符',
  expression: '表情与分镜不符',
  action: '动作与分镜不符',
  props: '道具数量、归属或状态不符',
}

export default function AiStudio({
  chapter,
  index,
  initialTab,
  activity,
  cast,
  onAuto,
  onCommit,
  onSelect,
  onClose,
  onConflict,
}: Props) {
  const { status, jobs, issue, refresh, remember } = activity
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState(initialTab)
  const [saved, setSaved] = useState<AiSettings>()
  const [settings, setSettings] = useState<AiSettings>()
  const [frames, setFrames] = useState(() => {
    const layout = chapter.panels[0].frame?.layout
    if (isManga(layout) && chapter.panels.every((p) => isManga(p.frame?.layout))) {
      return comicPages(chapter.panels.slice(0, 12)).flatMap((page) =>
        page.flat().map((p, i) => {
          const { layout, ratio, manga } = p.frame!
          return {
            layout,
            start: i === 0,
            ratio,
            ...(manga ? { manga: { color: !!manga.color, vertical: manga.vertical !== false } } : {}),
          }
        }),
      )
    }
    if (layout && chapter.panels.every((p) => p.frame?.layout === layout)) {
      return makeFrames(layout, Math.min(12, chapter.panels.length)).map((frame, i) => ({
        ...frame,
        ratio: chapter.panels[i].frame!.ratio,
      }))
    }
    return makeFrames(
      chapter.template === 'daily' ? 'grid' : 'strip',
      ['explain', 'daily'].includes(chapter.template) ? 4 : 6,
    )
  })
  const count = frames.length
  const [leadId, setLeadId] = useState('')
  const lead = settings?.characters.find((c) => c.id === leadId)
  const excerpt = useRef<HTMLTextAreaElement>(null)
  const [range, setRange] = useState<number[]>()
  const [view, setView] = useState<PortraitView>('angle')
  const [role, setRole] = useState('')
  const [selected, setSelected] = useState('')
  const [options, setOptions] = useState<ImageOptions>({ instruction: '', reference: null })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  // 锁定正在修改的提案，任务轮询和其他窗口的采纳都不应覆写本页输入。
  const [editing, setEditing] = useState<AiJob>()
  const [conflict, setConflict] = useState(false)
  const endpoint = '/api/chapters/' + chapter.id + '/ai-settings'
  const dirty =
    saved !== settings &&
    JSON.stringify({ ...saved, library: undefined }) !== JSON.stringify({ ...settings, library: undefined })
  const locked = Boolean(busy)
  const current = chapter.panels[index]
  const spec = settings?.specs.find((s) => s.panelId === current.id)
  const character = settings?.characters.find((c) => c.id === role) ?? settings?.characters[0]
  const kind = tab === 'story' ? 'storyboard' : tab === 'world' ? 'character' : 'panel'
  const target = kind === 'panel' ? current.id : kind === 'character' ? character?.id : undefined
  const matches = jobs.filter((j) => j.kind === kind && (kind === 'storyboard' || j.target === target))
  const active = matches.find(isActive)
  const job = editing ?? matches.find((j) => j.id === selected) ?? active ?? matches[0]
  const adoptedElsewhere = editing && matches.some((j) => j.id === editing.id && j.applied)
  const reason =
    (kind === 'storyboard' ? status?.storyboard : status?.image) ??
    (!status?.online ? '本机生成服务未就绪，请启动 AI 工作进程后刷新。' : null)
  const disabled = Boolean(reason || active || conflict || issue)
  const blocked = dirty || conflict
  const hasArt = chapter.panels.some((p) => p.image)
  const drawIssue = status?.image || (!status?.online ? '请先启动本机 AI 工作进程。' : '')
  const storyboard = { count, range, frames, lead: lead?.id }
  const image = tab === 'world' ? (character?.image ?? null) : current.image
  const artChanged =
    (settings?.artStyle ?? 'auto') !== (saved?.artStyle ?? 'auto') || settings?.style !== saved?.style
  const modelChanged = JSON.stringify(settings?.imageModel) !== JSON.stringify(saved?.imageModel)
  const artFrames =
    tab === 'story' ? frames : tab === 'panel' ? [current.frame] : chapter.panels.map((p) => p.frame)

  function colorize() {
    setFrames(frames.map((f) => (isManga(f.layout) ? { ...f, manga: { ...f.manga, color: true } } : f)))
  }

  useEffect(() => {
    dialog.current?.showModal()
    void loadSettings()
  }, [])

  useEffect(() => {
    if (!dirty && !editing && !locked) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, editing, locked])

  function loadSettings() {
    return run('读取设定', async () => {
      const result = await api<AiSettings>(endpoint)
      setSettings(result)
      setSaved(result)
    })
  }

  async function run(label: string, action: () => Promise<void>) {
    if (locked) return
    setBusy(label)
    setError('')
    setNote('')
    try {
      await action()
    } catch (e) {
      setError(problem(e))
      if (e instanceof AiFailure && e.code === 'REVISION_CONFLICT') {
        setConflict(true)
        onConflict()
      }
    } finally {
      setBusy('')
    }
  }

  function dismiss() {
    if (locked) return
    if ((dirty || editing) && !window.confirm('还有未保存的设定或提案修改，确定放弃这些修改？')) return
    onClose()
  }

  function navigate(next: AiTab, result?: AiJob) {
    if (editing && !window.confirm('切换后将放弃对当前提案的修改，确定继续？')) return
    if (result?.kind === 'panel' && result.target !== current.id) {
      onSelect(chapter.panels.findIndex((p) => p.id === result.target))
      setOptions({ instruction: '', reference: null })
    }
    if (result?.kind === 'character') setRole(result.target)
    setTab(next)
    setSelected(result?.id ?? '')
    setEditing(undefined)
    setError('')
    setNote('')
    scroll.current?.scrollTo(0, 0)
  }

  function commit(result: AiUpdate, focus?: string) {
    setSaved(result.settings)
    setSettings(result.settings)
    onCommit(result.chapter, focus)
  }

  async function save() {
    if (!settings || !dirty) return chapter
    const { library, ...input } = settings
    if ([...input.characters, ...input.scenes].some((item) => !item.name.trim())) {
      throw new AiFailure('INVALID_INPUT', '请在「角色与画风」补齐每个角色和场景的名称。')
    }
    const result = await api<AiUpdate>(endpoint, { revision: chapter.revision, settings: input }, 'PUT')
    commit(result)
    setNote('本话设定已保存。')
    return result.chapter
  }

  const upload: Upload = (file, onImage) => {
    void run('上传参考图', async () => {
      if (file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        throw new AiFailure('INVALID_INPUT', '请使用 8 MB 以内的 JPG、PNG 或 WebP 图片。')
      }
      const data = new FormData()
      data.set('file', file)
      onImage((await api<{ url: string }>('/api/images', data)).url)
    })
  }

  function generate(redraw = false) {
    if (editing && !window.confirm('生成新提案会放弃对当前提案的修改，确定继续？')) return
    void run('提交任务', async () => {
      const version = await save()
      const input: Omit<JobRequest, 'key'> = {
        kind,
        chapterId: chapter.id,
        revision: version.revision,
        ...(kind === 'storyboard'
          ? { ...storyboard, ...(!settings?.characters.length ? { discover: true } : {}) }
          : { target }),
        ...(kind === 'character' ? { view } : {}),
        ...(kind === 'panel'
          ? { ...options, stable: !redraw && options.stable !== false && Boolean(spec?.characterRefs.length) }
          : {}),
      }
      const accepted = await activity.send<AiJob>('/api/ai/jobs', input)
      remember(accepted)
      setSelected(accepted.id)
      setEditing(undefined)
      setNote('已提交，可关闭窗口继续编辑。完成后请在任务记录中查看。')
    })
  }

  function startAuto(plan?: Plan & { resultId: string }) {
    if (
      !plan &&
      (hasArt ||
        !window.confirm(
          (editing ? '将放弃未采纳的提案修改。' : '') +
            (dirty ? '先保存当前设定。' : '') +
            '使用' +
            (range ? '选中片段' : '完整故事') +
            '生成 ' +
            count +
            ' 格，替换本话原有的 ' +
            chapter.panels.length +
            ' 格无图分镜。自动补充角色定稿，逐格绘制并保存到本机草稿。书架保持不变。继续吗？',
        ))
    )
      return
    void run('准备自动生成', async () => {
      const version = await save()
      const state = await activity.send<AutoState>(runsUrl, {
        chapterId: chapter.id,
        revision: version.revision,
        checkCast: cast.checkCast || undefined,
        ...(plan ? { mode: 'proposal', ...plan } : { mode: 'story', ...storyboard }),
      })
      onAuto(state)
    })
  }

  function apply(result: AiJob, plan: Plan, preview?: number) {
    if (
      result.kind !== 'storyboard' &&
      (image || plan.restore) &&
      !window.confirm(
        plan.restore
          ? '确认恢复采纳前的图片？当前书架保持不变。'
          : '确认用所选候选图替换当前图片？书架保持不变。',
      )
    )
      return
    void run('写入草稿', async () => {
      const update = await activity.send<AiUpdate>('/api/ai/results/' + result.resultId + '/apply', {
        revision: chapter.revision,
        ...plan,
      })
      commit(update, preview == null ? undefined : update.chapter.panels[preview]?.id)
      void refresh()
      if (result.kind !== 'character') onClose()
      else setNote('角色图已更新。下次生成画面时可选用。')
    })
  }

  function cancel(result: AiJob) {
    void run('请求取消', async () => {
      await api('/api/ai/jobs/' + result.id + '/cancel', {})
      await refresh()
    })
  }

  function stop(j: AiJob) {
    return (
      <button className={css.light} disabled={j.status === 'canceling'} onClick={() => cancel(j)}>
        <StopCircle /> 取消任务
      </button>
    )
  }

  function trigger(label: string, unavailable = false) {
    return (
      <div className={css.row}>
        <small>{kind === 'storyboard' ? 'LM Studio' : 'Draw Things · 4B'}　仅在本机生成</small>
        {kind === 'panel' &&
          options.stable !== false &&
          Boolean(spec?.characterRefs.length) &&
          matches.some((m) => m.resultId) && (
            <button
              className={css.light}
              disabled={disabled || unavailable}
              onClick={() => generate(true)}
              title="换一个随机种子"
            >
              <RefreshCw /> {dirty && '保存并'}再画一张
            </button>
          )}
        <button
          className={kind === 'storyboard' ? css.light : css.primary}
          disabled={disabled || unavailable}
          onClick={() => generate()}
        >
          <Sparkles /> {dirty && '保存并'}
          {label}
        </button>
        {kind === 'storyboard' && (
          <button
            className={css.action}
            disabled={disabled || unavailable || hasArt || Boolean(drawIssue)}
            onClick={() => startAuto()}
          >
            <Brush /> 一键生成漫画
          </button>
        )}
      </div>
    )
  }

  const pending = job && (
    <div className={css.job} role="status">
      {isActive(job) && <LoaderCircle className="spin" />}
      <strong>{job.applied ? '曾采纳' : stateText[job.status]}</strong>
      <small>{new Date(job.createdAt).toLocaleString('zh-CN')}</small>
      {job.error && <span>{job.error}</span>}
      {isActive(job) && stop(job)}
    </div>
  )

  const images = (
    <>
      {pending}
      <ImageCandidates
        current={image}
        candidates={matches}
        selected={selected}
        select={setSelected}
        blocked={blocked}
        dismiss={dismiss}
        apply={(candidate, restore = false) => apply(candidate, { confirmImage: image, restore })}
      />
    </>
  )

  return (
    <dialog
      className={css.dialog}
      ref={dialog}
      aria-label="本地 AI 创作"
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
    >
      <div className={css.shell}>
        <header>
          <div className={css.row}>
            <h2>
              <Monitor />
              本地 AI 创作
            </h2>
            <button
              className={css.icon}
              disabled={locked}
              aria-label="刷新任务和服务状态"
              onClick={() => {
                void refresh()
                if (!settings) void loadSettings()
              }}
            >
              <RefreshCw />
            </button>
            <button className={css.icon} disabled={locked} aria-label="关闭本地 AI" onClick={dismiss}>
              <X />
            </button>
          </div>
          <nav aria-label="本地 AI 工具">
            {(Object.keys(tabs) as AiTab[]).map((key) => {
              const { title, icon: Icon } = tabs[key]
              return (
                <button
                  key={key}
                  disabled={locked || tab === key}
                  aria-pressed={tab === key}
                  onClick={() => navigate(key)}
                >
                  <Icon />
                  {title}
                </button>
              )
            })}
          </nav>
          {(error || issue || note || conflict) && (
            <div className={error || issue || conflict ? css.warning : css.notice} role="status">
              {error || issue || (conflict ? '本话已在其他窗口修改，请重新打开。' : note)}
              {(error || issue).includes('登录') && (
                <a href="/login" target="_blank" rel="noopener">
                  重新登录
                </a>
              )}
              {conflict && (
                <a href={`/studio/episodes/${chapter.id}`} target="_blank" rel="noopener">
                  最新草稿
                </a>
              )}
            </div>
          )}
        </header>
        <div className={css.body} ref={scroll}>
          <fieldset disabled={locked}>
            {tab !== 'history' && reason && <div className={css.warning}>{reason}</div>}
            {settings && tab !== 'history' && (
              <>
                <ArtStylePicker
                  settings={settings}
                  change={setSettings}
                  changed={artChanged}
                  hasResults={hasArt || jobs.some((j) => !j.applied && (j.resultId || isActive(j)))}
                  mono={artFrames.some((f) => isManga(f?.layout) && !f?.manga?.color)}
                  colorize={tab === 'story' ? colorize : undefined}
                  editWorld={tab === 'world' ? undefined : () => navigate('world')}
                />
                <ModelPicker
                  settings={settings}
                  change={setSettings}
                  changed={modelChanged}
                  hasResults={hasArt || jobs.some((j) => !j.applied && (j.resultId || isActive(j)))}
                  modelsStatus={status?.models}
                />
              </>
            )}
            {settings && tab === 'story' && (
              <>
                <div className={css.row}>
                  <h3>故事原文</h3>
                  <label className={css.count}>
                    目标格数
                    <select
                      value={count}
                      onChange={(e) => setFrames(resizePlan(frames, Number(e.target.value)))}
                    >
                      {Array.from({ length: 12 }, (_, i) => (
                        <option value={i + 1} key={i}>
                          {i + 1} 格
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <textarea
                  aria-label="选取故事片段"
                  readOnly
                  ref={excerpt}
                  value={chapter.story}
                  placeholder="请先在编辑器填写故事。"
                  rows={Math.min(6, Math.max(2, Math.ceil(chapter.story.length / 40)))}
                />
                {chapter.story.trim() && (
                  <div className={css.row}>
                    <small>
                      {range
                        ? '本次只生成第 ' + (range[0] + 1) + ' 至 ' + range[1] + ' 字的分镜'
                        : '默认使用全文。长故事可在上方选取片段。'}
                    </small>
                    <button
                      className={css.link}
                      onClick={() => {
                        const input = excerpt.current!
                        if (!input.value.slice(input.selectionStart, input.selectionEnd).trim()) {
                          setError('请先在故事原文中选中一段文字。')
                          return
                        }
                        setError('')
                        setRange([input.selectionStart, input.selectionEnd])
                      }}
                    >
                      使用选中片段
                    </button>
                    {range && (
                      <button className={css.light} onClick={() => setRange(undefined)}>
                        使用全文
                      </button>
                    )}
                  </div>
                )}
                {chapter.story.length > 1500 && (
                  <div className={css.row} role="group" aria-label="长故事分段">
                    <small>快速分段：</small>
                    {chunkStory(chapter.story, 1500).map((chunk) => (
                      <button
                        key={chunk.index}
                        type="button"
                        className={css.choice}
                        aria-pressed={range?.[0] === chunk.start && range?.[1] === chunk.end}
                        title={chunk.preview}
                        onClick={() => {
                          setError('')
                          setRange([chunk.start, chunk.end])
                        }}
                      >
                        第 {chunk.index + 1} 段（{chunk.start + 1}–{chunk.end}）
                      </button>
                    ))}
                  </div>
                )}
                <p className={css.hint}>
                  {instructions[chapter.template]}
                  {chapter.template !== 'explain' &&
                    chapter.topics.includes('知识') &&
                    '请核对知识点与图示。'}
                </p>
                <details open={chapter.mode === 'serial' || Boolean(settings.previous)}>
                  <summary>补充前情（可选）</summary>
                  {chapter.mode === 'serial' && chapter.number > 1 && (
                    <div className={css.row} style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className={css.light}
                        onClick={() =>
                          void run('生成前情', async () => {
                            const data = await api<{ recap: string; basedOnChapters: number[] }>(
                              `/api/chapters/${chapter.id}/recap`,
                            )
                            if (!data.recap) {
                              setNote('暂无上一话内容可汇总。')
                              return
                            }
                            setSettings({ ...settings, previous: data.recap })
                            setNote(`已汇总第 ${data.basedOnChapters.join('、')} 话前情摘要。`)
                          })
                        }
                      >
                        自动生成前情
                      </button>
                      <small>自动提取前几话的角色、场景、道具状态与尾句。</small>
                    </div>
                  )}
                  <textarea
                    rows={2}
                    maxLength={2000}
                    aria-label="补充前情"
                    placeholder="写下已确认的前情、角色状态和道具去向。"
                    value={settings.previous}
                    onChange={(e) => setSettings({ ...settings, previous: e.target.value })}
                  />
                </details>
                <div className={css.row}>
                  <h3>每格出场的主角</h3>
                  {lead?.image && <img className={css.thumb} src={lead.image} alt="主角定稿" />}
                  {settings.characters.length > 0 && (
                    <select
                      className={css.lead}
                      aria-label="每格出场的主角"
                      value={lead?.id ?? ''}
                      onChange={(e) => setLeadId(e.target.value)}
                    >
                      <option value="">按剧情安排</option>
                      {settings.characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name || '未命名角色'}
                        </option>
                      ))}
                    </select>
                  )}
                  <button className={css.link} onClick={() => navigate('world')}>
                    {settings.characters.length ? '管理角色' : '先添加角色'}
                  </button>
                </div>
                {lead && (
                  <small>
                    {lead.image
                      ? '每格优先使用这张定稿。可在生图时核对动作和外观。'
                      : '已指定主角。建议先在「角色与画风」采用一张定稿，再连续生图。'}
                  </small>
                )}
                <FramePlanner frames={frames} change={setFrames} live={settings.artStyle === 'live'} />
                <p className={css.hint}>
                  {hasArt
                    ? '本话已有图片。请先生成分镜，审核后选择「采纳并生成漫画」保留原图。'
                    : '一键生成会替换无图分镜，先补充角色定稿，再逐格绘制。也可先生成分镜，审核后再作画。'}
                  {!settings.characters.length && '未设置角色时，AI 会从故事中提取角色和外观。'}
                </p>
                {status?.image && <p className={css.warning}>{status.image}</p>}
                {job?.proposal && !job.applied && (
                  <small>以上选项用于下次生成。调整现有提案的画幅，请在下方逐格修改。</small>
                )}
                {trigger('生成分镜', !chapter.story.trim())}
                {pending}
                {job?.applied && job.proposal && (
                  <div className={css.stack}>
                    <h3>原提案 · 已采纳</h3>
                    {job.proposal.panels.map((panel, i) => (
                      <article className={css.card} key={i}>
                        <strong>
                          第 {i + 1} 格　{panel.ratio} · {panel.shot}
                        </strong>
                        <p>{panel.action}</p>
                        {panel.dialogue.map((d, n) => (
                          <small key={n}>{d.text}</small>
                        ))}
                      </article>
                    ))}
                  </div>
                )}
                {adoptedElsewhere && (
                  <p className={css.warning}>这份提案已在其他窗口采纳。请保留本页修改并对照最新草稿。</p>
                )}
                {job?.proposal && job.resultId && !job.applied && (
                  <StoryboardReview
                    key={job.id}
                    proposal={job.proposal}
                    original={chapter.panels}
                    story={chapter.story}
                    settings={settings}
                    drawBlocked={Boolean(drawIssue || issue || active)}
                    blocked={blocked || Boolean(adoptedElsewhere)}
                    onEdit={() => setEditing(job)}
                    onDismiss={dismiss}
                    onDraw={(rows, remove) => startAuto({ resultId: job.resultId!, rows, remove })}
                    onApply={(rows, remove) =>
                      apply(
                        job,
                        { rows, remove },
                        rows.findIndex((r) => r.proposalIndex !== null),
                      )
                    }
                  />
                )}
              </>
            )}
            {settings && tab === 'world' && (
              <WorldEditor
                workId={chapter.workId}
                settings={settings}
                change={setSettings}
                panels={chapter.panels}
                character={character}
                choose={(id) => {
                  setRole(id)
                  setSelected('')
                }}
                upload={upload}
              >
                <div className={css.row} role="group" aria-label="角色定稿视角">
                  <strong>定稿视角</strong>
                  {Object.entries(portraitViews).map(([id, name]) => (
                    <button
                      key={id}
                      className={css.choice}
                      aria-pressed={view === id}
                      onClick={() => setView(id as PortraitView)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <small>先核对脸型、服装和肢体数量，再用同一张定稿连续生图。侧面适合检查轮廓和尾巴。</small>
                {trigger('生成角色图', !character?.name.trim() || !character?.description.trim())}
                {images}
              </WorldEditor>
            )}
            {settings && tab === 'panel' && spec && (
              <>
                <h3>第 {index + 1} 格 · 画面描述</h3>
                <p className={css.quote}>{current.description.trim() || '请先在编辑器填写画面描述。'}</p>
                <ShotEditor
                  settings={settings}
                  panels={chapter.panels}
                  spec={spec}
                  change={(value) =>
                    setSettings({ ...settings, specs: settings.specs.map((s) => (s === spec ? value : s)) })
                  }
                  options={options}
                  setOptions={setOptions}
                  upload={upload}
                  editWorld={() => navigate('world')}
                />
                <QuickFixBar
                  highlight={job?.castIssue}
                  instruction={options.instruction}
                  onApply={(instruction) => setOptions({ ...options, instruction })}
                />
                {trigger(
                  '生成本格',
                  !current.description.trim() ||
                    spec.needsReview ||
                    Boolean(
                      options.reference &&
                      settings.characters.filter((c) => c.image && spec.characterRefs.includes(c.id)).length >
                        1,
                    ),
                )}
                {images}
              </>
            )}
            {tab === 'history' && (
              <>
                <h3>本话任务 · {jobs.length}</h3>
                {!jobs.length && <p className={css.hint}>还没有任务。可从 AI 分镜或当前画格开始。</p>}
                {jobs.map((j) => {
                  const n = chapter.panels.findIndex((p) => p.id === j.target)
                  const person = settings?.characters.find((c) => c.id === j.target)
                  const title =
                    j.kind === 'storyboard'
                      ? '分镜提案'
                      : j.kind === 'character'
                        ? person?.name || '已移除角色'
                        : n < 0
                          ? '已移除画格'
                          : '第 ' + (n + 1) + ' 格'
                  const viewable = j.kind === 'storyboard' || (j.kind === 'character' ? person : n >= 0)
                  return (
                    <article className={css.history} key={j.id}>
                      {j.resultId && j.kind !== 'storyboard' ? (
                        <a href={resultUrl(j)} target="_blank" rel="noopener">
                          <img loading="lazy" className={css.thumb} src={resultUrl(j)} alt={title} />
                        </a>
                      ) : (
                        <History />
                      )}
                      <div>
                        <strong>
                          {title} · {j.applied ? '曾采纳' : stateText[j.status]}
                          {j.kind !== 'storyboard' && (
                            <span className={css.modelTag}>{modelLabel(j.modelId)}</span>
                          )}
                        </strong>
                        <small>{new Date(j.createdAt).toLocaleString('zh-CN')}</small>
                        {j.sceneReference && <small>真人电影 · 同场景续拍</small>}
                        {j.castCheck === 'flagged' ? (
                          <>
                            <span>{castResult.flagged}</span>
                            <small>{j.castIssue && `疑似${castIssueText[j.castIssue]}，`}已保留首图</small>
                          </>
                        ) : j.castCheck ? (
                          <small>
                            {castResult[j.castCheck]}
                            {j.castIssue && ` · 首图疑似${castIssueText[j.castIssue]}`}
                          </small>
                        ) : j.compact ? (
                          <small>已精简绘图提示词</small>
                        ) : null}
                        {j.error && <span>{j.error}</span>}
                      </div>
                      {isActive(j)
                        ? stop(j)
                        : viewable && (
                            <button
                              className={css.light}
                              onClick={() =>
                                navigate(
                                  j.kind === 'storyboard'
                                    ? 'story'
                                    : j.kind === 'character'
                                      ? 'world'
                                      : 'panel',
                                  j,
                                )
                              }
                            >
                              查看
                              <ChevronRight />
                            </button>
                          )}
                    </article>
                  )
                })}
              </>
            )}
          </fieldset>
        </div>
        <footer>
          {tab === 'story' && <CastReviewOption cast={cast} disabled={locked || conflict} />}
          <small role="status">
            {busy || (dirty ? '设定尚未保存。保存后才能采纳候选。' : '采纳只写入草稿，不会更新书架。')}
          </small>
          {dirty && (
            <button
              className={css.primary}
              disabled={locked || conflict}
              onClick={() =>
                void run('保存设定', async () => {
                  await save()
                })
              }
            >
              <Save />
              保存设定
            </button>
          )}
          {!dirty && !busy && (
            <button className={css.light} onClick={dismiss}>
              <Check />
              返回编辑
            </button>
          )}
        </footer>
      </div>
    </dialog>
  )
}
