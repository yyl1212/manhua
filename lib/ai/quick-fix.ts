import { imageModels, resolveModelConfigSafe, type ImageModelConfig } from './models'
import type { CastIssue } from './types'

export type QuickFixItem = {
  issue: CastIssue
  label: string
  instruction: string
}

export const quickFixes: readonly QuickFixItem[] = [
  { issue: 'action', label: '分开双手', instruction: '分开双手，明确左右手各自动作，不要两只手叠在一起。' },
  { issue: 'expression', label: '仅修表情', instruction: '严格按本帧分镜修正嘴型、眼神和表情时点，保持其余构图不变。' },
  { issue: 'props', label: '锁住道具数量', instruction: '严格保持关键道具的数量、外观和位置与上一格一致，不要多画或漏画。' },
  { issue: 'appearance', label: '修正外形一致', instruction: '严格对照角色定稿恢复发型、脸型、配色、配饰与服装细节。' },
  { issue: 'deformed', label: '检查手脚比例', instruction: '修正人物手部、手指、肢体数量与身体比例，保持自然解剖结构。' },
  { issue: 'duplicate', label: '避免重复角色', instruction: '每位出场角色只出现一次，不要画分身、路人或多余人物。' },
  { issue: 'missing', label: '补齐缺少角色', instruction: '确保分镜指定的每位出场角色都清晰入镜且表情可见。' },
  { issue: 'mixed', label: '区分角色特征', instruction: '保持两位角色的脸型、发型、服装和配色严格分离，不要互相混淆。' },
]

export function applyQuickFix(current: string, item: QuickFixItem) {
  const trimmed = current.trim()
  if (trimmed.includes(item.instruction)) return current
  const next = trimmed ? `${trimmed} ${item.instruction}` : item.instruction
  return next.length <= 500 ? next : current
}

export function modelSummaryText(config?: ImageModelConfig) {
  const resolved = resolveModelConfigSafe(config)
  const parts = [`${resolved.steps} 步`, `CFG ${resolved.cfg}`]
  if (resolved.shift !== null) parts.push(`Shift ${resolved.shift}`)
  if (resolved.entry.loras.length) {
    parts.push(resolved.lora ? `LoRA ${resolved.lora.weight.toFixed(2)}` : 'LoRA 关')
  }
  return parts.join(' · ')
}

export function modelLabel(id?: string) {
  if (id && Object.hasOwn(imageModels, id)) return imageModels[id as keyof typeof imageModels].short
  return '4B 快稿'
}
