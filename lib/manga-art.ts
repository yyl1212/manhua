import { mangaOptions, type MangaOptions } from './manga'
import type { Panel } from './types'

type Options = Required<MangaOptions>
type Rect = { x: number; y: number; width: number; height: number }
type Balloon = Rect & { lines: string[][]; font: number; below: boolean }
export type MangaCell = Rect & {
  panel: Panel
  row: number
  col: number
  points: string
  art: Rect
  bubble?: Balloon
}
const margin = 32
const gap = 16
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high))
const options = (p: Panel) => mangaOptions(p.frame?.manga)
const clean = (v: string) =>
  v.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, '')
const xml = (v: string) =>
  clean(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const glyphs = (s: string) => Array.from(segmenter.segment(s), (g) => g.segment)

const verticalForm: Record<string, string> = {
  '。': '︒',
  '，': '︐',
  '、': '︑',
  '：': '︓',
  '；': '︔',
  '…': '⋮',
  '—': '︱',
  '（': '︵',
  '）': '︶',
  '「': '﹁',
  '」': '﹂',
  '『': '﹃',
  '』': '﹄',
  '《': '︽',
  '》': '︾',
  '“': '﹁',
  '”': '﹂',
  '！': '!',
  '？': '?',
}

function wrap(paragraphs: string[][], max: number) {
  const lines: string[][] = []
  for (const chars of paragraphs) {
    let offset = 0
    while (offset < chars.length) {
      let end = Math.min(offset + max, chars.length)
      if (end < chars.length && end > offset + 1) {
        const initial = end
        while (end > offset + 1 && /^[。！？、，；：」』）》…]/u.test(chars[end])) end--
        if (end === offset + 1 && initial - end > 1) end = initial
        if (end === initial && chars.length - end === 1 && max >= 4) end--
      }
      lines.push(chars.slice(offset, end))
      offset = end
    }
  }
  return lines
}

// 每个字以中心点排版，避免浏览器和服务端对竖排、段落换行的处理不同。
function balloon(panel: Panel, frame: Rect, safe: Rect): Balloon | undefined {
  const text = clean(panel.dialogue).trim().replace(/\r\n?/g, '\n').replace(/\t/g, '　')
  if (!/[^\s\p{Cf}\p{Cc}]/u.test(text)) return
  const o = options(panel)
  const blocks = text.split(/\n+/g).filter(Boolean)
  const parts = (blocks.length <= 10 ? blocks : [blocks.join('　')]).map(glyphs)
  const start = Math.round((37 * o.scale) / 100)
  for (let size = start; size >= 21; size--) {
    const font = Math.max(22, size)
    const below = size === 21
    const box = below ? { ...frame, y: frame.y + frame.height + gap } : safe
    const padding = Math.ceil(font * (o.bubble === 'burst' ? 1.55 : 1.1))
    const advance = font * 1.12
    const lineHeight = font * 1.24
    const maxWidth = box.width - 20
    const tail =
      o.tail !== 'none' && (o.bubble === 'thought' || o.bubble === 'speech') ? Math.ceil(font * 1.16) : 0
    const maxHeight = below ? Infinity : box.height - 24 - tail
    let capacity = Math.floor(((o.vertical ? maxHeight : maxWidth) - padding) / advance)
    if (capacity < 1) continue
    // 长对白在画格下方留白区独立排版，窄格按列数反推每列最少字数。
    if (below && o.vertical) {
      const columns = Math.max(1, Math.floor((maxWidth - padding) / lineHeight))
      capacity = Math.max(10, Math.ceil(text.length / columns))
      if (parts.length > columns) parts.splice(0, parts.length, glyphs(blocks.join('　')))
      while (wrap(parts, capacity).length > columns) capacity++
    }
    const lines = wrap(parts, capacity)
    const length = Math.max(...lines.map((l) => l.length)) * advance
    const span = lines.length * lineHeight
    const width = Math.ceil(Math.max(2.45 * font, (o.vertical ? span : length) + padding))
    const height = Math.ceil(Math.max(2.45 * font, (o.vertical ? length : span) + padding))
    if (width > maxWidth || height > maxHeight) continue
    if (!below && width * height > 0.52 * frame.width * frame.height) continue
    const x = clamp(
      Math.round(frame.x + (o.x / 100) * frame.width - width / 2),
      box.x + 10,
      box.x + box.width - width - 10,
    )
    const y = below
      ? box.y
      : clamp(
          Math.round(frame.y + (o.y / 100) * frame.height - height / 2),
          box.y + 10 + (o.y >= 50 ? tail : 0),
          box.y + box.height - height - 10 - (o.y >= 50 ? 0 : tail),
        )
    return { x, y, width, height, lines, font, below }
  }
  throw Error('无法在画格内排版对白')
}

function rowPlan(row: Panel[], available: number) {
  const { split, slant, rowWeight } = options(row[0])
  const right = Math.round(((available - gap) * split) / 100)
  const widths = row.length === 2 ? [right, available - gap - right] : [available]
  const expected =
    row.reduce((sum, p, col) => {
      const [w, h] = (p.frame?.ratio ?? '1:1').split(':').map(Number)
      return sum + (widths[col] * h) / w
    }, 0) / row.length
  return {
    widths,
    weight: (Math.max(260, expected) * rowWeight) / 100,
    skew: row.length === 2 ? Math.round(((available - gap) * slant) / 200) : 0,
  }
}

/** 行内按故事顺序从右向左计算位置，保留图片和对白自身的方向。 */
export function mangaGeometry(rows: Panel[][]) {
  const layout = rows[0][0].frame?.layout
  const width = layout === 'mangaSpread' ? 2160 : 1080
  const available = width - margin * 2
  const plans = rows.map((r) => rowPlan(r, available))
  const total = plans.reduce((n, r) => n + r.weight, 0)
  const normal = 1528 - 2 * margin - (rows.length - 1) * gap
  // 最后一页不足整页格数时，避免把一排方格硬撑成整张竖页。
  const target =
    (layout === 'manga' || layout === 'mangaAction') && rows.length < 3
      ? Math.min(normal, Math.max(rows.length * 220, Math.round(total)))
      : normal
  const minHeight = 220
  const adjusted = plans.map((r) => Math.max(0, (r.weight * target) / total - minHeight))
  const sum = adjusted.reduce((n, v) => n + v, 0)
  const cells: MangaCell[] = []
  let y = margin
  let remaining = target
  rows.forEach((row, i) => {
    const { widths, skew } = plans[i]
    const height =
      i === rows.length - 1
        ? remaining
        : Math.round(minHeight + ((target - minHeight * rows.length) * adjusted[i]) / (sum || 1))
    remaining -= height
    let rowHeight = height
    row.forEach((panel, col) => {
      const w = widths[col],
        x = col === 0 ? width - margin - w : margin
      const frame = { x, y, width: w, height }
      const left = col === 0 ? skew : 0
      const right = col === 1 ? skew : 0
      const inset = Math.abs(left) + Math.abs(right)
      const safe = { ...frame, x: x + Math.abs(left), width: w - inset }
      const bubble = balloon(panel, frame, safe)
      const bottom = bubble?.below ? bubble.y + bubble.height - y : height
      rowHeight = Math.max(rowHeight, bottom)
      // 破框时让画面延伸到分格边界之外，前景的外框压住相邻格。
      const bleed = options(panel).bleed
      const overlap = bleed ? (row.length === 2 ? 42 : 24) : 0
      const x1 = x - (col === 0 ? overlap : 0),
        x2 = x + w + (col === 1 || row.length === 1 ? overlap : 0)
      const y1 = y - (bleed ? Math.min(24, y - 6) : 0),
        y2 = y + height + (bleed ? 10 : 0)
      const points = [
        [x1 + left, y1],
        [x2 + right, y1],
        [x2 - right, y2],
        [x1 - left, y2],
      ]
        .map((p) => p.join(','))
        .join(' ')
      const art = { x: x1 - Math.abs(left), y: y1, width: x2 - x1 + inset, height: y2 - y1 }
      cells.push({ ...frame, height: bottom, art, panel, row: i, col, points, bubble })
    })
    y += rowHeight + gap
  })
  return { width, height: y - gap + margin, cells }
}

function outline(b: Balloon, o: Options) {
  const { x, y, width: w, height: h, font } = b
  if (o.bubble === 'burst') {
    const points = Array.from({ length: 40 }, (_, i) => {
      const angle = (Math.PI * i) / 20
      const inset = i % 2 ? font * 0.43 : 0
      const u = Math.cos(angle),
        v = Math.sin(angle)
      return [
        x + w / 2 + Math.round((w / 2 - inset) * Math.sign(u) * Math.pow(Math.abs(u), 0.46)),
        y + h / 2 + Math.round((h / 2 - inset) * Math.sign(v) * Math.pow(Math.abs(v), 0.46)),
      ].join(',')
    })
    return `<polygon points="${points.join(' ')}"/>`
  }
  const radius = o.bubble === 'box' ? 6 : Math.min(w / 2, h / 2, 1.4 * font)
  const border = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}"/>`
  if (o.bubble === 'box' || o.tail === 'none' || b.below) return border
  const dir = o.tail === 'left' ? -1 : 1
  const anchor = x + w / 2 + dir * Math.max(0, w / 2 - radius - font * 0.42)
  // 靠近下边界时改从上方引出。
  const rise = o.y >= 50
  const base = rise ? y : y + h
  const dy = rise ? -1 : 1
  const d = font * 0.4
  const tip = anchor + dir * d * 2.2
  if (o.bubble === 'thought') {
    return (
      border +
      `<circle cx="${anchor}" cy="${base + dy * d * 0.9}" r="${d * 0.8}"/><circle cx="${tip}" cy="${base + dy * d * 2}" r="${d * 0.4}"/>`
    )
  }
  return (
    border +
    `<path d="M${anchor - d} ${base - dy * 2} L${tip} ${base + dy * d * 2.2} L${anchor + d} ${base - dy * 2}"/>`
  )
}

