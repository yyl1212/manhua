'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Eye,
  Grid2x2,
  History,
  Layers,
  List,
  LoaderCircle,
  Save,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import WorkspaceTopbar from '@/components/WorkspaceTopbar'
import { artStyles, type ArtStyle } from '@/lib/ai/art-style'
import { defaultImageModel, imageModels, type ImageModelConfig, type ImageModelId } from '@/lib/ai/models'
import { applyQuickFix, modelLabel, modelSummaryText, quickFixes } from '@/lib/ai/quick-fix'
import { ratios, type AiJob, type AiSettings, type CastIssue, type Ratio } from '@/lib/ai/types'
import { imageSizes } from '@/lib/layout'
import type { Chapter } from '@/lib/types'
import { api, isActive, problem, stateText, useAiActivity } from '@/components/ai/activity'
import { resultUrl } from '@/components/ai/ImageCandidates'
import css from './StudioDesk.module.css'

type LeftMode = 'strip' | 'pages'
type InspectorTab = 'gen' | 'continuity' | 'review'

const beatNames = ['起', '承', '转', '合']
const castIssueText: Record<CastIssue, string> = {
  duplicate: '角色重复',
  missing: '角色缺失',
  mixed: '特征混淆',
  deformed: '肢体异常',
  appearance: '外形不符',
  expression: '表情不符',
  action: '动作不符',
  props: '道具不符',
}

