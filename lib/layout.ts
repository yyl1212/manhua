import { ratios, type Ratio } from './ai/types'

export const layouts = ['strip', 'grid', 'cinema', 'duo'] as const
export type Layout = (typeof layouts)[number]
export type PanelFrame = { layout: Layout; ratio: Ratio; start: boolean }
export const layoutNames: Record<Layout, string> = {
  strip: '竖向条漫',
  grid: '四格页漫',
  cinema: '宽幅叙事',
  duo: '双格对照',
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
}

export function isFrame(value: unknown): value is PanelFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const f = value as Partial<PanelFrame>
  return (
    Object.keys(f).length === 3 &&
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
      const width = layout === 'cinema' && i !== 1 ? 1 : 2
      rows.push(page.slice(i, i + width))
      i += width
    }
    pages.push(rows)
    index = end
  }
  return pages
}

// 被跳过或调序的提案按采纳后的顺序分页，旧画格仍保留自己的页首。
export function paginatePlan<T extends { frame?: PanelFrame }>(
  panels: T[],
  original: (i: number) => PanelFrame | undefined,
): T[] {
  let offset = 0
  return panels.map((p, i) => {
    const prior = original(i)
    if (!p.frame || prior?.layout === p.frame.layout) {
      offset = 0
      return prior && p.frame ? { ...p, frame: { ...p.frame, start: prior.start } } : p
    }
    const start = offset++ % presets[p.frame.layout].length === 0
    return { ...p, frame: { ...p.frame, start } }
  })
}
