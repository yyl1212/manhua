import { useId, useState } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import {
  defaultImageModel,
  imageModels,
  type ImageModelConfig,
  type ImageModelId,
} from '@/lib/ai/models'
import { modelSummaryText } from '@/lib/ai/quick-fix'
import type { AiSettings, AiStatus } from '@/lib/ai/types'
import css from './Studio.module.css'

type Props = {
  settings: AiSettings
  change: (settings: AiSettings) => void
  changed: boolean
  hasResults: boolean
  modelsStatus?: AiStatus['models']
}

export default function ModelPicker({ settings, change, changed, hasResults, modelsStatus }: Props) {
  const [open, setOpen] = useState(false)
  const hintId = useId()
  const config = settings.imageModel
  const modelId: ImageModelId = config?.model ?? defaultImageModel
  const entry = imageModels[modelId]
  const steps = config?.steps ?? entry.defaults.steps
  const cfg = config?.cfg ?? entry.defaults.cfg
  const shift = config?.shift === undefined ? entry.defaults.shift : config.shift
  const loraPreset = entry.loras[0] ?? null
  const loraOn = Boolean(config?.lora && loraPreset && config.lora.id === loraPreset.id)
  const loraWeight = loraOn ? config!.lora!.weight : (loraPreset?.defaultWeight ?? 1)

  function setModel(nextId: ImageModelId) {
    if (nextId === modelId) return
    change({
      ...settings,
      imageModel: nextId === defaultImageModel ? { model: 'flux4b' } : { model: nextId },
    })
  }

  function update(patch: Partial<ImageModelConfig>) {
    change({
      ...settings,
      imageModel: {
        ...config,
        model: modelId,
        ...patch,
      },
    })
  }

  return (
    <div className={css.modelPanel} role="group" aria-label="生图模型">
      <div className={css.modelHead}>
        <span className={css.modelTitle}>生图模型</span>
        <div className={css.modelSeg} role="radiogroup" aria-label="选择生图模型">
          {(Object.keys(imageModels) as ImageModelId[]).map((id) => {
            const item = imageModels[id]
            const active = id === modelId
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                title={modelsStatus?.[id] ?? item.label}
                className={active ? css.segActive : css.segBtn}
                onClick={() => setModel(id)}
              >
                {item.short}
                {modelsStatus?.[id] ? ' !' : ''}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className={css.advToggle}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <SlidersHorizontal aria-hidden="true" />
          高级参数
          <ChevronDown aria-hidden="true" className={open ? css.chevOpen : undefined} />
        </button>
      </div>
      <div className={css.modelMeta} id={hintId}>
        <small>
          <strong>{entry.label}</strong> · {entry.hint}（{entry.speedHint}）
        </small>
        <span className={css.modelSummary}>{modelSummaryText(config)}</span>
        {!entry.commercialOk && <span className={css.licenseTag}>非商业许可</span>}
      </div>
      {modelsStatus?.[modelId] && (
        <div className={css.artNote}>
          <small>{modelsStatus[modelId]}</small>
        </div>
      )}
      {open && (
        <div className={css.advDrawer}>
          <label>
            采样步数
            <input
              type="number"
              min={1}
              max={80}
              step={1}
              value={steps}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value))
                if (Number.isFinite(v) && v >= 1 && v <= 80) update({ steps: v })
              }}
            />
          </label>
          <label>
            CFG 引导强度
            <input
              type="number"
              min={0}
              max={20}
              step={0.5}
              value={cfg}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v >= 0 && v <= 20) update({ cfg: v })
              }}
            />
          </label>
          {entry.defaults.shift !== null && (
            <label>
              Shift
              <input
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={shift ?? entry.defaults.shift}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0 && v <= 10) update({ shift: v })
                }}
              />
            </label>
          )}
          {loraPreset && (
            <div className={css.loraRow}>
              <label className={css.loraToggle}>
                <input
                  type="checkbox"
                  checked={loraOn}
                  onChange={(e) =>
                    update({
                      lora: e.target.checked ? { id: loraPreset.id, weight: loraPreset.defaultWeight } : null,
                    })
                  }
                />
                <span>
                  LoRA：{loraPreset.label}
                  {loraOn ? `（权重 ${loraWeight.toFixed(2)}）` : '（默认关闭）'}
                </span>
              </label>
              {loraOn && (
                <input
                  type="range"
                  aria-label="LoRA 权重"
                  min={0}
                  max={2}
                  step={0.05}
                  value={loraWeight}
                  onChange={(e) => update({ lora: { id: loraPreset.id, weight: Number(e.target.value) } })}
                />
              )}
            </div>
          )}
          <small className={css.advNote}>
            使用 9B KV / Qwen 2.1 时，请在本机工作进程设置 DRAW_THINGS_MODELS_DIR 指向模型目录。
          </small>
        </div>
      )}
      {changed && hasResults && (
        <div className={css.artNote}>
          <small>切换模型或参数后，已有图片不变，未采纳的旧候选需重新生成。</small>
        </div>
      )}
    </div>
  )
}
