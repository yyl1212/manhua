'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Save } from 'lucide-react'
import WorkspaceTopbar from '@/components/WorkspaceTopbar'
import { api, isActive, problem, useAiActivity } from '@/components/ai/activity'
import { resultUrl } from '@/components/ai/ImageCandidates'
import type { AiJob, AiSettings } from '@/lib/ai/types'
import type { Chapter, Panel } from '@/lib/types'
import DeskRail, { type LeftMode } from './DeskRail'
import DeskStage from './DeskStage'
import DeskInspector, { type InspectorTab } from './DeskInspector'
import DeskPublishPopover from './DeskPublishPopover'
import css from './StudioDesk.module.css'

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
  const [savedChapter, setSavedChapter] = useState(initialChapter)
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
  const [drawCount, setDrawCount] = useState<1 | 2 | 4>(1)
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
  const chapterDirty = useMemo(
    () =>
      JSON.stringify(chapter.panels.map((p) => [p.id, p.description, p.dialogue])) !==
      JSON.stringify(savedChapter.panels.map((p) => [p.id, p.description, p.dialogue])),
    [chapter.panels, savedChapter.panels],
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

  async function saveChapterCopy(base: Chapter = chapter) {
    const saved = await api<Chapter>(
      `/api/chapters/${base.id}`,
      {
        revision: base.revision,
        title: base.title,
        story: base.story,
        panels: base.panels,
      },
      'PUT',
    )
    setChapter(saved)
    setSavedChapter(saved)
    return saved
  }

  async function saveSettings(base: Chapter = chapter) {
    setBusy('保存设定…')
    setError('')
    try {
      const current = chapterDirty ? await saveChapterCopy(base) : base
      const res = await api<{ chapter: Chapter; settings: AiSettings }>(
        `/api/chapters/${current.id}/ai-settings`,
        { revision: current.revision, settings },
        'PUT',
      )
      setChapter(res.chapter)
      setSavedChapter(res.chapter)
      setSavedSettings(res.settings)
      setSettings(res.settings)
      setNotice('本话设定已保存')
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy('')
    }
  }

  async function saveCopyOnly() {
    setBusy('保存文案…')
    setError('')
    try {
      await saveChapterCopy(chapter)
      setNotice('画格文案已保存')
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
      let current = chapter
      if (chapterDirty) {
        setBusy('保存文案…')
        current = await saveChapterCopy(current)
      }
      if (dirty) {
        setBusy('保存设定…')
        const saved = await api<{ chapter: Chapter; settings: AiSettings }>(
          `/api/chapters/${current.id}/ai-settings`,
          { revision: current.revision, settings },
          'PUT',
        )
        current = saved.chapter
        setChapter(saved.chapter)
        setSavedChapter(saved.chapter)
        setSavedSettings(saved.settings)
        setSettings(saved.settings)
      }
      setBusy(drawCount > 1 ? `排队 ${drawCount} 张…` : '提交生图…')
      const queued: AiJob[] = []
      for (let v = 1; v <= drawCount; v++) {
        const job = await send<AiJob>('/api/ai/jobs', {
          kind: 'panel',
          chapterId: current.id,
          revision: current.revision,
          target: panel.id,
          instruction,
          reference,
          stable: stableSeed,
          ...(drawCount > 1 ? { variant: v } : {}),
        })
        remember(job)
        queued.push(job)
      }
      setNotice(
        queued.length > 1
          ? `已连抽加入 ${queued.length} 张候选任务，可继续编辑其他画格。`
          : '已加入本机队列，可继续编辑其他画格。',
      )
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
      setSavedChapter((prev) => ({ ...prev, revision: res.chapter.revision, panels: res.chapter.panels }))
      setNotice(`已采纳候选（种子 ${job.seed ?? '—'}）`)
      await refresh()
    } catch (e) {
      setError(problem(e))
    } finally {
      appliedRef.current = ''
      setBusy('')
    }
  }

  function patchPanel(patch: Partial<Pick<Panel, 'description' | 'dialogue'>>) {
    setChapter((cur) => ({
      ...cur,
      panels: cur.panels.map((p) => (p.id === panel.id ? { ...p, ...patch } : p)),
    }))
  }

  function patchSpec(patch: Partial<NonNullable<typeof spec>>) {
    if (!spec) return
    setSettings({
      ...settings,
      specs: settings.specs.map((s) => (s.panelId === spec.panelId ? { ...s, ...patch } : s)),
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
              disabled={(!dirty && !chapterDirty) || Boolean(busy)}
              onClick={() => void saveSettings()}
            >
              <Save size={14} />
              {dirty || chapterDirty ? '保存变更' : '已保存'}
            </button>
            <DeskPublishPopover
              chapter={chapter}
              onChapterUpdate={(next) => {
                setChapter(next)
                setSavedChapter(next)
              }}
              onNotice={setNotice}
              onError={setError}
            />
          </>
        }
      />

      <div className={css.body}>
        <DeskRail
          chapter={chapter}
          settings={settings}
          jobs={jobs}
          index={index}
          leftMode={leftMode}
          onLeftMode={setLeftMode}
          onSelect={(i) => {
            setIndex(i)
            setSelectedCandidateId('')
          }}
        />

        <DeskStage
          chapter={chapter}
          panel={panel}
          spec={spec}
          index={index}
          stageImage={stageImage}
          refActors={refActors}
          prevAnchorImage={prevAnchorPanel?.image ?? null}
          reference={reference}
          dragOverRef={dragOverRef}
          showDialogue={showDialogue}
          showCropMarks={showCropMarks}
          showHotspot={showHotspot}
          flashCompare={flashCompare}
          displayIssue={displayIssue}
          activeJob={activeJob}
          readyCandidates={readyCandidates}
          selectedCandidate={selectedCandidate}
          stageStep={stageStep}
          error={error}
          notice={notice}
          chapterDirty={chapterDirty}
          busy={busy}
          onClearToast={() => {
            setError('')
            setNotice('')
          }}
          onDragOverRef={setDragOverRef}
          onDropRef={(url) => {
            setReference(url)
            setNotice('已切换本帧参考图，点击「生成本格」生效。')
          }}
          onResetRef={() => setReference(null)}
          onToggleFlash={() => {
            setInspectorTab('gen')
            setFlashCompare((v) => !v)
          }}
          onToggleDialogue={() => setShowDialogue((v) => !v)}
          onToggleCropMarks={() => setShowCropMarks((v) => !v)}
          onToggleHotspot={() => setShowHotspot((v) => !v)}
          onSelectCandidate={setSelectedCandidateId}
          onAdopt={(job) => void adoptCandidate(job)}
          onPatchPanel={patchPanel}
          onSaveChapter={() => void saveCopyOnly()}
        />

        <DeskInspector
          workId={chapter.workId}
          settings={settings}
          spec={spec}
          status={status}
          panelJobs={panelJobs}
          activeJob={activeJob}
          displayIssue={displayIssue}
          inspectorTab={inspectorTab}
          advOpen={advOpen}
          instruction={instruction}
          stableSeed={stableSeed}
          drawCount={drawCount}
          dirty={dirty}
          busy={busy}
          onTab={setInspectorTab}
          onToggleAdv={() => setAdvOpen((v) => !v)}
          onChangeSettings={setSettings}
          onPatchSpec={patchSpec}
          onInstruction={(updater) => setInstruction((cur) => updater(cur))}
          onStableSeed={setStableSeed}
          onDrawCount={setDrawCount}
          onSaveSettings={() => void saveSettings()}
          onGenerate={() => void generatePanel()}
        />
      </div>
    </div>
  )
}
