import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { storeImage } from '../lib/images'
import { comicPages, makeFrames, type Layout } from '../lib/layout'
import { mangaGeometry, mangaSvg } from '../lib/manga-art'
import { renderPage } from '../lib/render'
import type { Panel } from '../lib/types'

function panels(layout: Layout, count: number): Panel[] {
  return makeFrames(layout, count).map((frame, i) => ({
    id: String(i),
    description: '不应出现在图层里的生图提示',
    image: '/api/images/star-' + (i + 1),
    dialogue: '',
    frame,
  }))
}

test('日漫按故事顺序从右向左，画格不镜像，分隔可倾斜，残页保留宽镜头', () => {
  const draft = panels('manga', 5)
  draft[0].frame!.manga = { split: 60, slant: 10 }
  const rows = comicPages(draft)[0]
  const { width, height, cells } = mangaGeometry(rows)
  assert.equal(width, 1080)
  assert.equal(height, 1528)
  assert.deepEqual(
    cells.map((c) => c.panel.id),
    ['0', '1', '2', '3', '4'],
  )
  const [first, second, third, fourth, fifth] = cells
  assert.ok(first.x > second.x && first.width === 600)
  assert.ok(first.y === second.y && third.y > first.y && fourth.y > third.y && fourth.x > fifth.x)
  assert.equal(third.width, 1016)
  assert.match(first.points, /498,32/)
  assert.ok(!mangaSvg(rows).includes('scale(-1'))
  assert.equal(mangaGeometry(comicPages(panels('mangaSpread', 1))[0]).width, 2160)
  assert.equal(mangaGeometry(comicPages(panels('mangaAction', 1))[0]).cells.length, 1)
})

test('SVG 文本和图像来源经过限制，空格可预览但不允许导出', async () => {
  const one = panels('mangaFull', 1)
  one[0].dialogue = '<svg onload="alert(1)">\u0007&\u0001'
  one[0].image = 'https://external.example/a'
  one[0].frame!.manga = { sfx: '<test/>' }
  const rows = [one]
  const svg = mangaSvg(rows, undefined, '"><script/>')
  assert.ok(
    !svg.includes('external.example') &&
      !svg.includes('<script') &&
      !svg.includes('<test') &&
      !svg.includes('不应出现在'),
  )
  assert.ok(svg.includes('&lt;') && svg.includes('&amp;') && !svg.includes('\u0007'))
  assert.ok(!mangaSvg(rows, () => '/api/images/star-1" onload="bad').includes('onload='))
  one[0].image = null
  assert.match(mangaSvg(rows), /尚未配图/)
  await assert.rejects(renderPage(rows), /缺少画面/)
})

test('聚焦、速度线和网点不剪断竖排长对白，四类气泡不可越界', async () => {
  const draft = panels('mangaAction', 4)
  const bubble = ['speech', 'thought', 'burst', 'box'] as const
  const effect = ['focus', 'tone', 'none', 'speed'] as const
  for (const [i, panel] of draft.entries()) {
    panel.frame!.manga = {
      effect: effect[i],
      bubble: bubble[i],
      vertical: i !== 1,
      sfx: '噔！',
      bleed: i === 1,
      split: 30,
      slant: 15,
      x: i % 2 ? 0 : 100,
      y: i % 2 ? 100 : 0,
      scale: 160,
    }
    panel.dialogue = i === 1 ? '文'.repeat(256) : '叮！\n雨停了。'
  }
  const rows = comicPages(draft)[0]
  const svg = mangaSvg(rows)
  assert.equal((svg.match(/文/g) ?? []).length, 256)
  assert.ok(svg.includes('︒'))
  for (const cell of mangaGeometry(rows).cells) {
    const b = cell.bubble!
    assert.ok(b.x >= cell.x && b.y >= cell.y)
    assert.ok(b.x + b.width <= cell.x + cell.width && b.y + b.height <= cell.y + cell.height)
  }
  const image = await renderPage(rows)
  assert.ok(image.length <= 900000)
  const { width, height } = await sharp(image).metadata()
  assert.ok(height > width)
})

test('导出的右格与左格对应原稿、保留方向、黑白和彩色可以混排', async (t) => {
  const old = process.env.STUDIO_DATA_DIR
  const dir = await mkdtemp(join(tmpdir(), 'manhua-manga-'))
  process.env.STUDIO_DATA_DIR = dir
  t.after(async () => {
    if (old === undefined) delete process.env.STUDIO_DATA_DIR
    else process.env.STUDIO_DATA_DIR = old
    await rm(dir, { recursive: true, force: true })
  })
  const firstTwo = panels('manga', 2)
  const bytes = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="50" height="100" fill="red"/><rect x="50" width="50" height="100" fill="green"/></svg>',
    ),
  )
    .png()
    .toBuffer()
  const path = await storeImage(new File([new Uint8Array(bytes)], '色块.png'))
  for (const panel of firstTwo) panel.image = path
  firstTwo[0].frame!.manga = { color: true }
  const page = await renderPage([firstTwo])
  const { data, info } = await sharp(page).raw().toBuffer({ resolveWithObject: true })
  const rgb = (x: number) => {
    const at = (Math.floor(info.height / 2) * info.width + x) * info.channels
    return Array.from(data.subarray(at, at + 3))
  }
  assert.ok(rgb(700)[0] > 235 && rgb(700)[1] < 15)
  assert.ok(rgb(920)[1] > 110 && rgb(920)[0] < 15)
  const left = rgb(200)
  assert.ok(Math.max(...left) - Math.min(...left) < 4 && left[0] > 15 && left[0] < 240)
})
