import sharp from 'sharp'
import { readImage } from '../images'
import { comicPages, isManga } from '../layout'
import type { MangaOptions } from '../manga'
import { mangaGeometry, type MangaCell } from '../manga-art'
import type { Panel } from '../types'

type Bubble = NonNullable<MangaCell['bubble']>

async function bubbleScorer(cell: MangaCell, image: string) {
  // 与 manga-art.picture 的 SVG 视口一致。近似画幅居中裁切，其余等比留白。
  const { art } = cell
  const [w, h] = cell.panel.frame!.ratio.split(':').map(Number)
  const ratio = (art.width * h) / (art.height * w)
  const fill = ratio >= 0.8 && ratio <= 1.25
  const width = fill ? Math.max(art.width, (art.height * w) / h) : art.width
  const height = fill ? Math.max(art.height, (art.width * h) / w) : art.height
  const left = art.x + (art.width - width) / 2
  const top = art.y + (art.height - height) / 2
  const scale = 96 / Math.max(width, height)
  const { data, info } = await sharp(await readImage(image))
    .resize(Math.round(width * scale), Math.round(height * scale), { fit: 'contain', background: '#fff' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })

  // 平滑的彩色背景也可放字。与全图均色差异较大的色块、轮廓及纹理应优先保留。
  const pixels = info.width * info.height
  const mean = [0, 0, 0]
  for (let i = 0; i < data.length; i++) mean[i % 3] += data[i] / pixels
  const cost = new Float32Array(pixels)
  for (let p = 0; p < pixels; p++) {
    for (let c = 0; c < 3; c++) {
      const i = 3 * p + c
      const dx = p % info.width ? Math.abs(data[i] - data[i - 3]) : 0
      const dy = p >= info.width ? Math.abs(data[i] - data[i - info.width * 3]) : 0
      // 交错的短线比窗框一类的单向直线更值得保留。纯白的留白不因偏离均色而受罚。
      const ink = (255 - data[i]) / 255
      cost[p] += Math.max(dx, dy) / 2 + Math.min(dx, dy) + (Math.abs(data[i] - mean[c]) * ink) / 10
    }
  }
  return (b: Bubble) => {
    const x = Math.floor(((b.x - left) * info.width) / width)
    const y = Math.floor(((b.y - top) * info.height) / height)
    const endX = Math.ceil(((b.x + b.width - left) * info.width) / width)
    const endY = Math.ceil(((b.y + b.height - top) * info.height) / height)
    let sum = 0
    for (let j = y; j < endY; j++) {
      for (let i = x; i < endX; i++) sum += cost[j * info.width + i]
    }
    return sum / ((endX - x) * (endY - y))
  }
}

/** 由首次自动采纳图片的调用方触发。保留全页排版，手动设置过的气泡不动。 */
export async function placeAutoBubble(panels: Panel[], target: string, livePair = false): Promise<void> {
  try {
    const panel = panels.find((p) => p.id === target)
    const frame = panel?.frame
    if (!frame || !isManga(frame.layout) || !panel?.image || !panel.dialogue.trim()) return
    const options = frame.manga
    if (options && ['x', 'y', 'scale', 'tail', 'bubble'].some((key) => Object.hasOwn(options, key))) return
    const page = comicPages(panels).find((rows) => rows.some((row) => row.includes(panel)))!
    const index = page.flat().indexOf(panel)
    const cell = mangaGeometry(page).cells[index]
    if (!cell.bubble || cell.bubble.below) return
    const texture = await bubbleScorer(cell, panel.image)
    // 双人实拍的窗景常比两侧人脸更复杂。优先用真正的留白，其次比较中间的窄栏。
    const score = (bubble: Bubble) => {
      const value = texture(bubble)
      if (!livePair || value < 8 || bubble.width > cell.width * 0.25) return value
      const offset = Math.abs((bubble.x + bubble.width / 2 - cell.x) / cell.width - 0.5)
      return value + 120 * Math.min(1, offset / 0.16)
    }
    const original = score(cell.bubble)
    // 轻微渐变无需重排。新位置的遮挡分数须至少下降 6 分且超过 20%。
    if (original < 8) return
    let best = original - Math.max(6, original * 0.2)
    let choice: MangaOptions | undefined
    for (const [x, y] of [
      [18, 22],
      [90, 12],
      [10, 12],
      [86, 38],
      [14, 38],
      // 双人同框时，两侧常是脸，额外比较两人之间的上方留白。
      [50, 12],
      [44, 12],
      [56, 12],
    ]) {
      const manga = { ...options, x, y }
      const candidate = { ...panel, frame: { ...frame, manga } }
      const rows = page.map((row) => row.map((p) => (p === panel ? candidate : p)))
      // 斜切边界和长对白可能把气泡推向画格中心，按实际落点比较和确定尾巴方向。
      const bubble = mangaGeometry(rows).cells[index].bubble!
      const value = score(bubble) + (y > 30 ? 3 : 0)
      if (value < best) {
        best = value
        const onLeft = bubble.x + bubble.width / 2 < cell.x + cell.width / 2
        choice = { ...manga, tail: onLeft ? 'right' : 'left' }
      }
    }
    if (choice) panel.frame = { ...frame, manga: choice }
  } catch {
    // 排版是可选优化，图片读取或分析失败时继续采用原稿设置。
  }
}
