export type StoryChunk = {
  index: number
  start: number
  end: number
  text: string
  preview: string
}

// 与 AiStudio range 保持同一套 LF 归一化索引，避免跨平台 CRLF 偏移。
export function normalizeStory(story: string) {
  return story.replace(/\r\n?/g, '\n')
}

function previewOf(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(clean)
  return chars.length <= 24 ? clean : chars.slice(0, 23).join('') + '…'
}

export function chunkStory(rawStory: string, maxChars = 1500): StoryChunk[] {
  const story = normalizeStory(rawStory)
  if (!story.trim()) return []
  const budget = Math.max(100, Math.floor(maxChars))
  const chunks: StoryChunk[] = []
  let start = 0

  while (start < story.length) {
    // 跳过段间前导空白
    while (start < story.length && /\s/.test(story[start])) start++
    if (start >= story.length) break

    let end = Math.min(story.length, start + budget)
    if (end < story.length) {
      // 优先在段落换行处切分，其次在句末标点处切分，保证语义完整。
      const slice = story.slice(start, end)
      const paraIdx = slice.lastIndexOf('\n')
      let cut = paraIdx >= Math.floor(budget * 0.45) ? paraIdx + 1 : -1
      if (cut < 0) {
        const sentenceMatches = [...slice.matchAll(/[。！？!?；;][”’"']?/g)]
        const last = sentenceMatches.at(-1)
        if (last && last.index !== undefined && last.index >= Math.floor(budget * 0.35)) {
          cut = last.index + last[0].length
        }
      }
      if (cut > 0) end = start + cut
    }

    // 去除末尾空白，保证 slice(start, end) 严格等于 text
    let trimEnd = end
    while (trimEnd > start && /\s/.test(story[trimEnd - 1])) trimEnd--
    if (trimEnd > start) {
      const text = story.slice(start, trimEnd)
      chunks.push({
        index: chunks.length,
        start,
        end: trimEnd,
        text,
        preview: previewOf(text),
      })
    }
    start = end
  }

  return chunks
}
