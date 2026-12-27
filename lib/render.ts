import sharp from 'sharp'
import { strToU8, zipSync } from 'fflate'
import { readImage } from './images'
import type { Chapter, Panel } from './types'

function escapeText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
async function compress(input: Buffer) {
  // 保留中文笔画的清晰度。复杂画稿先降低 JPEG 质量，再等比缩小。
  for (const [width, quality] of [
    [1080, 88],
    [1080, 78],
    [1080, 68],
    [960, 68],
    [840, 68],
    [720, 62],
    [540, 60],
  ]) {
    const out = await sharp(input).resize({ width, withoutEnlargement: true }).jpeg({ quality }).toBuffer()
    if (out.length <= 900_000) return out
  }
  throw Error('请缩小画面后再导出')
}

function bubble(labelWidth: number, labelHeight: number) {
  const width = Math.max(240, labelWidth + 104)
  const height = labelHeight + 64
  const x = Math.round(width * 0.3)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width + 8}" height="${height + 32}">
    <g fill="#fff" stroke="#20262c" stroke-width="5" stroke-linejoin="round">
      <rect x="4" y="28" width="${width}" height="${height}" rx="54" />
      <path d="M${x - 20} 30 L${x} 6 L${x + 20} 30"/>
    </g>
  </svg>`
  return { input: Buffer.from(svg), width: width + 8, height: height + 32 }
}

/** 用同一渲染器生成阅读图和素材包。对白排在图下，避免盖住画稿。 */
export async function renderPanel(panel: Panel): Promise<Buffer> {
  if (!panel.image) throw Error('缺少画面')
  const raw = await readImage(panel.image)
  const { data, info } = await sharp(raw)
    .resize(1080, 2160, { fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true })
  const text = panel.dialogue.trim().replace(/\r\n?/g, '\n')
  const layers: sharp.OverlayOptions[] = [
    { input: data, top: 0, left: Math.floor((1080 - info.width) / 2) },
  ]
  let height = info.height
  // 复制的文案有时只含空格和零宽格式符，排版引擎无法为它们单独生成图层。
  if (/[^\s\p{Cf}\p{Cc}]/u.test(text)) {
    const label = await sharp({
      text: {
        text: escapeText(text),
        font: 'sans bold 46',
        rgba: true,
        width: 864,
        wrap: 'word-char',
        align: 'center',
        spacing: 14,
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true })
    const frame = bubble(label.info.width, label.info.height)
    const top = info.height + 18
    layers.push({ input: frame.input, top, left: Math.floor((1080 - frame.width) / 2) })
    layers.push({ input: label.data, top: top + 60, left: Math.floor((1080 - label.info.width) / 2) })
    height = top + frame.height + 36
  }
  const png = await sharp({ create: { width: 1080, height, channels: 3, background: '#fff' } })
    .composite(layers)
    .png()
    .toBuffer()
  return compress(png)
}

export async function buildArchive(chapter: Chapter, loadPage?: (index: number) => Promise<Buffer>) {
  const files: Record<string, Uint8Array> = {}
  const pages: { file: string; width: number; height: number }[] = []
  for (const [index, panel] of chapter.panels.entries()) {
    const image = loadPage ? await loadPage(index) : await renderPanel(panel)
    const file = String(pages.length + 1).padStart(3, '0') + '.jpg'
    const { width, height } = await sharp(image).metadata()
    pages.push({ file, width, height })
    files[file] = image
  }
  const cover = loadPage ? files['001.jpg'] : await readImage(chapter.panels[0].image!)
  files['cover.jpg'] = await compress(
    await sharp(cover)
      .resize(1080, 608, { fit: 'cover', position: loadPage ? 'north' : 'centre' })
      .png()
      .toBuffer(),
  )
  const title =
    chapter.mode === 'serial' && chapter.workTitle !== chapter.title
      ? chapter.workTitle + ' · ' + chapter.title
      : chapter.title
  const intro = '《' + title + '》'
  files['标题与摘要.txt'] = strToU8(title + '\n\n' + intro + '，共 ' + pages.length + ' 格。')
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