function balloonSvg(b: Balloon, o: Options, index: number) {
  const { x, y, width, height, lines, font } = b
  const cx = x + width / 2,
    cy = y + height / 2
  const text = lines
    .map((line, j) =>
      line
        .map((glyph, i) => {
          const advance = (i - (line.length - 1) / 2) * font * 1.12
          const offset = (j - (lines.length - 1) / 2) * font * 1.24
          const px = cx + (o.vertical ? -offset : advance)
          const py = cy + (o.vertical ? advance : offset)
          const letter = o.vertical ? (verticalForm[glyph] ?? glyph) : glyph
          return `<text x="${Math.round(px)}" y="${Math.round(py + font * 0.36)}">${xml(letter)}</text>`
        })
        .join(''),
    )
    .join('')
  return `<g data-bubble-index="${index}">
    <g fill="white" stroke="#121212" stroke-width="4" stroke-linejoin="round">${outline(b, o)}</g>
    <g fill="#151515" text-anchor="middle" font-weight="bold" font-size="${font}">${text}</g>
  </g>`
}

function effects({ art, panel }: MangaCell, prefix: string) {
  const { x, y, width: w, height: h } = art
  const { effect } = options(panel)
  if (effect === 'none') return ''
  if (effect === 'tone')
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${prefix}-dots)"/>`
  // 确定性线条，预览和最终成品使用同一套坐标。
  let path = ''
  for (let i = 0; i < 96; i++) {
    const v = ((i * 37) % 97) / 97
    if (effect === 'speed') {
      const py = Math.round(y + ((i + 0.5) * h) / 96)
      const left = i % 2 === 0
      const px = left ? x : x + w
      const dx = Math.round(w * (0.05 + v * 0.34)) * (left ? 1 : -1)
      path += `M${px} ${py}l${dx} ${Math.round(dx * -0.09)}L${px} ${py + 2 + (i % 3)}Z`
    } else {
      const a = (i * Math.PI) / 48
      const u = Math.cos(a) * w,
        vh = Math.sin(a) * h
      const cx = x + w / 2,
        cy = y + h / 2
      const dist = 0.31 + v * 0.19
      const px = Math.round(cx + u * 0.8),
        py = Math.round(cy + vh * 0.8)
      path += `M${px} ${py}L${Math.round(cx + dist * u)} ${Math.round(cy + dist * vh)}L${px + Math.round(7 * Math.sin(a))} ${py - Math.round(7 * Math.cos(a))}Z`
    }
  }
  return `<path d="${path}" fill="#111" opacity="0.72"/>`
}

