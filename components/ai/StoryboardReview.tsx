import { useState } from 'react'
import { ArrowUp, ArrowDown, Brush, Check, MinusCircle, Undo2 } from 'lucide-react'
import type { AiSettings, PlanRow, Proposal } from '@/lib/ai/types'
import type { Panel } from '@/lib/types'
import { layoutNames, paginatePlan, pagePositions, isManga } from '@/lib/layout'
import { splitStory } from '@/lib/split'
import { PagePreview, RatioSelect } from './FramePlanner'
import css from './Studio.module.css'

type Props = {
  original: Panel[]
  story: string
  proposal: Proposal
  settings: AiSettings
  blocked: boolean
  drawBlocked: boolean
  onDraw: (rows: PlanRow[], remove: string[]) => void
  onApply: (rows: PlanRow[], remove: string[]) => void
  onDismiss: () => void
  onEdit: () => void
}

export default function StoryboardReview({
  original,
  story,
  proposal,
  settings,
  blocked,
  drawBlocked,
  onDraw,
  onApply,
  onDismiss,
  onEdit,
}: Props) {
  // 使用原稿 ID 显式绑定，按提案序号只查新建议，绝不按位置继承旧图。
  const empty =
    original.length === 1 && !original[0].description && !original[0].dialogue && !original[0].image
  const [edits, setEdits] = useState(() =>
    proposal.panels.map((p, proposalIndex) => ({
      proposalIndex,
      ratio: p.frame ? p.ratio : undefined,
      shot: p.shot,
      continuity: p.continuity,
      description: p.action,
      dialogue: p.dialogue.map((line) => line.text).join('\n'),
    })),
  )
  const [targets, setTargets] = useState(() => edits.map(() => -1))
  const [remove, setRemove] = useState(() => {
    if (empty) return [original[0].id]
    // 新建作品会先按句拆格。提案默认替代这些占位格，避免把同一段故事画两次。
    const split = splitStory(story)
    const untouched =
      original.length === split.length &&
      original.every(
        (p, i) =>
          !p.frame && !p.image && p.description === split[i].description && p.dialogue === split[i].dialogue,
      ) &&
      settings.specs.every(
        (s) =>
          !s.characterRefs.length &&
          !s.sceneRef &&
          !s.shot &&
          !s.continuity &&
          !s.needsReview &&
          s.ratio === '4:3',
      )
    return untouched ? original.map((p) => p.id) : []
  })
  const [order, setOrder] = useState<number[]>([])
  const lines: PlanRow[] = []
  original.forEach((panel, i) => {
    if (remove.includes(panel.id)) return
    const update = edits[targets.indexOf(i)]
    lines.push({ panelId: panel.id, ...(update ?? { proposalIndex: null }) })
  })
  edits.forEach((entry, i) => {
    if (targets[i] === -1) lines.push({ panelId: null, ...entry })
  })
  const positions = order.length ? order : lines.map((_, i) => i)
  const rows = positions.map((i) => lines[i])
  const draft = rows.map((row) => {
    const prior = original.find((p) => p.id === row.panelId)
    const next = row.proposalIndex === null ? undefined : proposal.panels[row.proposalIndex]
    const frame = next?.frame ?? prior?.frame
    return {
      image: prior?.image,
      frame: frame && { ...frame, ratio: row.ratio ?? next?.ratio ?? frame.ratio },
    }
  })
  const preview = paginatePlan(draft, (i) => original.find((p) => p.id === rows[i].panelId)?.frame)
  const spots = pagePositions(preview)
  const selected = edits.filter((_, i) => targets[i] !== -2)
  const removedImages = original.filter((panel) => remove.includes(panel.id) && panel.image).length
  const cast = proposal.discovered ?? settings.characters
  const blank = preview.filter((p) => !p.image).length
  const invalid = !selected.length || selected.some((e) => !e.description.trim()) || rows.length > 48

  function reset(replace: boolean) {
    setTargets(edits.map(() => -1))
    setRemove(replace ? original.map((p) => p.id) : [])
    setOrder([])
    onEdit()
  }

  function move(position: number, by: number) {
    const next = positions.slice()
    next.splice(position + by, 0, ...next.splice(position, 1))
    setOrder(next)
    onEdit()
  }

  function confirmPlan() {
    if (
      !empty &&
      remove.length &&
      !window.confirm(
        '将从草稿移除 ' + remove.length + ' 格，其中 ' + removedImages + ' 格有图。确认按预览写入草稿？',
      )
    )
      return
    onApply(rows, remove)
  }

  function confirmDraw() {
    const removed = !empty && remove.length ? '从草稿移除 ' + remove.length + ' 格无图分镜。' : ''
    if (
      window.confirm(
        removed +
          '按最终顺序保存 ' +
          rows.length +
          ' 格，自动补充角色定稿并绘制其中 ' +
          blank +
          ' 格空白画面。保留已有图片和书架版。继续吗？',
      )
    )
      onDraw(rows, remove)
  }

  return (
    <section className={css.stack}>
      <div className={css.row}>
        <h3>检查提案 · {edits.length} 格</h3>
        <button className={css.light} onClick={() => reset(false)}>
          追加到末尾
        </button>
        <button className={css.light} onClick={() => reset(true)}>
          整份替换
        </button>
      </div>
      <p className={css.hint}>
        {empty
          ? '采纳后将填入本话。'
          : remove.length === original.length
            ? '将用提案替换本话原有分镜。如需保留原稿，选「追加到末尾」。'
            : '保留原稿时，新格会追加到末尾。原稿只是按句拆分的占位格时，可选「整份替换」避免重复。'}
        选「更新」会保留对应原图，请核对图文。
      </p>
      {!!proposal.discovered?.length && (
        <div className={css.card}>
          <h3>从故事提取的角色 · 采纳后存入角色与画风</h3>
          {proposal.discovered.map((person) => (
            <p key={person.id}>
              <strong>{person.name}</strong>　{person.description}
            </p>
          ))}
        </div>
      )}
      {edits.map((e, i) => {
        const source = proposal.panels[i]
        const originalPanel = original[targets[i]]
        const spot = isManga(source.frame?.layout) && spots[rows.findIndex((row) => row.proposalIndex === i)]
        const people = source.characterRefs.map((id) => cast.find((c) => c.id === id)?.name)
        const scene = settings.scenes.find((s) => s.id === source.sceneRef)?.name
        const speakers = source.dialogue.map((line) => cast.find((c) => c.id === line.speakerRef)?.name)
        const patch = (value: Partial<typeof e>) => {
          setEdits(edits.map((item, n) => (n === i ? { ...item, ...value } : item)))
          onEdit()
        }
        return (
          <article className={css.card} key={i}>
            <div className={css.row}>
              <strong>提案 {i + 1}</strong>
              <small>
                {spot && (
                  <>
                    {'第 ' +
                      spot.page +
                      ' 页 · 第 ' +
                      spot.row +
                      ' 行 ' +
                      spot.position +
                      (spot.turn ? ' · 翻页' : '')}
                    　
                  </>
                )}
                {[source.frame ? layoutNames[source.frame.layout] : source.ratio, scene, ...people]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              <select
                className={css.push}
                aria-label={`提案 ${i + 1} 的去向`}
                value={targets[i]}
                onChange={(event) => {
                  const target = Number(event.target.value)
                  setTargets(targets.map((v, n) => (n === i ? target : v)))
                  if (target >= 0) setRemove(remove.filter((id) => id !== original[target].id))
                  setOrder([])
                  onEdit()
                }}
              >
                <option value={-1}>作为新格</option>
                <option value={-2}>跳过此格</option>
                {original.map((panel, n) => (
                  <option key={panel.id} value={n} disabled={targets.includes(n) && targets[i] !== n}>
                    更新第 {n + 1} 格{panel.image && ' · 保图'}
                  </option>
                ))}
              </select>
            </div>
            {originalPanel && (
              <div className={css.original}>
                {originalPanel.image && <img alt="保留原图" src={originalPanel.image} />}
                <div>
                  原稿　{originalPanel.description || '暂无描述'}
                  {originalPanel.dialogue && <div>对白　{originalPanel.dialogue}</div>}
                </div>
              </div>
            )}
            {targets[i] !== -2 && (
              <>
                {e.ratio && (
                  <div className={css.row}>
                    <label className={css.count}>
                      画幅
                      <RatioSelect
                        label={`提案 ${i + 1} 画幅`}
                        ratio={e.ratio}
                        change={(ratio) => patch({ ratio })}
                      />
                    </label>
                    {e.ratio !== source.ratio && <small>画幅已调整，请核对镜头构图。</small>}
                  </div>
                )}
                <div className={css.columns}>
                  <label>
                    画面
                    <textarea
                      aria-label={`提案 ${i + 1} 画面`}
                      maxLength={1000}
                      rows={3}
                      value={e.description}
                      onChange={(evt) => patch({ description: evt.target.value })}
                    />
                  </label>
                  <label>
                    对白
                    <textarea
                      aria-label={`提案 ${i + 1} 对白`}
                      maxLength={256}
                      rows={3}
                      value={e.dialogue}
                      onChange={(evt) => patch({ dialogue: evt.target.value })}
                    />
                    {speakers.some(Boolean) &&
                      e.dialogue === source.dialogue.map((d) => d.text).join('\n') && (
                        <small>说话顺序　{speakers.map((name) => name || '未指定').join('、')}</small>
                      )}
                  </label>
                </div>
                <div className={css.columns}>
                  <label>
                    镜头
                    <textarea
                      aria-label={`提案 ${i + 1} 镜头`}
                      rows={2}
                      maxLength={120}
                      value={e.shot}
                      onChange={(evt) => patch({ shot: evt.target.value })}
                    />
                  </label>
                  <label>
                    连续性
                    <textarea
                      aria-label={`提案 ${i + 1} 连续性`}
                      rows={2}
                      maxLength={300}
                      value={e.continuity}
                      onChange={(evt) => patch({ continuity: evt.target.value })}
                    />
                  </label>
                </div>
              </>
            )}
          </article>
        )
      })}
      <h3>最终顺序 · {rows.length} / 48</h3>
      {preview.some((p) => p.frame) && (
        <>
          <PagePreview panels={preview} />
          <small>
            画框编号对应下方列表，成稿对白另排。
            {preview.some((p) => !p.frame) && '未设置画幅的旧格用占位框表示，成稿保留原图比例。'}
          </small>
        </>
      )}
      <div className={css.plan}>
        {rows.map((row, i) => {
          const before = original.findIndex((p) => p.id === row.panelId)
          const base = original[before]
          const old = row.proposalIndex === null
          return (
            <div key={i}>
              <b>{i + 1}</b>
              {base?.image && <img src={base.image} alt="原图" />}
              <span>
                <small>
                  {!base ? '新增' : old ? '保留原格 ' + (before + 1) : '更新原格 ' + (before + 1)}
                </small>
                {row.description ?? base?.description ?? ''}
              </span>
              <button aria-label={`上移预览第 ${i + 1} 格`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </button>
              <button
                aria-label={`下移预览第 ${i + 1} 格`}
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </button>
              {old && (
                <button
                  aria-label={`移除原格 ${before + 1}`}
                  onClick={() => {
                    setOrder([])
                    setRemove([...remove, base.id])
                    onEdit()
                  }}
                >
                  <MinusCircle />
                </button>
              )}
            </div>
          )
        })}
        {original.map(
          (p, i) =>
            remove.includes(p.id) && (
              <div key={p.id} className={css.deleted}>
                {p.image && <img src={p.image} alt="待移除原图" />}
                <span>
                  将移除原格 {i + 1}　{p.description || p.dialogue || '空白分镜'}
                </span>
                <button
                  aria-label={`保留原格 ${i + 1}`}
                  onClick={() => {
                    setOrder([])
                    setRemove(remove.filter((id) => id !== p.id))
                    onEdit()
                  }}
                >
                  <Undo2 />
                </button>
              </div>
            ),
        )}
      </div>
      {invalid && (
        <p className={css.warning}>
          {rows.length > 48 ? '每话最多 48 格，请调整保留范围。' : '请至少选择一格，并补齐所选画面。'}
        </p>
      )}
      {removedImages > 0 && (
        <p className={css.warning}>
          自动绘制会保留原图。请先在上方保留已配图的 {removedImages} 格，再选择「采纳并生成漫画」。
        </p>
      )}
      <div className={css.row}>
        <small>
          采纳 {selected.length} 格，移除 {remove.length} 格，书架保持不变。
        </small>
        <button className={css.light} onClick={onDismiss}>
          不采用
        </button>
        <button className={css.primary} disabled={blocked || invalid} onClick={confirmPlan}>
          <Check />
          采纳分镜
        </button>
        <button
          className={css.action}
          disabled={blocked || invalid || drawBlocked || removedImages > 0 || !blank}
          onClick={confirmDraw}
        >
          <Brush />
          采纳并生成漫画
        </button>
      </div>
    </section>
  )
}
