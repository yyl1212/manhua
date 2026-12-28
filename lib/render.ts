import sharp from 'sharp'
import { strToU8, zipSync } from 'fflate'
import { readImage } from './images'
import { comicPages, isManga } from './layout'
import { mangaGeometry, mangaSvg } from './manga-art'
import type { Chapter, Panel } from './types'

function escapeText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
async function compress(input: sharp.Sharp, widthLimit = 1080) {
  // 常规画页直接输出，尤其长对白时避免先编码、再解码一张整页 PNG。
  for (const quality of [88, 78, 68]) {
    const out = await input.jpeg({ quality }).toBuffer()
    if (out.length <= 900_000) return out
  }
  // Sharp 的缩放在叠图之前执行，需要等合成完成后再缩放整页。
  const composed = await input.png().toBuffer()
  // 保留中文笔画的清晰度。复杂画稿先降低 JPEG 质量，再等比缩小。
  for (const [width, quality] of [
    [1920, 68],
    [1600, 68],
    [1280, 68],
    [960, 68],
    [840, 68],
    [720, 62],
    [540, 60],
  ]) {
    if (width >= widthLimit) continue
    const out = await sharp(composed).resize({ width }).jpeg({ quality }).toBuffer()
    if (out.length <= 900_000) return out
  }
  throw Error('请缩小画面后再导出')
}

