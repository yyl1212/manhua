// 客户端与本机工作进程共享的模型注册表。只存放纯元数据和参数校验，不访问文件系统。
export type LoraPreset = {
  id: string
  label: string
  file: string
  defaultWeight: number
  mode: 'all'
}

export type ImageModelDefaults = {
  steps: number
  cfg: number
  shift: number | null
  sampler: number | null
  resolutionDependentShift: boolean
}

export type ImageModelEntry = {
  id: ImageModelId
  label: string
  short: string
  file: string
  hint: string
  speedHint: string
  commercialOk: boolean
  timeoutMs: number
  defaults: ImageModelDefaults
  loras: readonly LoraPreset[]
}

export type ImageModelId = 'flux4b' | 'flux9b_kv' | 'qwen21'

export type LoraConfig = { id: string; weight: number }

export type ImageModelConfig = {
  model: ImageModelId
  steps?: number
  cfg?: number
  shift?: number | null
  sampler?: number | null
  resolutionDependentShift?: boolean
  lora?: LoraConfig | null
}

export type ResolvedModelConfig = {
  entry: ImageModelEntry
  steps: number
  cfg: number
  shift: number | null
  sampler: number | null
  resolutionDependentShift: boolean
  lora: (LoraPreset & { weight: number }) | null
}

export const defaultImageModel: ImageModelId = 'flux4b'

export const imageModels: Record<ImageModelId, ImageModelEntry> = {
  flux4b: {
    id: 'flux4b',
    label: 'FLUX.2 Klein 4B',
    short: '4B 快稿',
    file: 'flux_2_klein_4b_q6p.ckpt',
    hint: '日常快稿与批量预览，角色与服装稳定。',
    speedHint: '9–24s / 张',
    commercialOk: true,
    timeoutMs: 360_000,
    defaults: { steps: 4, cfg: 1, shift: null, sampler: null, resolutionDependentShift: false },
    loras: [],
  },
  flux9b_kv: {
    id: 'flux9b_kv',
    label: 'FLUX.2 Klein 9B KV',
    short: '9B KV',
    file: 'flux_2_klein_9b_kv_i8x.ckpt',
    hint: '正式连载优先，复杂手势与表情表现更准。',
    speedHint: '11–28s / 张',
    commercialOk: true,
    timeoutMs: 360_000,
    defaults: { steps: 4, cfg: 1, shift: null, sampler: null, resolutionDependentShift: false },
    loras: [],
  },
  qwen21: {
    id: 'qwen21',
    label: 'Qwen Image 2.1 Q8P',
    short: 'Qwen 2.1',
    file: 'qwen_image_2.1_q8p.ckpt',
    hint: '写实画面与封面精修，默认关闭 LoRA。',
    speedHint: '68–98s / 张',
    commercialOk: false,
    timeoutMs: 420_000,
    defaults: { steps: 40, cfg: 1, shift: 1, sampler: 16, resolutionDependentShift: true },
    loras: [
      {
        id: 'chatrlabs-omni',
        label: 'chatrlabs-omni-lora-v0.1',
        file: 'chatrlabs_omni_lora_v0.1_bf16_lora_f16.ckpt',
        defaultWeight: 1,
        mode: 'all',
      },
    ],
  },
}

export function isImageModel(value: unknown): value is ImageModelId {
  return typeof value === 'string' && Object.hasOwn(imageModels, value)
}

const allowedKeys = new Set([
  'model',
  'steps',
  'cfg',
  'shift',
  'sampler',
  'resolutionDependentShift',
  'lora',
])

function finiteIn(value: unknown, min: number, max: number, integer = false): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!integer || Number.isInteger(value))
  )
}

export function resolveModelConfig(
  config: ImageModelConfig | undefined,
  fail: (msg: string) => never,
): ResolvedModelConfig {
  const id = config?.model ?? defaultImageModel
  if (!isImageModel(id)) fail('请选择支持的生图模型')
  const entry = imageModels[id]
  const d = entry.defaults
  const steps = config?.steps ?? d.steps
  const cfg = config?.cfg ?? d.cfg
  const shift = config?.shift === undefined ? d.shift : config.shift
  const sampler = config?.sampler === undefined ? d.sampler : config.sampler
  const resolutionDependentShift =
    config?.resolutionDependentShift === undefined
      ? d.resolutionDependentShift
      : config.resolutionDependentShift
  if (!finiteIn(steps, 1, 80, true)) fail('采样步数需为 1 到 80 的整数')
  if (!finiteIn(cfg, 0, 20)) fail('引导强度 CFG 需在 0 到 20 之间')
  if (shift !== null && !finiteIn(shift, 0, 10)) fail('Shift 需在 0 到 10 之间')
  if (sampler !== null && !finiteIn(sampler, 0, 30, true)) fail('采样器编号无效')
  if (typeof resolutionDependentShift !== 'boolean') fail('分辨率自适应开关无效')
  let lora: ResolvedModelConfig['lora'] = null
  if (config?.lora !== undefined && config.lora !== null) {
    if (typeof config.lora !== 'object' || Array.isArray(config.lora)) fail('LoRA 参数无效')
    const lKeys = Object.keys(config.lora)
    if (!lKeys.every((k) => k === 'id' || k === 'weight')) fail('仅支持 LoRA 编号与权重')
    const preset = entry.loras.find((item) => item.id === config.lora!.id)
    if (!preset) fail('当前模型不支持该 LoRA')
    if (!finiteIn(config.lora.weight, 0, 2)) fail('LoRA 权重需在 0 到 2 之间')
    lora = { ...preset, weight: config.lora.weight }
  }
  return { entry, steps, cfg, shift, sampler, resolutionDependentShift, lora }
}

// 默认 4B 且全部参数与默认值一致时返回 undefined，保持旧版快照、任务合并与候选摘要完全兼容。
export function canonicalModelConfig(resolved: ResolvedModelConfig): ImageModelConfig | undefined {
  const { entry, steps, cfg, shift, sampler, resolutionDependentShift, lora } = resolved
  const d = entry.defaults
  const out: ImageModelConfig = { model: entry.id }
  if (steps !== d.steps) out.steps = steps
  if (cfg !== d.cfg) out.cfg = cfg
  if (shift !== d.shift) out.shift = shift
  if (sampler !== d.sampler) out.sampler = sampler
  if (resolutionDependentShift !== d.resolutionDependentShift)
    out.resolutionDependentShift = resolutionDependentShift
  if (lora) out.lora = { id: lora.id, weight: lora.weight }
  return entry.id === defaultImageModel && Object.keys(out).length === 1 ? undefined : out
}

export function resolveModelConfigSafe(config?: ImageModelConfig): ResolvedModelConfig {
  return resolveModelConfig(config, (msg) => {
    throw new Error(msg)
  })
}

export function modelDigestKey(config?: ImageModelConfig): ImageModelConfig | undefined {
  return canonicalModelConfig(resolveModelConfigSafe(config))
}

export function parseImageModelConfig(
  raw: unknown,
  fail: (msg: string) => never,
): ImageModelConfig | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('模型配置格式无效')
  const obj = raw as Record<string, unknown>
  if (!Object.keys(obj).every((k) => allowedKeys.has(k))) fail('仅支持已登记的生图模型参数')
  return canonicalModelConfig(resolveModelConfig(obj as ImageModelConfig, fail))
}