export default function StudioDesk({
  initialChapter,
  initialSettings,
  initialIndex = 0,
}: {
  initialChapter: Chapter
  initialSettings: AiSettings
  initialIndex?: number
}) {
  const [chapter, setChapter] = useState(initialChapter)
  const [savedSettings, setSavedSettings] = useState(initialSettings)
  const [settings, setSettings] = useState(initialSettings)
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, initialChapter.panels.length - 1)),
  )
  const [leftMode, setLeftMode] = useState<LeftMode>('strip')
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('gen')
  const [advOpen, setAdvOpen] = useState(false)
  const [showDialogue, setShowDialogue] = useState(true)
  const [showCropMarks, setShowCropMarks] = useState(true)
  const [showHotspot, setShowHotspot] = useState(true)
  const [selectedCandidateId, setSelectedCandidateId] = useState('')
  const [flashCompare, setFlashCompare] = useState(false)
  const [reference, setReference] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [stableSeed, setStableSeed] = useState(true)
  const [dragOverRef, setDragOverRef] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const appliedRef = useRef<string>('')

  const activity = useAiActivity(chapter.id, true)
  const { status, jobs, refresh, remember, send } = activity

  const panel = chapter.panels[index] ?? chapter.panels[0]
  const spec = settings.specs.find((s) => s.panelId === panel.id)
  const dirty = useMemo(
    () =>
      JSON.stringify({ ...settings, library: undefined }) !==
      JSON.stringify({ ...savedSettings, library: undefined }),
    [settings, savedSettings],
  )

  const panelJobs = useMemo(
    () => jobs.filter((j) => j.kind === 'panel' && j.target === panel.id),
    [jobs, panel.id],
  )
  const activeJob = panelJobs.find(isActive)
  const readyCandidates = useMemo(
    () => panelJobs.filter((j) => j.status === 'ready' && j.resultId).slice(0, 4),
    [panelJobs],
  )
  const selectedCandidate =
    readyCandidates.find((j) => j.id === selectedCandidateId) ?? readyCandidates[0] ?? null
  const latestJob = panelJobs[0] ?? null
  const displayIssue = selectedCandidate?.castIssue ?? latestJob?.castIssue

  // 模型配置
  const modelCfg = settings.imageModel
  const modelId: ImageModelId = modelCfg?.model ?? defaultImageModel
  const modelEntry = imageModels[modelId]
  const steps = modelCfg?.steps ?? modelEntry.defaults.steps
  const cfg = modelCfg?.cfg ?? modelEntry.defaults.cfg
  const shift = modelCfg?.shift === undefined ? modelEntry.defaults.shift : modelCfg.shift
  const loraPreset = modelEntry.loras[0] ?? null
  const loraOn = Boolean(modelCfg?.lora && loraPreset && modelCfg.lora.id === loraPreset.id)
  const loraWeight = loraOn ? modelCfg!.lora!.weight : (loraPreset?.defaultWeight ?? 1)

  const stageImage = flashCompare
    ? panel.image ?? (index > 0 ? chapter.panels[index - 1].image : null)
    : selectedCandidate
      ? resultUrl(selectedCandidate)
      : panel.image

  const prevAnchorPanel = useMemo(
    () => chapter.panels.find((p, i) => i < index && p.image) ?? null,
    [chapter.panels, index],
  )

  const refActors = useMemo(
    () =>
      (spec?.characterRefs ?? [])
        .map((id) => settings.characters.find((c) => c.id === id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c)),
    [spec?.characterRefs, settings.characters],
  )

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setIndex((i) => Math.max(0, i - 1))
      setSelectedCandidateId('')
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setIndex((i) => Math.min(chapter.panels.length - 1, i + 1))
      setSelectedCandidateId('')
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      const hit = readyCandidates[Number(e.key) - 1]
      if (hit) setSelectedCandidateId(hit.id)
    } else if (e.key === ' ') {
      e.preventDefault()
      setFlashCompare(true)
    } else if (e.key === 'Enter' && selectedCandidate && !selectedCandidate.applied && !busy) {
      e.preventDefault()
      void adoptCandidate(selectedCandidate)
    }
  }

  // 键盘流：← / → 切格，1–4 切候选，Space 按住闪切对比，Enter 采纳当前候选
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      keyHandlerRef.current(e)
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.key === ' ') setFlashCompare(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  async function saveSettings() {
    setBusy('保存设定…')
    setError('')
    try {
      const res = await api<{ chapter: Chapter; settings: AiSettings }>(
        `/api/chapters/${chapter.id}/ai-settings`,
        { revision: chapter.revision, settings },
        'PUT',
      )
      setChapter(res.chapter)
      setSavedSettings(res.settings)
      setSettings(res.settings)
      setNotice('本话设定已保存')
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy('')
    }
  }

  async function generatePanel() {
    setBusy('提交生图…')
    setError('')
    try {
      let currentChapter = chapter
      if (dirty) {
        setBusy('自动保存设定…')
        const saved = await api<{ chapter: Chapter; settings: AiSettings }>(
          `/api/chapters/${chapter.id}/ai-settings`,
          { revision: chapter.revision, settings },
          'PUT',
        )
        currentChapter = saved.chapter
        setChapter(saved.chapter)
        setSavedSettings(saved.settings)
        setSettings(saved.settings)
        setBusy('提交生图…')
      }
      const job = await send<AiJob>('/api/ai/jobs', {
        kind: 'panel',
        chapterId: currentChapter.id,
        revision: currentChapter.revision,
        target: panel.id,
        instruction,
        reference,
        stable: stableSeed,
      })
      remember(job)
      setNotice('已加入本机队列，可继续编辑其他画格。')
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy('')
    }
  }

  async function adoptCandidate(job: AiJob) {
    if (!job.resultId || appliedRef.current === job.id) return
    appliedRef.current = job.id
    setBusy('正在采纳…')
    setError('')
    try {
      const res = await api<{ chapter: Chapter }>(`/api/ai/results/${job.resultId}/apply`, {
        key: crypto.randomUUID(),
        revision: chapter.revision,
        confirmImage: panel.image,
      })
      setChapter(res.chapter)
      setNotice(`已采纳候选（种子 ${job.seed ?? '—'}）`)
      await refresh()
    } catch (e) {
      setError(problem(e))
    } finally {
      appliedRef.current = ''
      setBusy('')
    }
  }

  function patchSpec(patch: Partial<NonNullable<typeof spec>>) {
    if (!spec) return
    setSettings({
      ...settings,
      specs: settings.specs.map((s) => (s.panelId === spec.panelId ? { ...s, ...patch } : s)),
    })
  }

  function updateModel(patch: Partial<ImageModelConfig>) {
    setSettings({
      ...settings,
      imageModel: { ...modelCfg, model: modelId, ...patch },
    })
  }

  const stageStep = activeJob
    ? activeJob.status === 'queued'
      ? 1
      : 2
    : selectedCandidate
      ? selectedCandidate.applied
        ? 4
        : 3
      : 0

  return (
    <div className={css.shell}>
      {/* ==================== TOP BAR ==================== */}
      <WorkspaceTopbar
        backHref="/studio"
        backTitle="返回作品列表"
        crumb={
          chapter.mode === 'serial' ? `${chapter.workTitle} · 第 ${chapter.number} 话` : chapter.title
        }
        navItems={[
          { href: `/studio/episodes/${chapter.id}`, label: '分镜编辑' },
          { href: `/studio/episodes/${chapter.id}/desk`, label: '纸桌绘稿', active: true },
          { href: `/studio/works/${chapter.workId}/bible`, label: '设定集' },
          { href: `/studio/works/${chapter.workId}/outline`, label: '大纲与前情' },
        ]}
        right={
          <>
            <span className={css.online}>
              <i className={status?.online ? css.dotOk : css.dotOff} />
              {status?.online ? '本机在线' : '未连接'}
            </span>
            <button
              type="button"
              className={css.saveBtn}
              disabled={!dirty || Boolean(busy)}
              onClick={() => void saveSettings()}
            >
              <Save size={14} />
              {dirty ? '保存设定' : '已保存'}
            </button>
            {chapter.publicationId ? (
              <a className={css.pubLink} href={`/read/${chapter.id}`} target="_blank" rel="noopener">
                预览成品 ↗
              </a>
            ) : (
              <a className={css.pubLink} href={`/studio/episodes/${chapter.id}`}>
                上架 / 导出
              </a>
            )}
          </>
        }
      />

      {/* ==================== THREE-COLUMN WORKSPACE ==================== */}
      <div className={css.body}>
        {/* LEFT RAIL */}
        <aside className={css.leftRail}>
          <div className={css.leftSwitch} role="tablist" aria-label="画格视图">
            <button
              type="button"
              role="tab"
              aria-selected={leftMode === 'strip'}
              className={leftMode === 'strip' ? css.swActive : css.swBtn}
              onClick={() => setLeftMode('strip')}
            >
              <List size={13} />
              格序
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftMode === 'pages'}
              className={leftMode === 'pages' ? css.swActive : css.swBtn}
              onClick={() => setLeftMode('pages')}
            >
              <Grid2x2 size={13} />
              页览
            </button>
          </div>

          <div className={css.railHead}>
            <span>本话画格</span>
            <small>{chapter.panels.length} 格</small>
          </div>

          <div className={leftMode === 'pages' ? css.pageGrid : css.beatList}>
            {chapter.panels.map((p, i) => {
              const pJobs = jobs.filter((j) => j.kind === 'panel' && j.target === p.id)
              const running = pJobs.some(isActive)
              const ready = pJobs.some((j) => j.status === 'ready' && !j.applied)
              const active = i === index
              return (
                <button
                  key={p.id}
                  type="button"
                  draggable={Boolean(p.image)}
                  onDragStart={(e) => {
                    if (p.image) e.dataTransfer.setData('text/inkgrid-ref', p.image)
                  }}
                  className={active ? css.beatActive : css.beatCard}
                  onClick={() => {
                    setIndex(i)
                    setSelectedCandidateId('')
                  }}
                >
                  <div className={css.beatThumb}>
                    {p.image ? (
                      <img src={p.image} alt={`第 ${i + 1} 格`} />
                    ) : (
                      <span className={css.thumbEmpty}>#{i + 1}</span>
                    )}
                    <em className={active ? css.beatBadgeOn : css.beatBadge}>
                      {chapter.panels.length === 4 ? beatNames[i] : i + 1}
                    </em>
                  </div>
                  <div className={css.beatMeta}>
                    <strong>
                      {String(i + 1).padStart(2, '0')} {p.description.slice(0, 8) || '未写描述'}
                    </strong>
                    <small className={running ? css.stWarn : ready ? css.stHot : p.image ? css.stOk : css.stMuted}>
                      {running ? '绘图中' : ready ? '有候选' : p.image ? '已定稿' : '待绘制'}
                    </small>
                  </div>
                </button>
              )
            })}
          </div>

          <div className={css.railFoot}>
            <div className={css.castHead}>
              <span>本话角色</span>
              <a href={`/studio/works/${chapter.workId}/bible`}>设定集 ↗</a>
            </div>
            <div className={css.castAvatars}>
              {settings.characters.slice(0, 4).map((c) => (
                <span key={c.id} className={css.avatar} title={c.name}>
                  {c.image ? <img src={c.image} alt={c.name} /> : c.name.slice(0, 1)}
                </span>
              ))}
              {settings.characters.length === 0 && <small>未绑定角色</small>}
            </div>
            <small className={css.keyHint}>← / → 切格 · 拖图到参考源卡</small>
          </div>
        </aside>

        {/* CENTER DRAFTING TABLE */}
        <main className={css.desk}>
          {/* Floating top controls */}
          <div className={css.deskTop}>
            <div className={css.floatPill}>
              <strong className={css.hotText}>
                {chapter.panels.length === 4 ? beatNames[index] : `#${index + 1}`}
              </strong>
              <span>· {String(index + 1).padStart(2, '0')}</span>
              <small>{spec ? imageSizes[spec.ratio].join('×') : ''}</small>
            </div>
            <div className={css.floatPill}>
              <button
                type="button"
                className={css.pillBtn}
                onClick={() => {
                  setInspectorTab('gen')
                  setFlashCompare((v) => !v)
                }}
              >
                <Eye size={13} />
                {flashCompare ? '正在看原图' : '对比原图'}
              </button>
              <i className={css.pDivider} />
              <a href={`/studio/episodes/${chapter.id}/refine?panel=${panel.id}`} className={css.pillLink}>
                局部精修
              </a>
            </div>
          </div>

          {/* Status banner */}
          {(error || notice) && (
            <div className={error ? css.toastErr : css.toastOk} role="status">
              <span>{error || notice}</span>
              <button type="button" onClick={() => { setError(''); setNotice('') }} aria-label="关闭提示">
                <X size={13} />
              </button>
            </div>
          )}

          {/* Middle stage: Reference Card + Hero Paper Sheet + Layer Toggles */}
          <div className={css.stageWrap}>
            {/* Draggable Reference Source Card */}
            <div
              className={dragOverRef ? css.refCardOver : css.refCard}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('text/inkgrid-ref')) {
                  e.preventDefault()
                  setDragOverRef(true)
                }
              }}
              onDragLeave={() => setDragOverRef(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOverRef(false)
                const url = e.dataTransfer.getData('text/inkgrid-ref')
                if (url) {
                  setReference(url)
                  setNotice('已切换本帧参考图，点击「生成本格」生效。')
                }
              }}
            >
              <div className={css.refHead}>
                <span>参考源</span>
                {reference && (
                  <button type="button" onClick={() => setReference(null)}>
                    × 重置
                  </button>
                )}
              </div>
              <div className={css.refThumbs}>
                <div className={css.refBox} title={refActors[0]?.name || '未选角'}>
                  {refActors[0]?.image ? (
                    <img src={refActors[0].image} alt={refActors[0].name} />
                  ) : (
                    <span>{refActors[0] ? refActors[0].name.slice(0, 2) : '未选角'}</span>
                  )}
                </div>
                <em>+</em>
                <div
                  className={css.refBox}
                  title={reference ? '自定义参考' : refActors[1]?.name || (prevAnchorPanel ? '上一镜' : '空')}
                >
                  {reference ? (
                    <img src={reference} alt="自定义参考" />
                  ) : refActors[1]?.image ? (
                    <img src={refActors[1].image} alt={refActors[1].name} />
                  ) : prevAnchorPanel?.image ? (
                    <img src={prevAnchorPanel.image} alt="上一镜" />
                  ) : (
                    <span>{refActors[1] ? refActors[1].name.slice(0, 2) : '空'}</span>
                  )}
                </div>
              </div>
              <small>拖入左栏画格可替换</small>
            </div>

            {/* Hero Comic Paper Sheet with Crop Marks */}
            <div className={css.sheetOuter}>
              {showCropMarks && (
                <>
                  <i className={`${css.crop} ${css.cropTL}`} />
                  <i className={`${css.crop} ${css.cropTR}`} />
                  <i className={`${css.crop} ${css.cropBL}`} />
                  <i className={`${css.crop} ${css.cropBR}`} />
                </>
              )}
              <div className={css.paper}>
                <div className={css.art}>
                  {stageImage ? (
                    <img src={stageImage} alt={panel.description || `第 ${index + 1} 格`} />
                  ) : (
                    <div className={css.artBlank}>
                      <Sparkles size={28} strokeWidth={1.3} />
                      <strong>尚未绘制本帧</strong>
                      <span>在右侧选好画风与模型后点击「生成本格」</span>
                    </div>
                  )}
                  {showDialogue && panel.dialogue.trim() && (
                    <div className={css.dialogueOverlay}>{panel.dialogue}</div>
                  )}
                  {showHotspot && displayIssue && !selectedCandidate?.applied && (
                    <div className={css.hotspotBadge}>疑似：{castIssueText[displayIssue]}</div>
                  )}
                  {flashCompare && <div className={css.flashBadge}>对比：原图 / 前格</div>}
                </div>

                {/* Non-blocking 4-stage pipeline bar */}
                <div className={css.pipeBar} aria-label="生成进度">
                  <span className={stageStep >= 1 ? css.pipeDone : undefined}>① 提示</span>
                  <i>→</i>
                  <span className={activeJob ? css.pipeNow : stageStep >= 2 ? css.pipeDone : undefined}>
                    {activeJob ? (
                      <>
                        <LoaderCircle size={10} className="spin" /> 绘图中
                      </>
                    ) : (
                      '② 绘图'
                    )}
                  </span>
                  <i>→</i>
                  <span className={stageStep >= 3 ? css.pipeDone : undefined}>③ 复核</span>
                  <i>→</i>
                  <span className={stageStep === 3 ? css.pipeHot : stageStep === 4 ? css.pipeDone : undefined}>
                    {stageStep === 4 ? '④ 已采纳 ✓' : stageStep === 3 ? '④ 待采纳' : '④ 采纳'}
                  </span>
                </div>
              </div>
            </div>

            {/* Floating Layer Toggles */}
            <div className={css.layerBox}>
              <span className={css.layerTitle}>
                <Layers size={12} /> 画布图层
              </span>
              <button type="button" aria-pressed={showDialogue} onClick={() => setShowDialogue((v) => !v)}>
                <i /> 对白气泡 <em>{showDialogue ? '开' : '关'}</em>
              </button>
              <button type="button" aria-pressed={showCropMarks} onClick={() => setShowCropMarks((v) => !v)}>
                <i /> 裁切线 <em>{showCropMarks ? '开' : '关'}</em>
              </button>
              <button type="button" aria-pressed={showHotspot} onClick={() => setShowHotspot((v) => !v)}>
                <i /> 复核热区 <em>{showHotspot ? '开' : '关'}</em>
              </button>
            </div>
          </div>

          {/* Director's slate caption */}
          <p className={css.slate}>
            “{panel.description || '尚未填写本帧画面描述'}”
          </p>
          <div className={css.slateMeta}>
            <span>{spec?.shot || '未定景别'}</span>
            <i>·</i>
            <span>{spec?.ratio ?? '1:1'}</span>
            <i>·</i>
            <span>{spec?.continuity || '无连续性备注'}</span>
            {selectedCandidate?.seed != null && (
              <>
                <i>·</i>
                <span>Seed {selectedCandidate.seed}</span>
              </>
            )}
          </div>

          {/* Floating Candidate Filmstrip Dock */}
          <div className={css.dock}>
            <div className={css.dockHead}>
              <strong>候选胶片 · {readyCandidates.length} 张</strong>
              <small>1–4 切换 · 按住 Space 闪切对比 · Enter 采纳</small>
            </div>
            <div className={css.dockRow}>
              {readyCandidates.length === 0 ? (
                <div className={css.dockEmpty}>还没有本帧候选图，点击右下方「生成本格」开始。</div>
              ) : (
                readyCandidates.map((j, i) => {
                  const active = selectedCandidate?.id === j.id
                  const label = ['A', 'B', 'C', 'D'][i] ?? String(i + 1)
                  return (
                    <button
                      key={j.id}
                      type="button"
                      className={active ? css.candActive : css.cand}
                      onClick={() => setSelectedCandidateId(j.id)}
                    >
                      <img src={resultUrl(j)} alt={`候选 ${label}`} />
                      <em className={active ? css.candKeyOn : css.candKey}>{label}</em>
                      <span className={j.castIssue ? css.candWarn : css.candOk}>
                        {j.applied
                          ? '已采纳'
                          : j.castIssue
                            ? castIssueText[j.castIssue]
                            : j.castCheck === 'ok'
                              ? '复核通过'
                              : modelLabel(j.modelId)}
                      </span>
                    </button>
                  )
                })
              )}
              {selectedCandidate && !selectedCandidate.applied && (
                <button
                  type="button"
                  className={css.adoptBtn}
                  disabled={Boolean(busy)}
                  onClick={() => void adoptCandidate(selectedCandidate)}
                >
                  <Check size={14} />
                  采纳候选
                </button>
              )}
            </div>
          </div>
        </main>

        {/* RIGHT MINIMALIST INSPECTOR */}
        <aside className={css.inspector}>
          <div className={css.insTabs} role="tablist">
            {(
              [
                ['gen', '生成'],
                ['continuity', '连续性'],
                ['review', '复核'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={inspectorTab === k}
                className={inspectorTab === k ? css.insTabOn : css.insTab}
                onClick={() => setInspectorTab(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className={css.insBody}>
            {inspectorTab === 'gen' && (
              <>
                <section className={css.insSec}>
                  <span className={css.secIdx}>01 · 画风方向</span>
                  <select
                    className={css.select}
                    value={settings.artStyle ?? 'auto'}
                    onChange={(e) => setSettings({ ...settings, artStyle: e.target.value as ArtStyle })}
                  >
                    {Object.entries(artStyles).map(([id, item]) => (
                      <option key={id} value={id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <small>{artStyles[settings.artStyle ?? 'auto'].hint}</small>
                </section>

                <section className={css.insSec}>
                  <span className={css.secIdx}>02 · 生图模型</span>
                  <div className={css.seg}>
                    {(Object.keys(imageModels) as ImageModelId[]).map((id) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={id === modelId}
                        className={id === modelId ? css.segOn : css.segOff}
                        onClick={() =>
                          setSettings({
                            ...settings,
                            imageModel: id === defaultImageModel ? { model: 'flux4b' } : { model: id },
                          })
                        }
                      >
                        {imageModels[id].short}
                      </button>
                    ))}
                  </div>
                  <small>
                    {modelEntry.label} · {modelEntry.speedHint}
                    {!modelEntry.commercialOk && ' · 非商业许可'}
                  </small>
                </section>

                <section className={css.insSec}>
                  <span className={css.secIdx}>03 · 复核与一句式修复</span>
                  <div className={css.fixWrap}>
                    {quickFixes.map((item) => {
                      const flagged = item.issue === displayIssue
                      return (
                        <button
                          key={item.issue}
                          type="button"
                          className={flagged ? css.fixHot : css.fix}
                          onClick={() => setInstruction((cur) => applyQuickFix(cur, item))}
                        >
                          {flagged ? `↻ ${item.label}` : item.label}
                        </button>
                      )
                    })}
                  </div>
                  <textarea
                    rows={3}
                    maxLength={500}
                    className={css.textarea}
                    placeholder="补充一句话修正动作、表情或道具…"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                  />
                </section>

                <section className={css.advBox}>
                  <button
                    type="button"
                    className={css.advHead}
                    aria-expanded={advOpen}
                    onClick={() => setAdvOpen((v) => !v)}
                  >
                    <span>
                      <SlidersHorizontal size={13} /> 高级参数
                    </span>
                    <ChevronDown size={14} className={advOpen ? css.chevOpen : undefined} />
                  </button>
                  <small className={css.advSummary}>{modelSummaryText(modelCfg)}</small>
                  {advOpen && (
                    <div className={css.advGrid}>
                      <label>
                        步数
                        <input
                          type="number"
                          min={1}
                          max={80}
                          value={steps}
                          onChange={(e) => {
                            const v = Math.round(Number(e.target.value))
                            if (v >= 1 && v <= 80) updateModel({ steps: v })
                          }}
                        />
                      </label>
                      <label>
                        CFG
                        <input
                          type="number"
                          min={0}
                          max={20}
                          step={0.5}
                          value={cfg}
                          onChange={(e) => {
                            const v = Number(e.target.value)
                            if (v >= 0 && v <= 20) updateModel({ cfg: v })
                          }}
                        />
                      </label>
                      {modelEntry.defaults.shift !== null && (
                        <label>
                          Shift
                          <input
                            type="number"
                            min={0}
                            max={10}
                            step={0.5}
                            value={shift ?? modelEntry.defaults.shift}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (v >= 0 && v <= 10) updateModel({ shift: v })
                            }}
                          />
                        </label>
                      )}
                      <label className={css.checkRow}>
                        <input
                          type="checkbox"
                          checked={stableSeed}
                          onChange={(e) => setStableSeed(e.target.checked)}
                        />
                        沿用角色确定性种子
                      </label>
                      {loraPreset && (
                        <div className={css.loraBox}>
                          <label className={css.checkRow}>
                            <input
                              type="checkbox"
                              checked={loraOn}
                              onChange={(e) =>
                                updateModel({
                                  lora: e.target.checked
                                    ? { id: loraPreset.id, weight: loraPreset.defaultWeight }
                                    : null,
                                })
                              }
                            />
                            LoRA：{loraPreset.label}（{loraWeight.toFixed(2)}）
                          </label>
                          {loraOn && (
                            <input
                              type="range"
                              min={0}
                              max={2}
                              step={0.05}
                              value={loraWeight}
                              onChange={(e) =>
                                updateModel({ lora: { id: loraPreset.id, weight: Number(e.target.value) } })
                              }
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              </>
            )}

            {inspectorTab === 'continuity' && spec && (
              <div className={css.insSec}>
                <label className={css.field}>
                  画幅比例
                  <select
                    className={css.select}
                    value={spec.ratio}
                    onChange={(e) => patchSpec({ ratio: e.target.value as Ratio })}
                  >
                    {ratios.map((r) => (
                      <option key={r} value={r}>
                        {r}（{imageSizes[r].join('×')}）
                      </option>
                    ))}
                  </select>
                </label>
                <label className={css.field}>
                  镜头景别
                  <input
                    className={css.input}
                    maxLength={120}
                    value={spec.shot}
                    onChange={(e) => patchSpec({ shot: e.target.value })}
                  />
                </label>
                <label className={css.field}>
                  场景
                  <select
                    className={css.select}
                    value={spec.sceneRef ?? ''}
                    onChange={(e) => patchSpec({ sceneRef: e.target.value || null })}
                  >
                    <option value="">不指定场景</option>
                    {settings.scenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={css.field}>
                  <span>出场角色（最多 2 位）</span>
                  <div className={css.fixWrap}>
                    {settings.characters.length === 0 ? (
                      <small>
                        还没有角色，去 <a href={`/studio/works/${chapter.workId}/bible`}>设定集 ↗</a> 添加。
                      </small>
                    ) : (
                      settings.characters.map((c) => {
                        const on = spec.characterRefs.includes(c.id)
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className={on ? css.fixHot : css.fix}
                            disabled={!on && spec.characterRefs.length >= 2}
                            onClick={() =>
                              patchSpec({
                                characterRefs: on
                                  ? spec.characterRefs.filter((id) => id !== c.id)
                                  : [...spec.characterRefs, c.id],
                              })
                            }
                          >
                            {on ? `${spec.characterRefs.indexOf(c.id) + 1} · ` : ''}
                            {c.name}
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
                <label className={css.field}>
                  连续性与道具状态
                  <textarea
                    rows={4}
                    maxLength={300}
                    className={css.textarea}
                    value={spec.continuity}
                    onChange={(e) => patchSpec({ continuity: e.target.value })}
                  />
                </label>
              </div>
            )}

            {inspectorTab === 'review' && (
              <div className={css.insSec}>
                <span className={css.secIdx}>
                  <History size={12} /> 本格生成记录（{panelJobs.length}）
                </span>
                {panelJobs.length === 0 ? (
                  <small>还没有生图记录。</small>
                ) : (
                  panelJobs.slice(0, 8).map((j) => (
                    <div key={j.id} className={css.histItem}>
                      <strong>
                        {stateText[j.status]} · {modelLabel(j.modelId)}
                      </strong>
                      <small>
                        {j.castIssue ? `疑似${castIssueText[j.castIssue]}` : j.castCheck === 'ok' ? '复核通过' : '无异常标记'}
                        {j.seed != null ? ` · Seed ${j.seed}` : ''}
                      </small>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          <footer className={css.insFoot}>
            <button
              type="button"
              className={css.btnGhost}
              disabled={!dirty || Boolean(busy)}
              onClick={() => void saveSettings()}
            >
              保存设定
            </button>
            <button
              type="button"
              className={css.btnFire}
              disabled={Boolean(busy) || Boolean(activeJob) || !status?.online || Boolean(status?.image)}
              onClick={() => void generatePanel()}
            >
              {busy || (activeJob ? '绘图中…' : '生成本格')}
            </button>
          </footer>
        </aside>
      </div>
    </div>
  )
}
