'use client'

import { ChevronDown, History, SlidersHorizontal } from 'lucide-react'
import { artStyles, type ArtStyle } from '@/lib/ai/art-style'
import { defaultImageModel, imageModels, type ImageModelConfig, type ImageModelId } from '@/lib/ai/models'
import { applyQuickFix, modelLabel, modelSummaryText, quickFixes } from '@/lib/ai/quick-fix'
import { ratios, type AiJob, type AiSettings, type AiStatus, type CastIssue, type PanelSpec, type Ratio } from '@/lib/ai/types'
import { imageSizes } from '@/lib/layout'
import { stateText } from '@/components/ai/activity'
import BibleImport from '@/components/ai/BibleImport'
import { castIssueText } from './DeskStage'
import css from './StudioDesk.module.css'

export type InspectorTab = 'gen' | 'continuity' | 'review'

export default function DeskInspector({
  workId,
  settings,
  spec,
  status,
  panelJobs,
  activeJob,
  displayIssue,
  inspectorTab,
  advOpen,
  instruction,
  stableSeed,
  drawCount = 1,
  dirty,
  busy,
  onTab,
  onToggleAdv,
  onChangeSettings,
  onPatchSpec,
  onInstruction,
  onStableSeed,
  onDrawCount,
  onSaveSettings,
  onGenerate,
}: {
  workId: string
  settings: AiSettings
  spec?: PanelSpec
  status?: AiStatus
  panelJobs: AiJob[]
  activeJob?: AiJob
  displayIssue?: CastIssue
  inspectorTab: InspectorTab
  advOpen: boolean
  instruction: string
  stableSeed: boolean
  drawCount?: 1 | 2 | 4
  dirty: boolean
  busy: string
  onTab: (tab: InspectorTab) => void
  onToggleAdv: () => void
  onChangeSettings: (next: AiSettings) => void
  onPatchSpec: (patch: Partial<PanelSpec>) => void
  onInstruction: (updater: (cur: string) => string) => void
  onStableSeed: (stable: boolean) => void
  onDrawCount?: (count: 1 | 2 | 4) => void
  onSaveSettings: () => void
  onGenerate: () => void
}) {
  const modelCfg = settings.imageModel
  const modelId: ImageModelId = modelCfg?.model ?? defaultImageModel
  const modelEntry = imageModels[modelId]
  const modelUnavailable = status?.models?.[modelId] ?? null
  const steps = modelCfg?.steps ?? modelEntry.defaults.steps
  const cfg = modelCfg?.cfg ?? modelEntry.defaults.cfg
  const shift = modelCfg?.shift === undefined ? modelEntry.defaults.shift : modelCfg.shift
  const loraPreset = modelEntry.loras[0] ?? null
  const loraOn = Boolean(modelCfg?.lora && loraPreset && modelCfg.lora.id === loraPreset.id)
  const loraWeight = loraOn ? modelCfg!.lora!.weight : (loraPreset?.defaultWeight ?? 1)

  function updateModel(patch: Partial<ImageModelConfig>) {
    onChangeSettings({
      ...settings,
      imageModel: { ...modelCfg, model: modelId, ...patch },
    })
  }

  return (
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
            onClick={() => onTab(k)}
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
                onChange={(e) => onChangeSettings({ ...settings, artStyle: e.target.value as ArtStyle })}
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
                {(Object.keys(imageModels) as ImageModelId[]).map((id) => {
                  const unavailable = Boolean(status?.models?.[id])
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={id === modelId}
                      title={status?.models?.[id] ?? imageModels[id].label}
                      className={id === modelId ? css.segOn : css.segOff}
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          imageModel: id === defaultImageModel ? { model: 'flux4b' } : { model: id },
                        })
                      }
                    >
                      {imageModels[id].short}
                      {unavailable ? ' !' : ''}
                    </button>
                  )
                })}
              </div>
              <small>
                {modelEntry.label} · {modelEntry.speedHint}
                {!modelEntry.commercialOk && ' · 非商业许可'}
              </small>
              {modelUnavailable && <small className={css.modelWarn}>{modelUnavailable}</small>}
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
                      onClick={() => onInstruction((cur) => applyQuickFix(cur, item))}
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
                onChange={(e) => onInstruction(() => e.target.value)}
              />
            </section>

            <section className={css.advBox}>
              <button
                type="button"
                className={css.advHead}
                aria-expanded={advOpen}
                onClick={onToggleAdv}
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
                      onChange={(e) => onStableSeed(e.target.checked)}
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
            <div className={css.bibleImportRow}>
              <BibleImport workId={workId} settings={settings} change={onChangeSettings} />
            </div>
            <label className={css.field}>
              画幅比例
              <select
                className={css.select}
                value={spec.ratio}
                onChange={(e) => onPatchSpec({ ratio: e.target.value as Ratio })}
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
                onChange={(e) => onPatchSpec({ shot: e.target.value })}
              />
            </label>
            <label className={css.field}>
              场景
              <select
                className={css.select}
                value={spec.sceneRef ?? ''}
                onChange={(e) => onPatchSpec({ sceneRef: e.target.value || null })}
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
                    还没有角色，可点上方「从设定集导入」或去{' '}
                    <a href={`/studio/works/${workId}/bible`}>设定集 ↗</a> 添加。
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
                          onPatchSpec({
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
                onChange={(e) => onPatchSpec({ continuity: e.target.value })}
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
                    {j.castIssue
                      ? `疑似${castIssueText[j.castIssue]}`
                      : j.castCheck === 'ok'
                        ? '复核通过'
                        : '无异常标记'}
                    {j.seed != null ? ` · Seed ${j.seed}` : ''}
                  </small>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <footer className={css.insFootWrap}>
        {onDrawCount && (
          <div className={css.batchRow} role="group" aria-label="生成张数">
            <span>候选数</span>
            {([1, 2, 4] as const).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={drawCount === n}
                className={drawCount === n ? css.batchOn : css.batchOff}
                onClick={() => onDrawCount(n)}
              >
                ×{n}
              </button>
            ))}
          </div>
        )}
        <div className={css.insFoot}>
          <button
            type="button"
            className={css.btnGhost}
            disabled={!dirty || Boolean(busy)}
            onClick={onSaveSettings}
          >
            保存设定
          </button>
          <button
            type="button"
            className={css.btnFire}
            disabled={
              Boolean(busy) ||
              Boolean(activeJob) ||
              !status?.online ||
              Boolean(status?.image) ||
              Boolean(modelUnavailable)
            }
            onClick={onGenerate}
          >
            {busy || (activeJob ? '绘图中…' : drawCount > 1 ? `连抽 ${drawCount} 张` : '生成本格')}
          </button>
        </div>
      </footer>
    </aside>
  )
}