function bubble(labelWidth: number, labelHeight: number, narrow: boolean) {
  const width = Math.max(narrow ? 144 : 240, labelWidth + (narrow ? 60 : 104))
  const height = labelHeight + (narrow ? 40 : 64)
  const x = Math.round(width * 0.3)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width + 8}" height="${height + 32}">
    <g fill="#fff" stroke="#20262c" stroke-width="5" stroke-linejoin="round">
      <rect x="4" y="28" width="${width}" height="${height}" rx="54" />
      <path d="M${x - 20} 30 L${x} 6 L${x + 20} 30"/>
    </g>
  </svg>`
  return { input: Buffer.from(svg), width: width + 8, height: height + 32 }
}

const pageWidth = 1080
const gutter = 20

/** 新稿以分镜确定的画幅为准。原画比例不同时留白，旧稿保留原图比例。 */
async function panelLayers(panel: Panel, width: number, left: number, top: number) {
  if (!panel.image) throw Error('缺少画面')
  const raw = await readImage(panel.image)
  const art = sharp(raw)
  if (panel.frame) {
    const [w, h] = panel.frame.ratio.split(':').map(Number)
    const border = 3
    art
      .resize(width - 2 * border, Math.round((width * h) / w) - 2 * border, {
        fit: 'contain',
        background: '#fff',
      })
      .extend({ top: border, bottom: border, left: border, right: border, background: '#20262c' })
  } else {
    art.resize(width, 2160, { fit: 'inside' })
  }
  const { data, info } = await art.png().toBuffer({ resolveWithObject: true })
  const center = (size: number) => left + Math.floor((width - size) / 2)
  const text = panel.dialogue.trim().replace(/\r\n?/g, '\n')
  const layers: sharp.OverlayOptions[] = [{ input: data, top, left: center(info.width) }]
  let height = info.height
  // 复制的文案有时只含空格和零宽格式符，排版引擎无法为它们单独生成图层。
  if (/[^\s\p{Cf}\p{Cc}]/u.test(text)) {
    const narrow = width <= pageWidth / 2
    const labelWidth = narrow ? width - 100 : 864
    const label = await sharp({
      text: {
        text: escapeText(text.replace(/\t+/g, '　')),
        font: narrow ? 'sans bold 40' : 'sans bold 46',
        rgba: true,
        width: labelWidth,
        wrap: 'word-char',
        align: 'center',
        spacing: narrow ? 8 : 14,
      },
    })
      // 不可拆分的长字符簇仍可能超出 Pango 给定的换行宽度。
      .resize({ width: labelWidth, withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true })
    const frame = bubble(label.info.width, label.info.height, narrow)
    const offset = info.height + (narrow ? 8 : 18)
    layers.push({ input: frame.input, top: top + offset, left: center(frame.width) })
    layers.push({ input: label.data, top: top + offset + (narrow ? 48 : 60), left: center(label.info.width) })
    height = offset + frame.height + (panel.frame ? 0 : 36)
  }
  return { layers, height }
}

async function renderManga(rows: Panel[][]) {
  const sources = new Map<Panel, string>()
  const { width, cells } = mangaGeometry(rows)
  for (const { panel, art } of cells) {
    if (!panel.image) throw Error('缺少画面')
    const image = sharp(await readImage(panel.image)).resize(art.width, art.height, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    if (!panel.frame?.manga?.color) image.greyscale()
    const bytes = await image.jpeg({ quality: 96 }).toBuffer()
    sources.set(panel, 'data:image/jpeg;base64,' + bytes.toString('base64'))
  }
  const svg = mangaSvg(rows, (panel) => sources.get(panel)!)
  return compress(sharp(Buffer.from(svg)), width)
}

/** 每行以含对白的最高一格定高。 */
export async function renderPage(rows: Panel[][]): Promise<Buffer> {
  if (isManga(rows[0][0].frame?.layout)) return renderManga(rows)
  const margin = rows[0][0].frame ? gutter : 0
  const layers: sharp.OverlayOptions[] = []
  let height = margin
  for (const row of rows) {
    const width = (pageWidth - 2 * margin - (row.length - 1) * gutter) / row.length
    let tallest = 0
    for (const [index, panel] of row.entries()) {
      const cell = await panelLayers(panel, width, margin + index * (width + gutter), height)
      layers.push(...cell.layers)
      tallest = Math.max(tallest, cell.height)
    }
    height += tallest + margin
  }
  const page = sharp({ create: { width: pageWidth, height, channels: 3, background: '#fff' } })
  return compress(page.composite(layers))
}

export function renderPanel(panel: Panel) {
  return renderPage([[panel]])
}

export async function buildArchive(chapter: Chapter, loadPage?: (index: number) => Promise<Buffer>) {
  const files: Record<string, Uint8Array> = {}
  const pages: { file: string; width: number; height: number }[] = []
  for (const [index, rows] of comicPages(chapter.panels).entries()) {
    const image = loadPage ? await loadPage(index) : await renderPage(rows)
    const file = String(pages.length + 1).padStart(3, '0') + '.jpg'
    const { width, height } = await sharp(image).metadata()
    pages.push({ file, width, height })
    files[file] = image
  }
  const cover = loadPage ? files['001.jpg'] : await readImage(chapter.panels[0].image!)
  files['cover.jpg'] = await compress(
    sharp(cover).resize(1080, 608, { fit: 'cover', position: loadPage ? 'north' : 'centre' }),
  )
  const title =
    chapter.mode === 'serial' && chapter.workTitle !== chapter.title
      ? chapter.workTitle + ' · ' + chapter.title
      : chapter.title
  const intro = '《' + title + '》'
  const count =
    chapter.panels.length +
    ' 格' +
    (chapter.panels.length === pages.length ? '' : '，' + pages.length + ' 页')
  files['标题与摘要.txt'] = strToU8(title + '\n\n' + intro + '，共 ' + count + '。')
  files['正文.txt'] = strToU8(intro + '\n\n' + pages.map((p) => '[插入 ' + p.file + ']').join('\n'))
  files['上传说明.txt'] = strToU8(
    '封面选择 cover.jpg。按编号上传正文图片，预览后手动发布。请勿附上私有书架链接。',
  )
  files['manifest.json'] = strToU8(JSON.stringify({ title, cover: 'cover.jpg', pages }, null, 2))
  files['预览.html'] = strToU8(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      escapeText(title) +
      '</title><style>body{margin:auto;padding:16px;max-width:650px;font:16px system-ui}img{width:100%;margin:6px 0}</style><h1>' +
      escapeText(title) +
      '</h1>' +
      pages.map((p) => '<img src="' + p.file + '" alt="">').join('') +
      '</html>',
  )
  return zipSync(files, { level: 0 })
}
