import { useEffect } from 'react'
import { Check, Undo2, UserRound } from 'lucide-react'
import { ratios, type AiJob, type AiSettings, type PanelSpec } from '@/lib/ai/types'
import { imageSizes } from '@/lib/layout'
import type { Panel } from '@/lib/types'
import { ReferencePicker, type Upload } from './WorldEditor'
import css from './Studio.module.css'

export function ShotEditor({
  settings,
  panels,
  spec,
  change,
  options,
  setOptions,
  upload,
  editWorld,
}: {
  settings: AiSettings
  panels: Panel[]
  spec: PanelSpec
  change: (spec: PanelSpec) => void
  options: ImageOptions
  setOptions: (v: ImageOptions) => void
  upload: Upload
  editWorld: () => void
}) {
  const refs = spec.characterRefs
  const primary = settings.characters.find((c) => c.id === refs[0])
  const referenceCount = settings.characters.filter((c) => refs.includes(c.id) && c.image).length
  return (
    <div className={css.stack}>
      <div className={css.row}>
        <strong>画幅</strong>
        {ratios.map((ratio) => (
          <button
            key={ratio}
            aria-pressed={spec.ratio === ratio}
            onClick={() => change({ ...spec, ratio })}
            className={css.choice}
          >
            <i style={{ aspectRatio: ratio.replace(':', '/'), height: ratio === '3:4' ? 17 : 13 }} />
            {ratio}
          </button>
        ))}
        <small>{imageSizes[spec.ratio].join(' × ')} 像素</small>
      </div>
      <div className={css.columns}>
        <label>
          镜头
          <input
            maxLength={120}
            placeholder="例如，低机位双人中景"
            value={spec.shot}
            onChange={(e) => change({ ...spec, shot: e.target.value })}
          />
        </label>
        <label>
          场景
          <select
            value={spec.sceneRef ?? ''}
            onChange={(e) => change({ ...spec, sceneRef: e.target.value || null })}
          >
            <option value="">不指定场景</option>
            {settings.scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={css.row}>
        <strong>出场角色</strong>
        {settings.characters.map((c) => {
          const chosen = refs.includes(c.id)
          return (
            <button
              key={c.id}
              className={css.choice}
              aria-pressed={chosen}
              disabled={!chosen && refs.length >= 2}
              onClick={() =>
                change({
                  ...spec,
                  characterRefs: chosen ? refs.filter((id) => id !== c.id) : [...refs, c.id],
                })
              }
            >
              {c.image ? <img alt="" src={c.image} /> : <UserRound />}
              {chosen && refs.indexOf(c.id) + 1 + ' · '}
              {c.name}
            </button>
          )
        })}
        <button className={css.link} onClick={editWorld}>
          编辑角色与画风
        </button>
      </div>
      {primary && (
        <div className={css.seed}>
          <div className={css.row}>
            <button
              className={css.choice}
              aria-pressed={options.stable !== false}
              onClick={() => setOptions({ ...options, stable: true })}
            >
              沿用角色种子
            </button>
            <button
              className={css.choice}
              aria-pressed={options.stable === false}
              onClick={() => setOptions({ ...options, stable: false })}
            >
              使用新种子
            </button>
          </div>
          <small>
            {options.stable === false
              ? '本次随机选择种子，仍使用已选的角色参考图。'
              : `由首位角色「${primary.name}」的外观、定稿和画风确定种子，配角变化不影响种子。`}
            {!primary.image && '建议先为首位角色选定一张参考图。'}
          </small>
        </div>
      )}
      <div className={css.columns}>
        <label>
          连续性
          <textarea
            placeholder="道具在谁手中、衣着和动作的变化…"
            maxLength={300}
            rows={2}
            value={spec.continuity}
            onChange={(e) => change({ ...spec, continuity: e.target.value })}
          />
        </label>
        <label>
          仅本次生图的补充要求
          <textarea
            placeholder="例如，只画背影，人物在画面右侧"
            maxLength={500}
            rows={2}
            value={options.instruction}
            onChange={(e) => setOptions({ ...options, instruction: e.target.value })}
          />
        </label>
      </div>
      {referenceCount < 2 || options.reference ? (
        <>
          <small>已选 {referenceCount} 张角色图，按选择顺序传入。可另选一张构图或动作参考图。</small>
          <ReferencePicker
            panels={panels}
            value={options.reference}
            upload={upload}
            onChange={(reference) => setOptions({ ...options, reference })}
          />
          {referenceCount === 2 && <p className={css.warning}>已选两张角色图，请先取消额外参考。</p>}
        </>
      ) : (
        <small>已使用两张角色参考图。</small>
      )}
      {spec.needsReview && (
        <button className={css.light} onClick={() => change({ ...spec, needsReview: false })}>
          <Check />
          画面内容有变化，我已核对本格设定
        </button>
      )}
    </div>
  )
}

export type ImageOptions = { instruction: string; reference: string | null; stable?: boolean }

export function resultUrl(job: AiJob) {
  return '/api/ai/results/' + job.resultId + '/image'
}

export default function ImageCandidates({
  current,
  candidates,
  selected,
  select,
  blocked,
  apply,
  dismiss,
}: {
  current: string | null
  candidates: AiJob[]
  selected: string
  select: (id: string) => void
  blocked: boolean
  apply: (job: AiJob, restore?: boolean) => void
  dismiss: () => void
}) {
  const list = candidates.filter((j) => j.resultId && j.status === 'ready')
  const job = list.find((j) => j.id === selected) ?? list[0]
  useEffect(() => {
    if (list.length <= 1) return
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const idx = ['1', '2', '3', '4'].indexOf(e.key)
      if (idx >= 0 && list[idx]) select(list[idx].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [list, select])
  if (!job) return null
  return (
    <div className={css.stack}>
      <div className={css.row}>
        <h3>比较候选 · {list.length} 张</h3>
        {list.length > 1 && <small>按 1–{Math.min(4, list.length)} 键快速切换</small>}
      </div>
      {list.length > 1 && (
        <div className={css.strip}>
          {list.map((j, i) => (
            <button key={j.id} aria-pressed={job.id === j.id} onClick={() => select(j.id)}>
              <img loading="lazy" alt={`候选图 ${list.length - i}`} src={resultUrl(j)} />
            </button>
          ))}
        </div>
      )}
      <div className={css.compare}>
        <figure>
          {current ? (
            <a href={current} target="_blank" rel="noopener">
              <img alt="当前图片" src={current} />
            </a>
          ) : (
            <span>暂无图片</span>
          )}
          <figcaption>当前图片</figcaption>
        </figure>
        <figure>
          <a href={resultUrl(job)} target="_blank" rel="noopener">
            <img src={resultUrl(job)} alt="候选预览" />
          </a>
          <figcaption>
            {job.applied ? '曾采纳' : '候选图'} · 种子 {job.seed}
          </figcaption>
        </figure>
      </div>
      <div className={css.row}>
        <small>点击图片查看大图</small>
        {job.canRestore && (
          <button disabled={blocked} className={css.light} onClick={() => apply(job, true)}>
            <Undo2 />
            恢复原图
          </button>
        )}
        <button className={css.light} onClick={dismiss}>
          {current ? '保留原图' : '暂不采用'}
        </button>
        {!job.applied && (
          <button className={css.action} disabled={blocked} onClick={() => apply(job)}>
            <Check />
            采用这张
          </button>
        )}
      </div>
    </div>
  )
}
