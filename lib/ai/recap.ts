import type { Chapter } from '../types'
import type { AiSettings } from './types'

export type RecapEntry = {
  chapter: Pick<Chapter, 'id' | 'number' | 'title' | 'panels' | 'story'>
  settings: Pick<AiSettings, 'characters' | 'scenes' | 'specs'>
}

function clip(value: string, max: number) {
  const chars = Array.from(value.replace(/\s+/g, ' ').trim())
  return chars.length <= max ? chars.join('') : chars.slice(0, Math.max(0, max - 1)).join('') + '…'
}

export function buildEpisodeRecap({ chapter, settings }: RecapEntry, maxChars = 600): string {
  const header = `第 ${chapter.number} 话《${clip(chapter.title, 32)}》`
  const castNames = settings.characters.map((c) => c.name.trim()).filter(Boolean)
  const sceneNames = settings.scenes.map((s) => s.name.trim()).filter(Boolean)

  // 提取去重后的关键连续性 / 道具状态
  const states: string[] = []
  for (const spec of settings.specs) {
    const line = spec.continuity.replace(/\s+/g, ' ').trim()
    if (line && !states.includes(line)) states.push(line)
  }

  const actions = chapter.panels.map((p) => p.description.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const closing = actions.at(-1)
  const lastDialogue = chapter.panels
    .map((p) => p.dialogue.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .at(-1)

  const lines = [header]
  if (castNames.length) lines.push(`角色：${castNames.join('、')}`)
  if (sceneNames.length) lines.push(`场景：${sceneNames.join('、')}`)
  if (states.length) lines.push(`状态与道具：${clip(states.slice(-3).join('；'), 220)}`)
  if (closing) lines.push(`结尾画面：${clip(closing, 140)}`)
  else if (chapter.story.trim()) lines.push(`梗概：${clip(chapter.story, 180)}`)
  if (lastDialogue) lines.push(`尾句：「${clip(lastDialogue, 80)}」`)

  return clip(lines.join('\n'), maxChars)
}

export function buildSeriesRecap(entries: RecapEntry[], maxChars = 2000): string {
  const ordered = [...entries].sort((a, b) => a.chapter.number - b.chapter.number)
  if (!ordered.length) return ''
  // 优先保留最近章节的完整状态，按从新到旧累计预算后再恢复阅读顺序。
  const picked: string[] = []
  let used = 0
  for (let i = ordered.length - 1; i >= 0; i--) {
    const block = buildEpisodeRecap(ordered[i], Math.min(600, maxChars))
    const cost = Array.from(block).length + (picked.length ? 2 : 0)
    if (picked.length && used + cost > maxChars) break
    picked.unshift(block)
    used += cost
  }
  const joined = picked.join('\n\n')
  const chars = Array.from(joined)
  return chars.length <= maxChars ? joined : chars.slice(0, maxChars).join('')
}
