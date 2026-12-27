import type { Chapter } from './types'

export function toSummary(chapter: Chapter) {
  const { panels, story, ...metadata } = chapter
  return { ...metadata, cover: panels.find((p) => p.image)?.image ?? null, count: panels.length }
}
export type Summary = ReturnType<typeof toSummary>