function sound(cell: MangaCell, o: Options) {
  const chars = glyphs(o.sfx.trim())
  if (!chars.length) return ''
  const font = Math.min(
    88,
    Math.round((cell.width / (chars.length + 1)) * 0.82),
    Math.round(cell.art.height * 0.28),
  )
  const dx = ((font * chars.length) / 2 + 28) * (o.x > 50 ? 1 : -1)
  const x = cell.x + dx + (o.x > 50 ? 0 : cell.width)
  const y = cell.y + (o.y < 50 ? cell.art.height - font * 0.62 : font * 1.18)
  const label = `<text x="0" y="0">${xml(chars.join(''))}</text>`
  return `<g text-anchor="middle" transform="translate(${x} ${y}) rotate(-12) skewX(-15)" font-size="${font}" font-weight="900" fill="black">
    <g stroke="white" stroke-width="${Math.max(7, font / 7)}" stroke-linejoin="round">${label}</g>
    <g stroke="black" stroke-width="${Math.max(1, font / 32)}">${label}</g></g>`
}

function picture(cell: MangaCell, src: string | null) {
  const { x, y, width, height } = cell.art
  const local = src && /^\/api\/images\/(?:star-[1-6]|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(src)
  const embedded = src && src.startsWith('data:image/jpeg;base64,') && /^[A-Za-z0-9+/=]+$/.test(src.slice(23))
  if (!src || (!local && !embedded)) {
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#f1f0ec"/>
      <text x="${x + width / 2}" y="${y + height / 2 + 14}" text-anchor="middle" font-size="42" fill="#757876">尚未配图</text>`
  }
  const [w, h] = (cell.panel.frame?.ratio ?? '1:1').split(':').map(Number)
  const ratio = (width * h) / (height * w)
  // 画格与原定画幅接近时铺满。若上传素材与原定画幅不同，保留主体，避免过度裁切。
  const fill = ratio >= 0.8 && ratio <= 1.25
  const viewportW = fill ? Math.max(width, (height * w) / h) : width
  const viewportH = fill ? Math.max(height, (width * h) / w) : height
  const gray = local && !options(cell.panel).color ? ' style="filter:grayscale(1)"' : ''
  return `<image xlink:href="${src}" x="${x + (width - viewportW) / 2}" y="${y + (height - viewportH) / 2}" width="${viewportW}" height="${viewportH}" preserveAspectRatio="xMidYMid meet"${gray}/>`
}

/** 编辑器只允许本站图片；服务器嵌入重编码后的本地 JPEG，不让 SVG 引擎加载外部资源。 */
export function mangaSvg(
  rows: Panel[][],
  imageURL: (panel: Panel) => string | null = (p) => p.image,
  prefix = 'page',
) {
  const { width, height, cells } = mangaGeometry(rows)
  const id = 'm-' + prefix.replace(/[^a-zA-Z0-9_-]/g, '')
  const art = cells
    .map((cell, i) => {
      const o = options(cell.panel)
      const clip = id + '-clip-' + i
      const polygon = `<polygon points="${cell.points}"`
      const svg = `<g data-panel-index="${i}">
        <clipPath id="${clip}">${polygon}/></clipPath>
        <g clip-path="url(#${clip})">
          ${polygon} fill="white"/>
          ${picture(cell, imageURL(cell.panel))}
          ${effects(cell, id)}
          ${sound(cell, o)}
        </g>
        ${polygon} fill="none" stroke="#101010" stroke-width="5" stroke-linejoin="round"/>
      </g>`
      return { svg, layer: Number(o.bleed) }
    })
    .sort((a, b) => a.layer - b.layer)
    .map((p) => p.svg)
    .join('')
  const bubbles = cells
    .map((cell, i) => (cell.bubble ? balloonSvg(cell.bubble, options(cell.panel), i) : ''))
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Hiragino Sans GB, PingFang SC, sans-serif">
  <defs><pattern id="${id}-dots" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(22)"><circle cx="4.5" cy="4.5" r="1.55" fill="#111" opacity=".55"/></pattern></defs>
  <rect width="${width}" height="${height}" fill="white"/>${art}${bubbles}</svg>`
}
