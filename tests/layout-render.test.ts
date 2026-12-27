import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import sharp from 'sharp'
import { storeImage } from '../lib/images'
import { comicPages, makeFrames } from '../lib/layout'
import { preparePublication, readPage } from '../lib/publication'
import { buildArchive, renderPage, renderPanel } from '../lib/render'
import type { Chapter, Panel } from '../lib/types'

async function upload(color: string, width = 100, height = 100) {
  const data = await sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()
  return storeImage(new File([new Uint8Array(data)], '画格.png', { type: 'image/png' }))
}

function grid(image: string, n: number): Panel {
  return {
    id: String(n),
    image,
    description: '私人绘图说明',
    dialogue: '',
    frame: { layout: 'grid', ratio: '1:1', start: n === 0 },
  }
}

test('四格上架为一页，按行从左到右排版，素材包只复用合成的阅读图', async (t) => {
  const old = process.env.STUDIO_DATA_DIR
  const dir = await mkdtemp(join(tmpdir(), 'manhua-layout-'))
  process.env.STUDIO_DATA_DIR = dir
  t.after(async () => {
    if (old === undefined) delete process.env.STUDIO_DATA_DIR
    else process.env.STUDIO_DATA_DIR = old
    await rm(dir, { recursive: true, force: true })
  })
  const panels: Panel[] = []
  for (const color of ['red', 'green', 'blue', 'yellow'])
    panels.push(grid(await upload(color), panels.length))
  const id = randomUUID()
  await preparePublication(id, panels)
  const page = await readPage(id, 0)
  await assert.rejects(readPage(id, 1), { code: 'ENOENT' })
  const { data, info } = await sharp(page).raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.width, 1080)
  assert.equal(info.height, info.width)
  const sample = (x: number, y: number) => {
    const offset = (y * info.width + x) * info.channels
    return Array.from(data.subarray(offset, offset + 3), (v) => Math.round(v / 128))
  }
  assert.deepEqual(sample(270, 270), [2, 0, 0])
  assert.deepEqual(sample(810, 270), [0, 1, 0])
  assert.deepEqual(sample(270, 810), [0, 0, 2])
  assert.deepEqual(sample(810, 810), [2, 2, 0])
  assert.deepEqual(sample(540, 270), [2, 2, 2])
  assert.deepEqual(sample(810, 540), [2, 2, 2])
  const ch: Chapter = {
    id: 'c',
    workId: 'w',
    workTitle: '测试',
    title: '四格',
    template: 'daily',
    mode: 'single',
    story: '私人故事',
    topics: [],
    revision: 1,
    updatedAt: '',
    number: 1,
    publicationId: id,
    panels,
  }
  const generated = unzipSync(await buildArchive(ch))
  assert.deepEqual(Buffer.from(generated['001.jpg']), page)
  for (const p of panels) p.image = null
  const files = unzipSync(await buildArchive(ch, (index) => readPage(id, index)))
  assert.deepEqual(Buffer.from(files['001.jpg']), page)
  assert.ok(!files['002.jpg'])
  assert.equal(JSON.parse(strFromU8(files['manifest.json'])).pages.length, 1)
  assert.match(strFromU8(files['标题与摘要.txt']), /4 格.*1 页/)
  for (const [name, data] of Object.entries(files)) {
    if (!name.endsWith('.jpg')) assert.doesNotMatch(strFromU8(data), /私人|\/api\/|frame|grid|002\.jpg/)
  }
})

test('画框按指定比例留白保留原画，长对白独占下方空间，缺图不能出页', async () => {
  const panel = grid('/api/images/star-1', 0)
  panel.frame!.ratio = '3:4'
  const plain = await renderPanel(panel)
  const { width, height } = await sharp(plain).metadata()
  assert.ok(height > width * 1.25)
  const pixel = await sharp(plain).extract({ left: 540, top: 70, width: 1, height: 1 }).raw().toBuffer()
  assert.ok(pixel.every((v) => v > 245))
  panel.dialogue = '你看，天亮了。'.repeat(36)
  const row = [panel, grid('/api/images/star-3', 1)]
  const result = await renderPage([row, row])
  assert.ok((await sharp(result).metadata()).height > height * 2)
  assert.ok(result.length <= 900000)
  await assert.rejects(renderPage([[{ ...panel, image: null }]]), /缺少画面/)
})

test('同一话混用宽幅与双格，超宽字符簇和制表符不越过相邻画框', async () => {
  const panels = [...makeFrames('cinema', 4), ...makeFrames('duo', 2)].map((frame, n) => ({
    ...grid('/api/images/star-' + (n + 1), n),
    frame,
  }))
  const [cinema, duo] = comicPages(panels)
  const wide = await sharp(await renderPage(cinema)).metadata()
  assert.equal(wide.height, 520 + 680 + 520 + 80)
  const double = await sharp(await renderPage(duo)).metadata()
  assert.equal(double.height, 680 + 40)
  panels[4].dialogue = '甲' + '\t'.repeat(100) + '乙'
  panels[5].dialogue = '⚑' + '\u200d⚑'.repeat(120)
  const page = await renderPage(duo)
  const gap = await sharp(page).extract({ left: 540, top: 700, width: 1, height: 80 }).raw().toBuffer()
  assert.ok(gap.every((v) => v > 245))
})
