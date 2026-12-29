'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Brush, Download, Eraser, RotateCcw } from 'lucide-react'
import type { Chapter } from '@/lib/types'
import { applyQuickFix, quickFixes } from '@/lib/ai/quick-fix'
import { problem, useAiActivity } from '@/components/ai/activity'
import { resultUrl } from '@/components/ai/ImageCandidates'
import css from './Refine.module.css'

type Tool = 'brush' | 'eraser'

export default function RefineCanvas({
  chapter,
  initialIndex,
}: {
  chapter: Chapter
  initialIndex: number
}) {
  const [index, setIndex] = useState(initialIndex)
  const [tool, setTool] = useState<Tool>('brush')
  const [brushSize, setBrushSize] = useState(44)
  const [strength, setStrength] = useState(0.62)
  const [feather, setFeather] = useState(16)
  const [split, setSplit] = useState(50)
  const [instruction, setInstruction] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [drawing, setDrawing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const panel = chapter.panels[index] ?? chapter.panels[0]
  const { jobs, remember, send } = useAiActivity(chapter.id, true)
  const candidates = useMemo(
    () => jobs.filter((j) => j.kind === 'panel' && j.target === panel.id && j.status === 'ready' && j.resultId).slice(0, 4),
    [jobs, panel.id],
  )
  const afterJob = candidates.find((j) => j.id === selectedId) ?? candidates[0] ?? null
  const beforeUrl = panel.image
  const afterUrl = afterJob ? resultUrl(afterJob) : panel.image

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      const idx = ['1', '2', '3', '4'].indexOf(e.key)
      if (idx >= 0 && candidates[idx]) setSelectedId(candidates[idx].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [candidates])

  function paint(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const rect = canvas.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over'
    ctx.fillStyle = 'rgba(200, 64, 37, 0.45)'
    ctx.beginPath()
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2)
    ctx.fill()
  }

  function clearMask() {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  function downloadMask() {
    const canvas = canvasRef.current
    if (!canvas) return
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = `mask-panel-${index + 1}.png`
    a.click()
  }

  async function queueRedraw() {
    setBusy(true)
    setMsg('')
    try {
      const job = await send('/api/ai/jobs', {
        kind: 'panel',
        chapterId: chapter.id,
        revision: chapter.revision,
        target: panel.id,
        instruction: instruction.trim(),
        reference: afterUrl ?? beforeUrl,
        stable: true,
      })
      remember(job as Parameters<typeof remember>[0])
      setMsg('已提交定向重绘任务，返回纸桌工作室可查看最新候选。')
    } catch (e) {
      setMsg(problem(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.shell}>
      <header className={css.topbar}>
        <div className={css.headLeft}>
          <a href={`/studio/episodes/${chapter.id}/desk`} className={css.back}>
            <ArrowLeft size={16} />
          </a>
          <span className={css.seal}>格</span>
          <strong>局部精修与 A/B 对比</strong>
          <small>
            第 {index + 1} / {chapter.panels.length} 格
          </small>
          <button
            type="button"
            className={css.exportBtn}
            disabled={index <= 0}
            onClick={() => {
              setIndex((i) => Math.max(0, i - 1))
              setSelectedId('')
              clearMask()
            }}
          >
            上一格
          </button>
          <button
            type="button"
            className={css.exportBtn}
            disabled={index >= chapter.panels.length - 1}
            onClick={() => {
              setIndex((i) => Math.min(chapter.panels.length - 1, i + 1))
              setSelectedId('')
              clearMask()
            }}
          >
            下一格
          </button>
        </div>
        <button type="button" className={css.exportBtn} onClick={downloadMask}>
          <Download size={14} /> 导出遮罩 PNG
        </button>
      </header>

      <div className={css.body}>
        {/* Left Brush Tools */}
        <aside className={css.tools}>
          <button
            type="button"
            className={tool === 'brush' ? css.toolOn : css.tool}
            onClick={() => setTool('brush')}
          >
            <Brush size={16} />
            <span>画笔</span>
          </button>
          <button
            type="button"
            className={tool === 'eraser' ? css.toolOn : css.tool}
            onClick={() => setTool('eraser')}
          >
            <Eraser size={16} />
            <span>橡皮</span>
          </button>
          <button type="button" className={css.tool} onClick={clearMask}>
            <RotateCcw size={16} />
            <span>清空</span>
          </button>
        </aside>

        {/* Center A/B Split + Interactive Mask Canvas */}
        <main className={css.center}>
          <div className={css.sheet}>
            <div className={css.sheetHead}>
              <span>A / B 卷帘对比 · 直接在画布涂抹遮罩</span>
              <label className={css.splitControl}>
                卷帘 {split}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={split}
                  onChange={(e) => setSplit(Number(e.target.value))}
                />
              </label>
            </div>
            <div className={css.stage}>
              {afterUrl ? (
                <img src={afterUrl} alt="候选 B" className={css.baseImg} />
              ) : (
                <div className={css.empty}>当前画格暂无图片</div>
              )}
              {beforeUrl && (
                <div className={css.beforeWrap} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
                  <img src={beforeUrl} alt="原图 A" />
                </div>
              )}
              <i className={css.curtainLine} style={{ left: `${split}%` }} />
              <canvas
                ref={canvasRef}
                width={768}
                height={768}
                className={css.maskCanvas}
                onPointerDown={(e) => {
                  setDrawing(true)
                  paint(e)
                }}
                onPointerMove={(e) => {
                  if (drawing) paint(e)
                }}
                onPointerUp={() => setDrawing(false)}
                onPointerLeave={() => setDrawing(false)}
              />
            </div>
          </div>

          <div className={css.dock}>
            <strong>候选胶片（{candidates.length}）</strong>
            <div className={css.dockRow}>
              {candidates.map((j, i) => (
                <button
                  key={j.id}
                  type="button"
                  className={afterJob?.id === j.id ? css.candOn : css.cand}
                  onClick={() => setSelectedId(j.id)}
                >
                  <img src={resultUrl(j)} alt={`候选 ${i + 1}`} />
                  <em>{['A', 'B', 'C', 'D'][i] ?? i + 1}</em>
                </button>
              ))}
              {candidates.length === 0 && <small>暂无多候选图，可先在纸桌生成。</small>}
            </div>
          </div>
        </main>

        {/* Right Inspector */}
        <aside className={css.inspector}>
          <h3>复核修正与遮罩参数</h3>
          <div className={css.fixGrid}>
            {quickFixes.map((item) => (
              <button
                key={item.issue}
                type="button"
                className={afterJob?.castIssue === item.issue ? css.fixHot : css.fix}
                onClick={() => setInstruction((cur) => applyQuickFix(cur, item))}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className={css.field}>
            定向重绘指令
            <textarea
              rows={4}
              maxLength={500}
              placeholder="例如：大雄右手捂住嘴角，左手平放支撑地面，保持鼓腮忍笑。"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          <label className={css.slider}>
            画笔大小：{brushSize}px
            <input
              type="range"
              min={12}
              max={120}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
            />
          </label>
          <label className={css.slider}>
            重绘幅度 Strength：{strength.toFixed(2)}
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.02}
              value={strength}
              onChange={(e) => setStrength(Number(e.target.value))}
            />
          </label>
          <label className={css.slider}>
            边缘羽化 Feather：{feather}px
            <input
              type="range"
              min={0}
              max={48}
              value={feather}
              onChange={(e) => setFeather(Number(e.target.value))}
            />
          </label>
          <small className={css.note}>
            提示：当前本机工作进程使用「当前图参考 + 定向修正词」重绘；遮罩 PNG 可导出用于 Draw Things 桌面端精确局部修图。
          </small>
          {msg && <p className={css.msg}>{msg}</p>}
          <button
            type="button"
            className={css.fireBtn}
            disabled={busy || !beforeUrl}
            onClick={() => void queueRedraw()}
          >
            {busy ? '提交中…' : '提交定向重绘'}
          </button>
        </aside>
      </div>
    </div>
  )
}
