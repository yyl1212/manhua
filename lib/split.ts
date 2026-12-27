import type { Panel } from './types'

type Scene = Pick<Panel, 'description' | 'dialogue'>
const closingQuote: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"' }

function toScene(text: string): Scene {
  const index = text.search(/[“「『"]/u)
  const end = closingQuote[text[index]]
  // 只提取完整的句末引语，过长、未配对或含多个引语的句子保留原文。
  if (end && text.indexOf(end, index + 1) === text.length - 1) {
    const dialogue = text.slice(index + 1, -1).trim()
    if (dialogue && dialogue.length <= 256) {
      return {
        description: text
          .slice(0, index)
          .trim()
          .replace(/[：:]$/u, ''),
        dialogue,
      }
    }
  }
  return { description: text, dialogue: '' }
}

/** 按用户输入的换行和句末分镜。输入上限与章节接口一致，最多 10000 个 UTF-16 单元。 */
export function splitStory(story: string): Scene[] {
  if (story.length > 10_000) throw new RangeError('故事不能超过 10000 字')
  const pieces: string[] = []
  const append = (text: string) => {
    const value = text.trim()
    if (value) pieces.push(value)
  }
  for (const line of story.split(/\r?\n/)) {
    let text = ''
    let quote = ''
    let sentenceEnd = false
    for (const ch of line) {
      const stop = /[。？！!?]/u.test(ch)
      if ((sentenceEnd && !stop) || text.length + ch.length > 1000) {
        append(text)
        text = ''
      }
      text += ch
      const closed = ch === quote
      if (closed) quote = ''
      else if (!quote) quote = closingQuote[ch] ?? ''
      sentenceEnd = !quote && (stop || (closed && /[。？！!?]/u.test(text.at(-2) ?? '')))
    }
    append(text)
  }
  // 短句过多时合并相邻句而不截断末尾。10,000 字的输入即使插入换行也可在 48 格内放下。
  for (let limit = 48; pieces.length > 48; limit = Math.min(limit * 2, 1000)) {
    let write = 0
    for (const text of pieces) {
      if (write > 0 && pieces[write - 1].length + 1 + text.length <= limit) {
        pieces[write - 1] += '\n' + text
      } else {
        pieces[write++] = text
      }
    }
    pieces.length = write
  }
  return pieces.map(toScene)
}

export function applyStoryboard(panels: Panel[], scenes: Scene[]): Panel[] {
  const updated = scenes.map((scene, i) => ({
    ...scene,
    ...(panels[i]?.frame ? { frame: panels[i].frame } : {}),
    id: panels[i]?.id ?? crypto.randomUUID(),
    image: panels[i]?.image ?? null,
  }))
  return [...updated, ...panels.slice(scenes.length).filter((panel) => panel.image)]
}
