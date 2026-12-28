import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { placeAutoBubble } from '../lib/ai/auto-bubble'
import { storeImage } from '../lib/images'
import { comicPages, makeFrames } from '../lib/layout'
import { mangaGeometry } from '../lib/manga-art'
import type { MangaOptions } from '../lib/manga'
import type { Panel } from '../lib/types'

const original = process.env.STUDIO_DATA_DIR
let directory: string
test.before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'manhua-bubble-'))
  process.env.STUDIO_DATA_DIR = directory
})
test.after(async () => {
  if (original === undefined) delete process.env.STUDIO_DATA_DIR
  else process.env.STUDIO_DATA_DIR = original
  await rm(directory, { recursive: true, force: true })
})

async function picture(shapes: string, height = 200) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="${height}">
    <rect width="200" height="${height}" fill="white"/>${shapes}</svg>`
  const bytes = await sharp(Buffer.from(svg)).png().toBuffer()
  return storeImage(new File([new Uint8Array(bytes)], 'test.png'))
}
function draft(image: string): Panel[] {
  return makeFrames('mangaAction', 4).map((frame, i) => ({
    id: String(i),
    frame,
    dialogue: '飞起来啦！',
    description: '',
    image,
  }))
}
const red = '<rect x="138" width="62" height="136" fill="red"/>'

test('自动对白避开显眼色块，左上气泡尾巴向右，保留其他画格和整页设置', async () => {
  const page = draft(await picture(red))
  const target = page[1]
  const settings = { color: true, vertical: true, split: 48, slant: 4, rowWeight: 105, bleed: true }
  target.frame!.manga = settings
  const other = structuredClone(page[2])
  await placeAutoBubble(page, target.id)
  const { x, y, tail, ...rest } = target.frame!.manga
  assert.ok(x! < 50 && y! < 50)
  assert.equal(tail, 'right')
  assert.deepEqual(rest, settings)
  assert.deepEqual(page[2], other)
  const adopted = structuredClone(page)
  await placeAutoBubble(page, target.id)
  assert.deepEqual(page, adopted)
  const horizontal = page[2]
  horizontal.frame!.manga = { vertical: false }
  await placeAutoBubble(page, horizontal.id)
  assert.equal(horizontal.frame!.manga.vertical, false)
  assert.equal(horizontal.frame!.manga.tail, 'right')
})

test('黑白线稿右侧仅靠边留白时，右上气泡尾巴向左', async () => {
  const ink = Array.from(
    { length: 31 },
    (_, i) => `<rect x="${i * 5}" width="2" height="200" fill="black"/>`,
  ).join('')
  const page = draft(await picture(ink))
  await placeAutoBubble(page, page[2].id)
  const moved = page[2].frame!.manga
  assert.ok(moved && moved.x! > 82 && moved.y! < 50)
  assert.equal(moved.tail, 'left')
})

test('原位空白或实际画幅留白时不动，超长对白在画格下方时也不动', async () => {
  const page = draft(await picture('<rect width="60" height="200" fill="black"/>'))
  await placeAutoBubble(page, page[1].id)
  assert.equal(page[1].frame!.manga, undefined)

  const wide = await picture(red, 100)
  const full = {
    ...page[1],
    dialogue: '嗯？',
    image: wide,
    frame: { ...makeFrames('mangaFull', 1)[0], ratio: '2:1' as const },
  }
  await placeAutoBubble([full], full.id)
  assert.equal(full.frame.manga, undefined)

  page[2].dialogue = '文'.repeat(256)
  page[2].image = await picture(red)
  assert.ok(mangaGeometry(comicPages(page)[0]).cells[2].bubble?.below)
  await placeAutoBubble(page, page[2].id)
  assert.equal(page[2].frame!.manga, undefined)
})

test('跳过用户指定气泡、普通模板和空白对白，图片缺失时保留原设置', async () => {
  const page = draft(await picture(red))
  const target = page[1]
  const custom: MangaOptions[] = [
    { x: 82 },
    { y: 22 },
    { bubble: 'speech' },
    { tail: 'left' },
    { scale: 100 },
  ]
  for (const manga of custom) {
    target.frame!.manga = { ...manga }
    await placeAutoBubble(page, target.id)
    assert.deepEqual(target.frame!.manga, manga)
  }
  delete target.frame!.manga
  for (const sample of [
    { ...target, dialogue: '   ' },
    { ...target, image: null },
    { ...target, image: '/api/images/00000000-0000-0000-0000-000000000000' },
    { ...target, frame: makeFrames('grid', 1)[0] },
  ]) {
    const before = structuredClone(sample)
    await placeAutoBubble([sample], target.id)
    assert.deepEqual(sample, before)
  }
})

test('双人头像靠近两侧时允许选用两人之间的上方空白，不改变字向和字号', async () => {
  const page = draft(
    await picture(
      '<rect width="70" height="200" fill="blue"/><rect x="130" width="70" height="200" fill="red"/>',
    ),
  )
  const panel = page[1]
  panel.frame!.manga = { vertical: true }
  await placeAutoBubble(page, panel.id)
  const moved = panel.frame!.manga
  assert.ok(moved.x! >= 44 && moved.x! <= 56 && moved.y! < 25)
  assert.equal(moved.vertical, true)
  assert.equal(moved.scale, undefined)
})

test('双人实拍中间背景有纹理时窄气泡仍尽量避开两侧演员，边缘有留白则保留', async () => {
  const wall = Array.from(
    { length: 12 },
    (_, i) => '<rect x="' + (73 + 5 * i) + '" width="2" height="200" fill="#999"/>',
  ).join('')
  const page = draft(
    await picture(
      wall +
        '<rect width="70" height="200" fill="#3a2110"/><rect x="135" width="65" height="200" fill="#3a2110"/>',
    ),
  )
  const panel = page[1]
  await placeAutoBubble(page, panel.id, true)
  assert.ok(Math.abs(panel.frame!.manga!.x! - 50) <= 6)
  const white = draft(await picture(wall))
  await placeAutoBubble(white, white[1].id, true)
  assert.equal(white[1].frame!.manga, undefined)
})
