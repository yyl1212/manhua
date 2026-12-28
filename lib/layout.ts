import { ratios, type Ratio } from './ai/types'

import { validMangaOptions, type MangaOptions } from './manga'
export const mangaLayouts = ['manga', 'mangaAction', 'mangaFull', 'mangaSpread'] as const
export const layouts = ['strip', 'grid', 'cinema', 'duo', ...mangaLayouts] as const
export type Layout = (typeof layouts)[number]
export type PanelFrame = { layout: Layout; ratio: Ratio; start: boolean; manga?: MangaOptions }
export const layoutNames: Record<Layout, string> = {
  strip: '竖向条漫',
  grid: '四格页漫',
  cinema: '宽幅叙事',
  duo: '双格对照',
  manga: '日漫五格',
  mangaAction: '日漫四格',
  mangaFull: '日漫整页',
  mangaSpread: '日漫跨页',
}
export const imageSizes: Record<Ratio, [number, number]> = {
  '1:1': [1024, 1024],
  '4:3': [1024, 768],
  '3:4': [768, 1024],
  '3:2': [1152, 768],
  '2:1': [1280, 640],
}

const presets: Record<Layout, Ratio[]> = {
  strip: ['4:3'],
  grid: ['1:1', '1:1', '1:1', '1:1'],
  cinema: ['2:1', '3:4', '3:4', '2:1'],
  duo: ['3:4', '3:4'],
  manga: ['1:1', '1:1', '2:1', '1:1', '1:1'],
  mangaAction: ['2:1', '1:1', '1:1', '2:1'],
  mangaFull: ['3:4'],
  mangaSpread: ['3:2'],
}

export function isManga(layout?: Layout): layout is (typeof mangaLayouts)[number] {
  return mangaLayouts.some((v) => v === layout)
}
export function pageSize(layout: Layout) {
  return presets[layout].length
}

export function isFrame(value: unknown): value is PanelFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const f = value as Partial<PanelFrame>
  return (
    Object.keys(f).every((k) => ['layout', 'ratio', 'start', 'manga'].includes(k)) &&
    (!Object.hasOwn(f, 'manga') || (isManga(f.layout) && validMangaOptions(f.manga))) &&
    layouts.includes(f.layout as Layout) &&
    ratios.includes(f.ratio as Ratio) &&
    typeof f.start === 'boolean'
  )
}

export function makeFrames(layout: Layout, count: number): PanelFrame[] {
  const preset = presets[layout]
  return Array.from({ length: count }, (_, i) => ({
    layout,
    ratio: preset[i % preset.length],
    start: i % preset.length === 0,
  }))
}

// 页首标记将两次独立采纳的同版式提案分隔开。删格、插入和调序后按实际序列重新分行。
export function comicPages<T extends { frame?: PanelFrame }>(panels: T[]): T[][][] {
  const pages: T[][][] = []
  let index = 0
  while (index < panels.length) {
    const { layout = 'strip' } = panels[index].frame ?? {}
    let end = index + 1
    while (end < panels.length && end - index < presets[layout].length) {
      const frame = panels[end].frame
      if (frame?.layout !== layout || frame.start) break
      end++
    }
    const page = panels.slice(index, end)
    const rows: T[][] = []
    for (let i = 0; i < page.length; ) {
      const width =
        ((layout === 'cinema' || layout === 'mangaAction') && i !== 1) || (layout === 'manga' && i === 2)
          ? 1
          : 2
      rows.push(page.slice(i, i + width))
      i += width
    }
    pages.push(rows)
    index = end
  }
  return pages
}

// 页内坐标与转页提示按故事顺序给分镜模型和提案审核共用。
export function pagePositions(panels: { frame?: PanelFrame }[]) {
  return comicPages(panels).flatMap((page, p, all) =>
    page.flatMap((row, r) =>
      row.map((_, c) => ({
        page: p + 1,
        row: r + 1,
        position: row.length === 1 ? '通栏' : c === 0 ? '右' : '左',
        turn: p < all.length - 1 && r === page.length - 1 && c === row.length - 1,
      })),
    ),
  )
}

// 被跳过或调序的提案按采纳后的顺序分页，旧画格仍保留自己的页首。
export function paginatePlan<T extends { frame?: PanelFrame }>(
  panels: T[],
  original: (i: number) => PanelFrame | undefined,
): T[] {
  let offset = 0
  return panels.map((p, i) => {
    if (!p.frame) {
      offset = 0
      return p
    }
    const prior = original(i)
    const frame = { ...p.frame }
    if (prior?.manga && isManga(frame.layout)) frame.manga = { ...prior.manga, ...frame.manga }
    if (prior?.layout === frame.layout) {
      offset = 0
      frame.start = prior.start
    } else {
      // 日漫允许半页结束，保留作者指定的翻页。老模板仍按采纳后的格数排满。
      if (panels[i - 1]?.frame?.layout !== frame.layout || (isManga(frame.layout) && frame.start)) offset = 0
      frame.start = offset++ % pageSize(frame.layout) === 0
    }
    return { ...p, frame }
  })
}

// 日漫允许不满页就切换模板，页型变更和超出容量都必须标明新页。
export function validPlan(frames: PanelFrame[]) {
  if (!frames.length || !frames.every(isFrame)) return false
  let position = 0
  let layout = frames[0].layout
  for (const frame of frames) {
    if (frame.layout !== layout) {
      if (!isManga(layout) || !isManga(frame.layout) || !frame.start) return false
      layout = frame.layout
    }
    if (frame.start && isManga(layout)) position = 0
    if (frame.start !== (position === 0)) return false
    position = (position + 1) % pageSize(layout)
  }
  return true
}

// 分镜调节格数时只补齐末一页，保留已安排好的前页与自定义尺寸。
export function resizePlan(frames: PanelFrame[], count: number): PanelFrame[] {
  if (count <= frames.length) return frames.slice(0, count)
  const layout = frames.at(-1)!.layout
  const offset = frames.findLastIndex((f) => f.start)
  const extra = makeFrames(layout, count - offset).slice(frames.length - offset)
  const options = frames.at(-1)?.manga
  return frames.concat(extra.map((f) => (options ? { ...f, manga: { ...options } } : f)))
}
